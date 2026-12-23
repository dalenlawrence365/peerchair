import { cronSecret } from "@/lib/cronAuth"
export const dynamic = "force-dynamic"
import { serverClient } from "@/lib/supabaseServer"
import { graphListAll, dedupeBy, readAccounts, MICROSOFT_ACCOUNTS, OWN_EMAILS } from "@/lib/microsoft-auth"
import { logCronRun } from "@/lib/cron-audit"
import { resolvePeopleByEmail } from "@/lib/resolvePeople"

// Heuristic — pattern-match the event title to assign a meeting_type.
// Editable downstream; the page UI will let Dalen override per row.
// LEGACY: kept for backwards-compat with old code paths that filter on
// meeting_type. New code reads `meetings.tags` instead.
function inferMeetingType(title, bodyPreview) {
  const t = `${title || ""} ${bodyPreview || ""}`.toLowerCase()
  if (/\bfit\s*(call|chat)\b/.test(t)) return "fit_call"
  if (/\bsponsor\s*discovery\b/.test(t)) return "sponsor_discovery"
  if (/\bchapter\b/.test(t) && /\b(director|lead|peer)\b/.test(t)) return "chapter_peer"
  if (/\b(exploratory|intro|introduction)\b/.test(t)) return "exploratory"
  if (/\b(lunch|dinner|gym|workout|personal|doctor|dentist|family|kids|school)\b/.test(t)) return "personal"
  if (/\b30\s*min(ute)?\b/.test(t) || /\bcfo\s*circle\b/.test(t)) return "exploratory"
  return "other"
}

// Emails that are "me" — filter out of attendee role-walking so the
// meeting doesn't inherit Dalen's own role tags.
const SELF_EMAILS = new Set([
  ...OWN_EMAILS,
  "dalen.lawrence@stalliant.com",
])

// Title pattern → set of tags. Runs against TITLE ONLY — body_preview is
// too noisy (Calendly event descriptions are full of marketing copy that
// triggers false matches, e.g. 'peer group' and 'chapter' in a CFO Circle
// invite would falsely flag the meeting as chapter_peer).
function titleTags(title, _bodyPreviewIgnored) {
  const t = (title || "").toLowerCase()
  const tags = new Set()

  // Pipeline-bearing — specific phrases only, no loose substring matching
  if (/\bfit\s*(call|chat)\b/.test(t)) tags.add("fit_call")
  if (/\bsponsor\s*discovery\b/.test(t)) tags.add("sponsor_discovery")

  // Troika — Dalen typically starts outgoing invites with "Troika"
  if (/\btroika\b/.test(t)) {
    tags.add("troika")
    tags.add("provisors")
    tags.add("networking")
  }

  // ProVisors group patterns. Affinity Group is the strongest signal —
  // ProVisors brands all their roundtables that way.
  if (/\bprovisors\b/.test(t)) { tags.add("provisors"); tags.add("networking") }
  if (/\baffinity\s*group\b/.test(t)) { tags.add("provisors"); tags.add("networking") }
  if (/\btransactions\s*(&|and|\$)\s*transitions\b/.test(t)) { tags.add("provisors"); tags.add("networking") }
  if (/\bcapital\s*formation\b/.test(t)) { tags.add("provisors"); tags.add("networking") }

  // ACG — word-boundary so it doesn't match unrelated words containing "acg"
  if (/\bacg\b/.test(t)) { tags.add("acg"); tags.add("networking") }

  // Explicit networking signals
  if (/\bmixer\b/.test(t)) { tags.add("mixer"); tags.add("networking") }
  if (/\bnetworking\b/.test(t)) tags.add("networking")
  if (/\bhappy\s*hour\b/.test(t)) tags.add("networking")

  // Internal team
  if (/\bchapter\b/.test(t) && /\b(director|lead|peer)\b/.test(t)) tags.add("chapter_peer")

  // Personal time
  if (/\b(lunch|dinner|gym|workout|personal|doctor|dentist|family|kids|school|buffer|drive|commute)\b/.test(t)) tags.add("personal")

  return tags
}

