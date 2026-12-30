import { cronSecret } from "@/lib/cronAuth"
import { logCronRun } from "@/lib/cron-audit"
import { ensureCalendlySubscription } from "@/lib/calendly"
export const dynamic = "force-dynamic"

// Hourly: keep one active, signed Calendly subscription pointing at PeerChair, and remove
// any unsigned one. Also reports it when Calendly cannot deliver bookings to us.
export async function GET(request) {
  const auth = request.headers.get("authorization") || ""
  if (auth !== "Bearer " + cronSecret()) return Response.json({ error: "Unauthorized" }, { status: 401 })
  // Preview deployments must never touch the live subscription.
  if (process.env.VERCEL_ENV !== "production") return Response.json({ ok: true, skipped: "not production" })

  try {
    const r = await ensureCalendlySubscription()
    const errors = r.failing_since ? [`Calendly bookings have not been getting through since ${r.failing_since}`] : null
    const summary = `state=${r.state} created=${r.created} removed=${r.removed}${r.failing_since ? " failing_since=" + r.failing_since : ""}`
    console.log("calendly-webhook check:", summary)
    await logCronRun("calendly-webhook", summary, errors)
    return Response.json({ ok: !errors, ...r })
  } catch (e) {
    console.error("calendly-webhook check failed:", e.message)
    await logCronRun("calendly-webhook", "Could not check the Calendly connection", [e.message])
    return Response.json({ error: e.message }, { status: 500 })
  }
}
