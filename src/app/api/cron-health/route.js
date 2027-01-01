import { cronSecret } from "@/lib/cronAuth"
// Cron health monitor.
// Runs hourly. For each tracked cron, reads the most recent
// audit_log row of type cron_run:<name>. If the gap exceeds the
// route's threshold, emails an alert via Resend.
//
// Dedupe: only sends one alert per 6h window for the same set of
// stale crons. Subsequent cron-health runs during an outage still
// write audit rows (with "(dedup'd)" suffix) but skip the email.

export const dynamic = "force-dynamic"

import { adminClient } from "@/lib/supabaseServer"
import { sendAlert } from "@/lib/notify"
import { logCronRun } from "@/lib/cron-audit"

// Each entry: cron audit name, the route's published schedule, and the
// max acceptable gap (hours) between successful audit rows before we alert.
const EXPECTED = {
  "sync-sent":         { schedule: "every 30 min",       maxGapHours: 2.5 },
  "sync-email":        { schedule: "every 30 min",       maxGapHours: 2.5 },
  "sync-calendar":     { schedule: "every 30 min",       maxGapHours: 2.5 },
  "provisors-poll-email": { schedule: "hourly",           maxGapHours: 3 },
  "scheduled-send":    { schedule: "16:00 and 20:00 UTC", maxGapHours: 26 },
  "save-outlook":      { schedule: "every 5 min",        maxGapHours: 2.5 },
  "microsoft-refresh": { schedule: "14:00 UTC daily",     maxGapHours: 26 },
}