// Attendees → set of role-derived tags. Walks the attendees array, looks
// up each non-self email in people, and ORs in 'cfo' / 'sponsor' /
// 'referral' for each matched role. If ANY attendee has
// provisors_member=true, also adds 'provisors' and 'networking' tags so
// Troikas and ProVisor meetings auto-classify even when the title doesn't
// contain a recognizable pattern.
async function attendeeRoleTags(sb, attendees) {
  const tags = new Set()
  if (!attendees || !attendees.length) return tags

  const emails = attendees
    .map(a => (a.address || "").toLowerCase().trim())
    .filter(e => e && e.includes("@") && !SELF_EMAILS.has(e))

  if (emails.length === 0) return tags

  const { data: people } = await sb
    .from("people")
    .select("email, roles, provisors_member")
    .in("email", emails)

  for (const p of people || []) {
    for (const r of p.roles || []) {
      if (r === "cfo") tags.add("cfo")
      else if (r === "sponsor_contact") tags.add("sponsor")
      else if (r === "referral_partner") tags.add("referral")
    }
    if (p.provisors_member) {
      tags.add("provisors")
      tags.add("networking")
    }
  }
  return tags
}

// Top-level: combine title patterns + attendee roles into a single tag set.
// Adds 'call' as a baseline for any matched-to-person meeting that isn't
// already pipeline-specific (fit_call / sponsor_discovery), and 'other' as
// the catch-all when nothing matched.
//
// firstTouch=true promotes a generic matched-role meeting to the role's
// discovery tag: CFO first-touch → fit_call, sponsor first-touch →
// sponsor_discovery. This auto-marks the start of each pipeline relationship
// even when the title doesn't explicitly say so. Manual override later if wrong.
async function inferTags(sb, title, bodyPreview, attendees, opts = {}) {
  const tags = new Set([
    ...titleTags(title, bodyPreview),
    ...(await attendeeRoleTags(sb, attendees)),
  ])

  const hasRole = tags.has("cfo") || tags.has("sponsor") || tags.has("referral")
  const hasPipelineType = tags.has("fit_call") || tags.has("sponsor_discovery")

  if (hasRole && !hasPipelineType) {
    if (opts.firstTouch) {
      // First-touch auto-promotion based on the strongest role present.
      // CFO wins over sponsor wins over referral if multiple are present.
      if (tags.has("cfo")) tags.add("fit_call")
      else if (tags.has("sponsor")) tags.add("sponsor_discovery")
      else tags.add("call") // referral first-touch = just a call
    } else {
      tags.add("call")
    }
  }

  // Catch-all so every meeting has at least one tag
  if (tags.size === 0) tags.add("other")

  return Array.from(tags)
}

// Re-link orphaned meetings whose attendee address has SINCE become
// resolvable. The main sync only upserts the -1d/+90d Graph window, so a
// meeting that failed to match while it was current (the person had no email
// on file yet, or only a secondary address) and then aged out of that window
// would stay orphaned forever — even after the person later gains an email.
// This is exactly how real 1:1s went missing. This sweep runs every sync
// across ALL history: for each unlinked meeting with attendees, resolve the
// non-self addresses through person_emails and link ONLY when they point to
// exactly one person. Zero matches (event blasts, brand-new contacts with no
// record) and multiple distinct matches (ambiguous) are left alone rather
// than guessed — those are the review residual, not auto-links.
async function relinkOrphans(sb) {
  const { data: orphans, error } = await sb
    .from("meetings")
    .select("id, attendees_json")
    .is("person_id", null)
    .eq("source", "outlook_calendar")
    .not("attendees_json", "is", null)
  if (error || !orphans?.length) return { scanned: 0, relinked: 0, ambiguous: 0 }

  // One batch resolve for every non-self address across all orphans.
  const allEmails = new Set()
  for (const m of orphans) {
    for (const a of (m.attendees_json || [])) {
      const addr = (a?.address || "").toLowerCase().trim()
      if (addr && addr.includes("@") && !SELF_EMAILS.has(addr)) allEmails.add(addr)
    }
  }
  if (!allEmails.size) return { scanned: orphans.length, relinked: 0, ambiguous: 0 }
  const emailToPerson = await resolvePeopleByEmail(sb, Array.from(allEmails))

  let relinked = 0, ambiguous = 0
  for (const m of orphans) {
    const ids = new Set()
    for (const a of (m.attendees_json || [])) {
      const addr = (a?.address || "").toLowerCase().trim()
      if (!addr || SELF_EMAILS.has(addr)) continue
      const hit = emailToPerson[addr]
      if (hit) ids.add(hit.id)
    }
    if (ids.size === 1) {
      const { error: upErr } = await sb
        .from("meetings")
        .update({ person_id: [...ids][0], updated_at: new Date().toISOString() })
        .eq("id", m.id)
        .is("person_id", null) // guard against a concurrent link
      if (!upErr) relinked++
    } else if (ids.size > 1) {
      ambiguous++
    }
  }
  return { scanned: orphans.length, relinked, ambiguous }
}

