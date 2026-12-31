export const dynamic = "force-dynamic"
export const fetchCache = "force-no-store"
import { touchRows } from "@/lib/touchTimeline"
import { serverClient } from "@/lib/supabaseServer"
import { getWarmthForPerson } from "@/lib/warmthScore"
import { resolvePeopleByEmail } from "@/lib/resolvePeople"

// Dalen's own addresses — shown without a company, or dropped from a meeting's
// attendee line since every meeting is implicitly with him.
const SELF_MEETING_EMAILS = new Set([
  "dalen.lawrence@cfo-circle.com",
  "dalen.lawrence@stalliant.com",
  "dalenlawrence365@gmail.com",
])

// GET /api/people/[id] — full profile for the /people/[id] page.
// Returns person row, communications (latest 50), active status & action tags,
// linked company, and the LinkedIn thread snapshot if present.

export async function GET(request, { params }) {
  const id = params?.id
  if (!id) return Response.json({ error: "id required" }, { status: 400 })

  const sb = serverClient()

  const { data: person, error: pErr } = await sb.from("people").select("*").eq("id", id).maybeSingle()
  if (pErr) return Response.json({ error: pErr.message }, { status: 500 })
  if (!person) return Response.json({ error: "Person not found" }, { status: 404 })

  // Communications — latest 50 that aren't emails, plus logged emails. Every saved Outlook email comes from
  // the outlook store instead (sent and received, also from before they were a contact); a logged email is
  // only used when the store doesn't have it, such as one deleted from Outlook before the store existed.
  const commCols = "id, occurred_at, direction, channel, body, step_label, source, subject, meeting_recap_id"
  const [otherRes, mailRes, storeRes] = await Promise.all([
    sb.from("communications").select(commCols).eq("person_id", id).neq("channel", "email").order("occurred_at", { ascending: false }).limit(50),
    sb.from("communications").select(commCols).eq("person_id", id).eq("channel", "email").order("occurred_at", { ascending: false }).limit(500),
    sb.rpc("person_outlook_emails", { p_person: id }),
  ])
  if (storeRes.error) console.error("person_outlook_emails:", storeRes.error.message)
  const stored = storeRes.data || []
  const out = function (d) { return d === "OUT" || d === "outbound" }
  const logged = (mailRes.data || []).filter(function (c) {
    const t = new Date(c.occurred_at).getTime()
    return !stored.some(function (m) { return m.direction !== "other" && out(m.direction) === out(c.direction) && Math.abs(new Date(m.occurred_at).getTime() - t) < 120000 })
  })
  const comms = (otherRes.data || []).concat(logged, stored.filter(function (m) { return m.direction !== "other" }))
    .sort(function (a, b) { return new Date(b.occurred_at) - new Date(a.occurred_at) })
  const copiedEmails = stored.filter(function (m) { return m.direction === "other" })

  // Tags — only active (not removed)
  const { data: statusTags } = await sb.from("person_status_tags")
    .select("tag, set_at, set_by, notes")
    .eq("person_id", id)
    .is("removed_at", null)
    .order("set_at", { ascending: false })

  // Where this person stands on each event (one row per event, straight from the
  // roster — the single source of truth, so the profile pills can never drift
  // from the event page). Upcoming events first, soonest first; past after.
  const { data: eventRows } = await sb.from("event_attendees")
    .select("id, status, invited_at, registered_at, approved_at, unavailable_at, events:event_id ( slug, name, kind, event_date )")
    .eq("person_id", id)
  const nowIso = new Date().toISOString()
  const eventStatuses = (eventRows || []).filter(function (r) { return r.events }).map(function (r) {
    return { attendee_id: r.id, status: r.status, slug: r.events.slug, name: r.events.name, kind: r.events.kind, event_date: r.events.event_date,
             invited_at: r.invited_at, registered_at: r.registered_at, approved_at: r.approved_at }
  }).sort(function (a, b) {
    const au = a.event_date >= nowIso, bu = b.event_date >= nowIso
    if (au !== bu) return au ? -1 : 1
    return au ? (a.event_date < b.event_date ? -1 : 1) : (a.event_date < b.event_date ? 1 : -1)
  })

  const { data: actionTags } = await sb.from("person_action_tags")
    .select("action_type, as_of_date, set_at, set_by, notes")
    .eq("person_id", id)
    .order("set_at", { ascending: false })
    .limit(20)

  // Research notes — standardized AI deep-research writeups (score/verdict/
  // dimensions), newest first. Draft Email reads the latest one for context.
  const { data: researchNotes } = await sb.from("person_research_notes")
    .select("id, created_at, created_by, verdict, score, confidence, dimensions, summary, narrative, pursue_anyway")
    .eq("person_id", id)
    .order("created_at", { ascending: false })

  // Next upcoming published event, as a ready-made "ws_invite_YYYYMMDD" tag —
  // lets the profile's Activity picker always offer "invite them to the next
  // workshop" without a hardcoded date going stale after each event passes.
  let nextWorkshopTag = null
  {
    const { data: ev } = await sb.from("events")
      .select("event_date").eq("published", true)
      .gte("event_date", new Date().toISOString())
      .order("event_date", { ascending: true }).limit(1).maybeSingle()
    if (ev && ev.event_date) {
      const [y, m, d] = ev.event_date.slice(0, 10).split("-")
      nextWorkshopTag = "ws_invite_" + m + "-" + d + "-" + y.slice(2)
    }
  }

  // Linked company (sponsor contact)
  let company = null
  if (person.company_id) {
    const { data: co } = await sb.from("companies")
      .select("id, name, sponsor_type, sponsor_state, host_viable")
      .eq("id", person.company_id).maybeSingle()
    company = co || null
  }

  // ProVisors group memberships (names) — used by the profile Groups tab
  const { data: gmRows } = await sb.from("person_provisors_groups")
    .select("provisors_groups(name)")
    .eq("person_id", id)
  const groups = (gmRows || []).map(function(r){ return r.provisors_groups && r.provisors_groups.name }).filter(Boolean)

  // Troika master designations — groups where this person is the troika master
  const { data: tmRows } = await sb.from("provisors_groups")
    .select("name")
    .eq("troika_master_person_id", id)
  const troika_master_of = (tmRows || []).map(function(r){ return r.name }).filter(Boolean)

  // Meetings this person attended (newest first)
  const { data: maRows } = await sb.from("meeting_attendance")
    .select("provisors_meetings(id, meeting_date, label, provisors_groups(name))")
    .eq("person_id", id)
  const meetings = (maRows || [])
    .map(function(r){ return r.provisors_meetings })
    .filter(Boolean)
    .map(function(m){ return { id: m.id, meeting_date: m.meeting_date, label: m.label, group: m.provisors_groups ? m.provisors_groups.name : null } })
    .sort(function(a, b){ return (b.meeting_date || "").localeCompare(a.meeting_date || "") })

  // Scheduled / calendar meetings with this person (Outlook + Calendly synced),
  // newest first, each with its logged notes (manual + AI summaries).
  // Meetings count if the person is the meeting's primary person OR is listed as
  // an attendee on the meeting page (meeting_attendees).
  const { data: attRows } = await sb.from("meeting_attendees").select("meeting_id").eq("person_id", id)
  const attIds = (attRows || []).map(function(r){ return r.meeting_id })
  const meetCols = "id, title, body_preview, starts_at, ends_at, location, meeting_type, status, source, is_organizer, attendees_json, tags"
  const { data: primaryMeetings } = await sb.from("meetings").select(meetCols).eq("person_id", id)
    .order("starts_at", { ascending: false }).limit(100)
  const { data: attMeetings } = attIds.length
    ? await sb.from("meetings").select(meetCols).in("id", attIds).order("starts_at", { ascending: false }).limit(100)
    : { data: [] }
  const schedById = {}
  ;(primaryMeetings || []).concat(attMeetings || []).forEach(function(m){ schedById[m.id] = m })
  const schedMeetings = Object.values(schedById)
    .sort(function(a, b){ return String(b.starts_at || "").localeCompare(String(a.starts_at || "")) })
    .slice(0, 100)
  const smIds = (schedMeetings || []).map(function(m){ return m.id })
  const notesByMeeting = {}
  const recapsByMeeting = {}
  if (smIds.length) {
    const { data: mnotes } = await sb.from("meeting_notes")
      .select("id, meeting_id, body, source, author, created_at")
      .in("meeting_id", smIds)
      .order("created_at", { ascending: true })
    for (const n of (mnotes || [])) { (notesByMeeting[n.meeting_id] = notesByMeeting[n.meeting_id] || []).push(n) }

    // Recaps attached to these calendar meetings (meeting_recaps.meeting_id).
    const { data: mrecaps } = await sb.from("meeting_recaps")
      .select("*")
      .in("meeting_id", smIds)
      .order("created_at", { ascending: false })
    for (const r of (mrecaps || [])) { (recapsByMeeting[r.meeting_id] = recapsByMeeting[r.meeting_id] || []).push(r) }
  }
  // Resolve each meeting's attendees to the CRM record (name + company) so the
  // UI shows clean names from Dalen's own records, not the raw booking strings
  // Outlook/Calendly carried. Self is dropped; anyone not in the CRM is skipped.
  const attEmails = new Set()
  for (const m of (schedMeetings || [])) {
    for (const a of (m.attendees_json || [])) {
      const e = (a && a.address ? String(a.address) : "").toLowerCase().trim()
      if (e && e.includes("@")) attEmails.add(e)
    }
  }
  let emailToPerson = {}
  if (attEmails.size) emailToPerson = await resolvePeopleByEmail(sb, Array.from(attEmails))
  const needIds = new Set()
  for (const e in emailToPerson) needIds.add(emailToPerson[e].id)
  for (const m of (schedMeetings || [])) if (m.person_id) needIds.add(m.person_id)
  let crmById = {}
  if (needIds.size) {
    const { data: crmPpl } = await sb.from("people").select("id, full_name, first_name, company").in("id", Array.from(needIds))
    crmById = (crmPpl || []).reduce(function (acc, p) { acc[p.id] = p; return acc }, {})
  }
  function crmName(p) { return (p && (p.full_name || p.first_name)) || null }
  function resolveAttendees(m) {
    const out = []
    const seen = new Set()
    for (const a of (m.attendees_json || [])) {
      const e = (a && a.address ? String(a.address) : "").toLowerCase().trim()
      if (!e || SELF_MEETING_EMAILS.has(e)) continue
      const link = emailToPerson[e]
      const p = link && crmById[link.id]
      if (!p || seen.has(p.id)) continue
      seen.add(p.id)
      out.push({ person_id: p.id, name: crmName(p) || e, company: p.company || null })
    }
    if (m.person_id && !seen.has(m.person_id) && crmById[m.person_id]) {
      const p = crmById[m.person_id]
      out.unshift({ person_id: p.id, name: crmName(p) || "", company: p.company || null })
    }
    return out
  }

  const scheduled_meetings = (schedMeetings || []).map(function(m){
    return Object.assign({}, m, {
      notes: notesByMeeting[m.id] || [],
      recaps: recapsByMeeting[m.id] || [],
      attendees_resolved: resolveAttendees(m),
    })
  })

  // Legacy / ad-hoc recaps this person is a participant in that are NOT tied
  // to a calendar meeting (meeting_id null) — kept visible so nothing pasted
  // before the meeting-centric model disappears.
  let unlinked_recaps = []
  {
    const { data: links } = await sb.from("meeting_recap_participants")
      .select("meeting_recap_id").eq("person_id", id)
    const rIds = (links || []).map(function(l){ return l.meeting_recap_id })
    if (rIds.length) {
      const { data: urecaps } = await sb.from("meeting_recaps")
        .select("*")
        .in("id", rIds)
        .is("meeting_id", null)
        .order("occurred_at", { ascending: false })
        .order("created_at", { ascending: false })
      unlinked_recaps = urecaps || []
    }
  }

  // Warmth Index — how engaged this person is with Dalen right now (separate
  // from the CFO research score). Cheap to compute per-profile-load: a
  // handful of small filtered queries, no AI call.
  const warmth = await getWarmthForPerson(sb, id)

  // Every address on file for this person (outbound goes to people.email; inbound matches any of these).
  const { data: emailRows } = await sb.from("person_emails")
    .select("email, label, is_primary, source, added_at").eq("person_id", id)
    .order("is_primary", { ascending: false }).order("added_at", { ascending: true })

  let touches = []
  try { touches = await touchRows(sb, id, comms) } catch (e) { touches = [] }

  return Response.json({
    person,
    emails: emailRows || [],
    touches,
    scheduled_meetings,
    unlinked_recaps,
    company,
    groups,
    troika_master_of,
    meetings,
    communications: comms,
    copied_emails: copiedEmails,
    status_tags: statusTags || [],
    event_statuses: eventStatuses,
    action_tags: actionTags || [],
    research_notes: researchNotes || [],
    next_workshop_tag: nextWorkshopTag,
    warmth,
  })
}
