export const dynamic = "force-dynamic"
import { serverClient } from "@/lib/supabaseServer"
import { verifyCalendly } from "@/lib/calendly"

// Calendly webhook receiver — event-type-aware routing.
//
// Not every Calendly link carries pipeline intent:
//
//   PIPELINE-BEARING (booking is real forward intent → match-or-auto-create):
//     "CFO Circle - Fit Chat"               → CFO at prospect
//     "CFO Circle - Sponsor Discovery Call" → sponsor_contact at discovery
//
//   GENERIC (booking carries no funnel signal — could be anyone):
//     "CFO Circle - 15 Minute Chat"
//     "CFO Circle - 30 Minute"
//     → if matched, log booking as a communication (timeline history).
//       No stage advance, no action tag.
//     → if no match, do NOT auto-create. Log to webhook_unmatched.
//
//   Anything else (unrecognized name): log to webhook_unmatched.
//
// Matching: an email address the person is known by, or full name AND company together
// (find_existing_person). A name or a company alone is never enough.
//
// Stages: written as the date flag (cfo_prospect_at / sponsor_discovery_at). A database
// trigger works the stage out from those flags, so a stage written directly is lost.
//
// Cancellations: the "scheduled" tag comes off, and the stage goes back if this booking
// is what set it. A reschedule arrives as a cancellation plus a new booking.
//
// Any failed write returns 500 so Calendly retries. sequence_key on the timeline row
// ("calendly:<invitee id>") stops a repeat from being logged twice.

const PIPELINE_EVENTS = {
  "cfo circle - fit chat": {
    role: "cfo", advanceFrom: ["pool", "audience"],
    actionTag: "fit_call_scheduled", stepLabel: "Fit Call Scheduled",
    stageFlag: "cfo_prospect_at", laterFlags: ["cfo_qualified_at", "cfo_member_at"]
  },
  "cfo circle - sponsor discovery call": {
    role: "sponsor_contact", advanceFrom: ["pool", "audience"],
    actionTag: "sponsor_discovery_scheduled", stepLabel: "Sponsor Discovery Scheduled",
    stageFlag: "sponsor_discovery_at", laterFlags: ["sponsor_proposal_at", "sponsor_active_at"]
  }
}
const GENERIC_EVENTS = new Set(["cfo circle - 15 minute chat", "cfo circle - 30 minute"])

const PERSON_COLS = "id, first_name, last_name, full_name, company, email, roles, cfo_state, sponsor_state, " +
  "cfo_prospect_at, cfo_qualified_at, cfo_member_at, sponsor_discovery_at, sponsor_proposal_at, sponsor_active_at"

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })
}

// Run a database call and throw if it failed.
async function must(query) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

const inviteeId = (uri) => (uri || "").split("/").pop() || null
const sameTime = (a, b) => !!a && !!b && new Date(a).getTime() === new Date(b).getTime()
const likeText = (s) => s.replace(/[\\%_]/g, "\\$&")
const formatStart = (startTime) => startTime
  ? new Date(startTime).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" })
  : "TBD"

export async function POST(request) {
  const raw = await request.text()
  const signature = request.headers.get("calendly-webhook-signature")
  if (!verifyCalendly(raw, signature)) {
    // TEMPORARY, until the signed subscription is confirmed live: unsigned messages still pass.
    if (signature) return json({ error: "bad signature" }, 401)
    console.warn("Calendly webhook: unsigned message accepted during changeover")
  }

  let body
  try { body = JSON.parse(raw) } catch (e) { return json({ error: "Invalid JSON" }, 400) }

  const eventType = body.event || ""
  console.log(`Calendly webhook: ${eventType}`)
  if (eventType !== "invitee.created" && eventType !== "invitee.canceled") {
    return json({ ok: true, skipped: true, reason: "Not a booking event" })
  }

  const payload = body.payload || {}
  const id = inviteeId(payload.uri)
  const email = (payload.email || "").trim().toLowerCase()
  if (!id || !email) return json({ ok: true, skipped: true, reason: "No invitee id or email in payload" })

  const eventName = payload.scheduled_event?.name || ""
  const norm = eventName.trim().toLowerCase()
  const booking = {
    id, email, eventName,
    key: "calendly:" + id,
    cancelKey: "calendly-canceled:" + id,
    name: (payload.name || "").trim(),
    company: companyAnswer(payload),
    startTime: payload.scheduled_event?.start_time || "",
    bookedAt: payload.created_at || new Date().toISOString(),
    pipeline: PIPELINE_EVENTS[norm] || null,
    isGeneric: GENERIC_EVENTS.has(norm),
  }

  try {
    const sb = serverClient()
    return json(eventType === "invitee.created"
      ? await handleBooked(sb, booking, payload, body)
      : await handleCanceled(sb, booking, payload))
  } catch (e) {
    console.error(`Calendly ${eventType} failed:`, e.message)
    return json({ error: "Could not save" }, 500)
  }
}