// The sync only ever adds and updates, so a meeting deleted or re-created in
// Outlook used to stay on the schedule forever. Mark upcoming meetings that are no
// longer on any connected calendar as canceled. Nothing is deleted, and one that
// turns up again gets its real status back from the normal update.
//
// Only call this after every account was read in full: a calendar that could not
// be read looks exactly like one whose meetings were all deleted.
async function cancelMissing(sb, liveIds, end) {
  const { data: upcoming, error } = await sb
    .from("meetings")
    .select("id, external_id")
    .eq("source", "outlook_calendar")
    .neq("status", "canceled")
    .not("external_id", "is", null)
    .gt("starts_at", new Date().toISOString())
    .lt("starts_at", end)
    .limit(1000)
  if (error) throw new Error(error.message)

  const missing = (upcoming || []).filter(m => !liveIds.has(m.external_id))
  if (!missing.length) return 0
  // Losing most of the calendar at once is far likelier to be a bad read than
  // Dalen clearing the schedule. Stop and say so.
  if (missing.length > 10 && missing.length > upcoming.length / 2) {
    throw new Error(`${missing.length} of ${upcoming.length} upcoming meetings are missing from Outlook; left unchanged`)
  }
  for (let i = 0; i < missing.length; i += 100) {
    const { error: upErr } = await sb
      .from("meetings")
      .update({ status: "canceled", updated_at: new Date().toISOString() })
      .in("id", missing.slice(i, i + 100).map(m => m.id))
    if (upErr) throw new Error(upErr.message)
  }
  return missing.length
}

function normalizeStatus(showAs, isCancelled, title) {
  if (isCancelled) return "canceled"
  // Outlook prepends "Canceled: " to the subject when a meeting is cancelled
  // by an organizer (sometimes via an external system like Calendly) but
  // doesn't always set the isCancelled flag on the meeting attendee's copy.
  // Use the title prefix as a secondary signal.
  if (/^canceled:\s*/i.test(title || "")) return "canceled"
  if (showAs === "tentative") return "tentative"
  return "scheduled"
}

export async function GET(request) {
  const auth = request.headers.get("authorization") || ""
  const expected = `Bearer ${cronSecret()}`
  if (auth !== expected) return Response.json({ error: "Unauthorized" }, { status: 401 })
  // ?hours=N reaches further back than the usual day, to recover past meetings
  // after an outage.
  return doSync(Number(new URL(request.url).searchParams.get("hours")))
}

// POST /api/sync-calendar -- on-demand counterpart to the cron above, same
// pattern as sync-email-now: no CRON_SECRET check (every other same-origin
// route in this app is unauthenticated the same way), meant to be fired
// from the Meetings page's "Refresh" button so a just-added/edited event
// doesn't have to wait for the next scheduled run. Runs the identical
// Graph pull/upsert logic below and writes to the same audit_log row, so
// cron-health freshness reflects the manual run too -- a manual refresh
// IS a real sync, not a separate thing.
export async function POST(request) {
  return doSync()
}