export async function GET(request) {
  const auth = request.headers.get("authorization") || ""
  const expected = `Bearer ${cronSecret()}`
  if (auth !== expected) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const sb = adminClient()

  // Keep the "Answer <name> on LinkedIn" notices current: one per CFO still waiting for a
  // personal answer, gone once Dalen has answered (database function replies_waiting).
  const { error: replyError } = await sb.rpc("sync_reply_notifications")
  if (replyError) console.error("reply notices:", replyError.message)

  const now = Date.now()
  const checks = {}

  for (const [name, cfg] of Object.entries(EXPECTED)) {
    // A lone read of this table occasionally hits a transient Supabase
    // gateway timeout (same class of blip microsoft-auth.js already
    // retries around for the token row) -- without a retry here, that
    // blip got misreported as "never_ran" (displayed as "(?h)" in the
    // alert, indistinguishable from a real gap) even though the cron
    // had just run on schedule. Retry the read itself before treating
    // it as a real check_error.
    // 2026-09-14: a 3-attempt/300ms-step retry (900ms total backoff) still
    // wasn't enough during a genuine Supabase gateway-timeout window and
    // sync-calendar got misreported as STALE ("(?h)") even though it had
    // run cleanly every 30 minutes with no actual gap -- only this read of
    // audit_log kept failing. Widened to 5 attempts / 500ms-step (2000ms
    // total backoff) for more headroom against the same blip class.
    let data, error
    for (let attempt = 1; attempt <= 5; attempt++) {
      ;({ data, error } = await sb.from("audit_log")
        .select("run_at")
        .eq("audit_type", `cron_run:${name}`)
        .order("run_at", { ascending: false })
        .limit(1))
      if (!error) break
      if (attempt < 5) await new Promise((r) => setTimeout(r, 500 * attempt))
    }

    if (error) {
      checks[name] = { status: "check_error", error: error.message, max_gap_hours: cfg.maxGapHours }
      continue
    }
    if (!data || !data.length) {
      checks[name] = { status: "never_ran", schedule: cfg.schedule, max_gap_hours: cfg.maxGapHours }
      continue
    }

    const gapHours = (now - new Date(data[0].run_at).getTime()) / (60 * 60 * 1000)
    const stale = gapHours > cfg.maxGapHours
    checks[name] = {
      status: stale ? "stale" : "ok",
      last_run: data[0].run_at,
      gap_hours: Number(gapHours.toFixed(2)),
      max_gap_hours: cfg.maxGapHours,
      schedule: cfg.schedule,
    }
  }

  // A brand-new job that hasn't finished its first run, or one failed read of audit_log,
  // isn't an outage yet (2026-12-30: save-outlook was reported minutes before its first run
  // ended). Those only count once the previous hourly check saw the same thing.
  const { data: prevRun } = await sb.from("audit_log").select("summary")
    .eq("audit_type", "cron_run:cron-health").order("run_at", { ascending: false }).limit(1)
  const prevSummary = (prevRun && prevRun[0] && prevRun[0].summary) || ""
  const notOk = Object.entries(checks).filter(([_, c]) => c.status !== "ok")
  const stale = notOk.filter(([n, c]) => c.status === "stale" || prevSummary.includes(`${n}(`))
  const unconfirmed = notOk.filter((x) => !stale.includes(x))

  // Jobs that are running again: take their notice off the page.
  const { data: open } = await sb.from("notifications").select("id, dedup_key").eq("kind", "cron_stale").eq("is_read", false)
  for (const n of open || []) {
    const names = String(n.dedup_key || "").split(":")[1]?.split(",") || []
    if (names.every((name) => !checks[name] || checks[name].status === "ok")) {
      await sb.from("notifications").update({ is_read: true }).eq("id", n.id)
    }
  }

  if (stale.length === 0) {
    await logCronRun("cron-health", unconfirmed.length
      ? `Checking again next hour: ${unconfirmed.map(([n]) => `${n}(?)`).join(", ")}`
      : `All ${Object.keys(EXPECTED).length} crons fresh`)
    return Response.json({ status: "ok", checks })
  }

  // Dedupe: if cron-health already wrote a row with errors within the
  // last 6h, skip the email but still record this check.
  const sixHoursAgo = new Date(now - 6 * 60 * 60 * 1000).toISOString()
  const { data: recentAlerts } = await sb.from("audit_log")
    .select("id")
    .eq("audit_type", "cron_run:cron-health")
    .gte("run_at", sixHoursAgo)
    .not("errors", "is", null)
    .limit(1)

  const alreadyAlerted = recentAlerts && recentAlerts.length > 0

  if (!alreadyAlerted) {
    const subject = `⚠️ PeerChair cron stale — ${stale.map(([n]) => n).join(", ")}`
    const lines = stale.map(([name, c]) => {
      if (c.status === "never_ran") {
        return `• ${name} — never recorded a run (${c.schedule})`
      }
      if (c.status === "check_error") {
        return `• ${name} — health check itself errored: ${c.error}`
      }
      return `• ${name} — ${c.gap_hours}h since last run (threshold ${c.max_gap_hours}h, schedule "${c.schedule}")`
    })
    const body =
      "One or more PeerChair crons have not written audit rows within their expected window:\n\n" +
      lines.join("\n") +
      "\n\nCheck https://vercel.com/dalenlawrence365s-projects/peerchair/observability/crons for status codes and durations.\n\nThis is the first alert for this outage; you won't get another email about the same crons within 6 hours."

    const html =
      `<div style="font-family:sans-serif;max-width:520px;padding:20px">
        <h2 style="color:#c0392b;margin:0 0 12px">⚠️ PeerChair cron stale</h2>
        <ul style="font-size:14px;line-height:1.6;margin:0 0 16px;padding-left:20px">
          ${lines.map(l => `<li>${l.replace(/^• /,'')}</li>`).join("")}
        </ul>
        <a href="https://vercel.com/dalenlawrence365s-projects/peerchair/observability/crons" style="background:#c0392b;color:#fff;padding:10px 20px;border-radius:5px;text-decoration:none;font-weight:bold">Open Vercel Crons →</a>
        <p style="font-size:12px;color:#888;margin-top:16px">First alert for this outage. No further emails for these crons within 6 hours.</p>
      </div>`

    await sendAlert(subject, body, html, {
      kind: "cron_stale", href: "/health",
      dedup_key: `cron-stale:${stale.map(([n]) => n).join(",")}:${new Date(now).toISOString()}`,
    })
  }

  await logCronRun(
    "cron-health",
    `STALE: ${stale.map(([n, c]) => `${n}(${c.gap_hours ?? "?"}h)`).join(", ")}${alreadyAlerted ? " — dedup'd" : " — alerted"}`,
    stale.map(([n]) => n)
  )

  return Response.json({
    status: "stale",
    alerted: !alreadyAlerted,
    stale_count: stale.length,
    checks,
  })
}