// Company from the required custom question
function companyAnswer(payload) {
  const item = (payload.questions_and_answers || []).find((q) => (q.question || "").toLowerCase().includes("company"))
  return (item?.answer || "").trim()
}

async function findLogged(sb, key) {
  const rows = await must(sb.from("communications").select("id, person_id, occurred_at").eq("sequence_key", key).limit(1))
  return rows[0] || null
}

// The "scheduled" tags this booking put on a person, found by the start time in the note.
async function scheduledTags(sb, personId, b) {
  return must(sb.from("person_action_tags").select("id")
    .eq("person_id", personId).eq("action_type", b.pipeline.actionTag).like("notes", `%@ ${b.startTime}%`))
}

async function logUnmatched(sb, b, body, event_type, message_body) {
  const seen = await must(sb.from("webhook_unmatched").select("id")
    .eq("event_type", event_type).eq("raw_payload->payload->>uri", body.payload.uri).limit(1))
  if (!seen.length) {
    await must(sb.from("webhook_unmatched").insert({
      event_type, lead_name: b.name, lead_company: b.company || null, message_body, raw_payload: body
    }))
  }
}

async function handleBooked(sb, b, payload, body) {
  const { pipeline, eventName, name, email, company, startTime } = b
  if (await findLogged(sb, b.key)) return { ok: true, skipped: true, reason: "Already logged" }

  // Unknown event name → log a trail, no changes
  if (!pipeline && !b.isGeneric) {
    await logUnmatched(sb, b, body, "calendly_booking_unknown_event",
      `Unrecognized Calendly event "${eventName}" booked by ${name} (${email}) at ${startTime}`)
    return { ok: true, skipped: true, reason: "Unknown event name", event: eventName }
  }

  const personId = await must(sb.rpc("find_existing_person", { p_email: email, p_full_name: name, p_company: company }))
  let contact = personId ? await must(sb.from("people").select(PERSON_COLS).eq("id", personId).single()) : null

  // Someone with the same name but no matching email or company may or may not be them.
  // Say so instead of guessing.
  let sameName = ""
  if (!contact && name) {
    const rows = await must(sb.from("people").select("full_name, company").ilike("full_name", likeText(name)).limit(3))
    if (rows.length) sameName = ` Possible duplicate: already have ${rows.map((r) => `${r.full_name} (${r.company || "no company"})`).join(", ")}.`
  }

  // ── GENERIC link, no match: do NOT auto-create ────────────────────────
  if (!contact && !pipeline) {
    await logUnmatched(sb, b, body, "calendly_booking_generic_no_match",
      `Generic-link booking ("${eventName}") by ${name} (${email}). Not auto-created (generic links carry no funnel intent).${sameName}`)
    return { ok: true, skipped: true, reason: "Generic link, unknown person — not auto-creating", event: eventName }
  }

  // ── PIPELINE link, no match: auto-create ──────────────────────────────
  const created = !contact
  if (created) {
    const [firstName, ...rest] = name.split(/\s+/)
    const now = new Date().toISOString()
    contact = await must(sb.from("people").insert({
      first_name: firstName || null, last_name: rest.join(" ") || null,
      full_name: name || null, email, company: company || null,
      roles: [pipeline.role], source: "calendly-inbound-unmatched",
      created_at: now, updated_at: now
    }).select(PERSON_COLS).single())
    for (const tag of ["needs_role_review", "not_on_linkedin"]) {
      await must(sb.rpc("set_status_tag", { p_person_id: contact.id, p_tag: tag, p_set_by: "calendly_webhook" }))
    }
  }

  const patch = { last_meaningful_touch: new Date().toISOString() }
  if (!contact.email) patch.email = email
  if (company && !contact.company) patch.company = company

  // Pipeline link: stage + action tag, unless the cancellation got here first
  if (pipeline && (contact.roles || []).includes(pipeline.role) && !(await findLogged(sb, b.cancelKey))) {
    const state = pipeline.role === "cfo" ? contact.cfo_state : contact.sponsor_state
    const flag = contact[pipeline.stageFlag]
    const old = payload.old_invitee ? await findLogged(sb, "calendly:" + inviteeId(payload.old_invitee)) : null
    // A rescheduled booking takes over the stage its earlier booking set.
    if ((!flag && pipeline.advanceFrom.includes(state)) || (old && sameTime(flag, old.occurred_at))) {
      patch[pipeline.stageFlag] = b.bookedAt
    }
    if (!(await scheduledTags(sb, contact.id, b)).length) {
      await must(sb.rpc("set_action_tag", {
        p_person_id: contact.id, p_action_type: pipeline.actionTag, p_set_by: "calendly_webhook",
        p_notes: `${eventName} @ ${startTime}${created ? " (auto-created from booking)" : ""}`
      }))
    }
  }
  await must(sb.from("people").update(patch).eq("id", contact.id))

  await must(sb.from("communications").insert({
    person_id: contact.id,
    direction: "IN", channel: "Calendly",
    body: `${eventName} booked for ${formatStart(startTime)}` +
      (created ? `. Auto-created from booking (company: ${company || "—"}). Role guessed as ${pipeline.role} — confirm.${sameName}` : ""),
    occurred_at: b.bookedAt,
    step_label: pipeline ? pipeline.stepLabel : "Generic Meeting",
    source: "Calendly", sequence_key: b.key
  }))
  return { ok: true, matched: !created, created, event: eventName }
}