async function doSync(hoursParam) {
  const sb = serverClient()

  // Pull a generous window: 1 day in the past (so just-completed meetings still
  // get tracked) through 90 days forward.
  const backHours = Number.isFinite(hoursParam) && hoursParam > 0 ? Math.min(hoursParam, 720) : 24
  const start = new Date(Date.now() - backHours * 60 * 60 * 1000).toISOString()
  const end   = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()

  const url = `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${start}&endDateTime=${end}&$top=200&$select=id,iCalUId,subject,bodyPreview,start,end,isAllDay,showAs,isCancelled,location,isOrganizer,attendees,organizer,webLink&$orderby=start/dateTime`
  let list
  try {
    list = await graphListAll(url, { headers: { Prefer: 'outlook.timezone="UTC"' } })
  } catch (e) {
    await logCronRun("sync-calendar", "Calendar fetch threw", [e.message])
    return Response.json({ error: e.message }, { status: 500 })
  }
  if (list.allFailed) {
    await logCronRun("sync-calendar", "Calendar fetch failed", list.errors)
    return Response.json({ error: "Calendar fetch failed", errors: list.errors }, { status: 500 })
  }
  // A meeting on both calendars is one meeting.
  const events = dedupeBy(list.items, ev => ev.iCalUId ? `${ev.iCalUId}|${ev.start?.dateTime}` : null)
  if (!events?.length) {
    await logCronRun("sync-calendar", "No calendar events in window", list.errors)
    return Response.json({ upserted: 0, message: "No events" })
  }

  // Collect all attendee emails to batch-match against people
  const allEmails = new Set()
  for (const ev of events) {
    for (const a of (ev.attendees || [])) {
      const addr = a?.emailAddress?.address?.toLowerCase()
      if (addr && !OWN_EMAILS.has(addr)) allEmails.add(addr)
    }
  }
  const emailList = Array.from(allEmails)
  // Attendees resolve through person_emails — someone who accepts an invite
  // from their work address is still the person you know.
  let emailToPerson = {}
  if (emailList.length) {
    emailToPerson = await resolvePeopleByEmail(sb, emailList)
  }

  let upserted = 0, matched = 0, canceled = 0
  const errors = [...list.errors]

  for (const ev of events) {
    try {
      const startTs = ev.start?.dateTime ? new Date(ev.start.dateTime + (ev.start.dateTime.endsWith("Z") ? "" : "Z")).toISOString() : null
      const endTs   = ev.end?.dateTime   ? new Date(ev.end.dateTime   + (ev.end.dateTime.endsWith("Z")   ? "" : "Z")).toISOString()   : null
      if (!startTs) continue

      // Pick the first attendee that isn't Dalen for person matching
      let personId = null
      const attendees = []
      for (const a of (ev.attendees || [])) {
        const addr = a?.emailAddress?.address?.toLowerCase()
        const name = a?.emailAddress?.name || null
        if (!addr) continue
        attendees.push({ address: addr, name, type: a.type || null, response: a.status?.response || null })
        if (!OWN_EMAILS.has(addr) && !personId) {
          const match = emailToPerson[addr]
          if (match) personId = match.id
        }
      }

      const status = normalizeStatus(ev.showAs, ev.isCancelled, ev.subject)
      if (status === "canceled") canceled++
      if (personId) matched++

      // First-touch detection: this is the person's earliest meeting if there
      // are no prior meetings (or only this one) for the same person_id with
      // starts_at <= this meeting's starts_at.
      let firstTouch = false
      if (personId) {
        const { count: priorCount } = await sb
          .from("meetings")
          .select("id", { count: "exact", head: true })
          .eq("person_id", personId)
          .lt("starts_at", startTs)
          .neq("external_id", ev.id)
        firstTouch = (priorCount || 0) === 0
      }

      // Check the existing row to respect manual tag edits — never overwrite
      // tags that the user has set explicitly via the meetings-page UI.
      let preserveExistingTags = false
      let existingTags = null
      {
        const { data: existing } = await sb
          .from("meetings")
          .select("tags, tags_manually_edited")
          .eq("external_id", ev.id)
          .maybeSingle()
        if (existing?.tags_manually_edited) {
          preserveExistingTags = true
          existingTags = existing.tags
        }
      }

      const tags = preserveExistingTags
        ? existingTags
        : await inferTags(sb, ev.subject, ev.bodyPreview, attendees, { firstTouch })

      const row = {
        external_id:    ev.id,
        source:         "outlook_calendar",
        title:          ev.subject || "(no title)",
        body_preview:   (ev.bodyPreview || "").slice(0, 2000),
        starts_at:      startTs,
        ends_at:        endTs,
        all_day:        !!ev.isAllDay,
        status,
        location:       ev.location?.displayName || null,
        is_organizer:   !!ev.isOrganizer,
        attendees_json: attendees,
        person_id:      personId,
        meeting_type:   inferMeetingType(ev.subject, ev.bodyPreview),
        tags,
        updated_at:     new Date().toISOString(),
      }

      const { error: upErr } = await sb.from("meetings").upsert(row, { onConflict: "external_id" })
      if (upErr) { errors.push(upErr.message); continue }
      upserted++
    } catch (e) { errors.push(e.message) }
  }

  let removed = 0
  if (!list.errors.length && (await readAccounts()).length === MICROSOFT_ACCOUNTS.length) {
    try { removed = await cancelMissing(sb, new Set(list.items.map(ev => ev.id)), end) }
    catch (e) { errors.push("cancel missing: " + e.message) }
  }

  // Sweep history and link any orphan whose attendee is now resolvable.
  let relink = { scanned: 0, relinked: 0, ambiguous: 0 }
  try { relink = await relinkOrphans(sb) }
  catch (e) { errors.push("relink: " + e.message) }

  await logCronRun(
    "sync-calendar",
    `upserted=${upserted} matched=${matched} canceled=${canceled} removed=${removed} relinked=${relink.relinked}/${relink.scanned} ambiguous=${relink.ambiguous} window=${backHours}h-back/90d-fwd`,
    errors.length ? errors.slice(0, 5) : null,
  )
  return Response.json({ upserted, matched, canceled, removed, relink, errors })
}