async function handleCanceled(sb, b, payload) {
  const { pipeline } = b
  if (await findLogged(sb, b.cancelKey)) return { ok: true, skipped: true, reason: "Already logged" }

  // The person the booking was logged on. Bookings from before sequence_key: match again.
  const logged = await findLogged(sb, b.key)
  const personId = logged ? logged.person_id
    : await must(sb.rpc("find_existing_person", { p_email: b.email, p_full_name: b.name, p_company: b.company }))
  if (!personId) return { ok: true, skipped: true, reason: "Canceled booking was never logged on a person" }

  if (pipeline) {
    const tags = await scheduledTags(sb, personId, b)
    if (tags.length) await must(sb.from("person_action_tags").delete().in("id", tags.map((t) => t.id)))

    if (!payload.rescheduled) {
      const person = await must(sb.from("people").select(PERSON_COLS).eq("id", personId).single())
      const setByThis = logged && sameTime(person[pipeline.stageFlag], logged.occurred_at)
      if (setByThis && !pipeline.laterFlags.some((f) => person[f])) {
        await must(sb.from("people").update({ [pipeline.stageFlag]: null }).eq("id", personId))
      }
    }
  }

  const reason = (payload.cancellation?.reason || "").trim()
  await must(sb.from("communications").insert({
    person_id: personId,
    direction: payload.cancellation?.canceler_type === "host" ? "INTERNAL" : "IN", channel: "Calendly",
    body: `${b.eventName} for ${formatStart(b.startTime)} ${payload.rescheduled ? "was moved to a new time" : "was canceled"}${reason ? `. Reason: ${reason}` : ""}`,
    occurred_at: payload.cancellation?.created_at || payload.updated_at || new Date().toISOString(),
    step_label: payload.rescheduled ? "Meeting Rescheduled" : "Meeting Canceled",
    source: "Calendly", sequence_key: b.cancelKey
  }))
  return { ok: true, canceled: true }
}
