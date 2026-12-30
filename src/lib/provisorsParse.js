import { matchPerson } from "@/lib/provisorsIngest"
import { paidFetch } from "@/lib/paidCalls"

// Shared ProVisors roster INTAKE core — the single source of truth for turning a
// roster PDF (base64) into a PENDING review batch. Used by:
//   • POST /api/provisors/parse        (manual upload)
//   • GET  /api/provisors/poll-email   (hourly Outlook cron)
// It extracts attendees via Claude, runs read-only dedupe annotation, and stages
// a pending batch. It NEVER mutates people — that happens only on approve.
// Dedupe-on-intake: if sourceMessageId already produced a batch, it no-ops so the
// same email can be polled repeatedly without ever double-staging.

const MODEL = process.env.PROVISOR_PARSER_MODEL || "claude-sonnet-4-6"

const TRACKED_GROUPS = [
  "Middle Market Affinity Group",
  "Transactions & Transitions",
  "Valley Distributors & Manufacturers",
  "M$A/Capital Formation Group",
  "Mergers & Acquisitions 2",
]

const PROMPT = `You are extracting attendee records from a ProVisors meeting roster ("photo list") PDF.

Return ONLY valid JSON (no prose, no markdown fences) of the shape:
{
  "meetingGroup": "<the meeting's group, from the roster header/title>",
  "meetingDate": "<the meeting date as YYYY-MM-DD if the roster states a specific date, else empty>",
  "people": [
    {
      "full_name": "First Last",
      "title": "job title",
      "company": "company name",
      "email": "lowercased email or empty",
      "phone": "phone or empty",
      "location": "City, State or empty",
      "headline": "a short 3-6 word descriptor of what they do, or empty",
      "industry": "the ProVisors profession/category line if present, else empty",
      "address": "street address if present, else empty",
      "zip": "zip if present, else empty",
      "groups": ["<zero or more of the tracked groups this person belongs to>"]
    }
  ]
}

Rules:
- One object per attendee on the roster.
- "groups" and "meetingGroup": use ONLY these exact canonical names when they apply, mapping any roster spelling/spacing variants (including "$" used for "&", and dropping/adding "Affinity"/"Group" suffix words) to the closest match. Output the canonical string verbatim:
${TRACKED_GROUPS.map(g => "  • " + g).join("\n")}
- If a person's card lists a group that is NOT one of the five above, omit it.
- "meetingGroup" is the single group whose roster this is (the header). If it matches one of the five, use the canonical form; otherwise use the header text as-is.
- Never invent emails or data. Leave fields empty ("") when not present.
- Even if you determine the document is NOT a ProVisors roster (e.g. it's an invoice, an
  unrelated list, a flyer), you must STILL respond with ONLY the JSON object above, using
  an empty "people" array: {"meetingGroup": "", "meetingDate": "", "people": []}. Never
  explain your reasoning in prose, before or after the JSON, no matter how confident you
  are that it isn't a roster -- that explanation is exactly what breaks the caller's parser.
- "location" = "City, State"; put any street address in "address" and zip in "zip".`

// Returns one of:
//   { duplicate:true, batch_id, status }                         (already staged)
//   { batch_id, meetingGroup, meetingDate, summary }             (newly staged)
// Throws on hard failures (missing key, bad model output, insert error).
export async function parseAndStageRoster(sb, { pdf_base64, filename = null, source = "email", sourceMessageId = null, meetingGroupOverride = null, meetingDateOverride = null } = {}) {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error("ANTHROPIC_API_KEY not configured")
  if (!pdf_base64) throw new Error("pdf_base64 required")

  // Intake dedupe — never stage the same source email twice.
  if (sourceMessageId) {
    const { data: dup } = await sb.from("provisor_import_batches")
      .select("id, status").contains("payload", { sourceMessageId }).limit(1)
    if (dup && dup.length) return { duplicate: true, batch_id: dup[0].id, status: dup[0].status }
  }

  // 1) Extract structured records via Claude
  const aResp = await paidFetch("roster_read", "https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL,
      // 8000 was too tight -- a big joint-meeting roster (e.g. three ProVisors
      // groups combined, 40-60+ attendees x ~11 fields each) truncates mid-JSON
      // before the model can close the object, and a truncated response isn't
      // valid JSON no matter how it's cleaned. 16000 gives real headroom; we also
      // surface stop_reason so a future truncation says so directly instead of
      // showing up as an opaque "could not parse" error.
      max_tokens: 16000,
      messages: [{
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf_base64 } },
          { type: "text", text: PROMPT },
        ],
      }],
    }),
  })
  const aData = await aResp.json()
  if (!aResp.ok) throw new Error("anthropic error: " + JSON.stringify(aData).slice(0, 500))
  const text = (aData.content || []).filter(b => b.type === "text").map(b => b.text).join("\n")
  const clean = text.replace(/```json/g, "").replace(/```/g, "").trim()
  let parsed
  try { parsed = JSON.parse(clean) }
  catch (e) {
    // The model sometimes explains itself in prose instead of strictly returning JSON
    // only -- almost always because it correctly recognized the document ISN'T a roster
    // (an invoice, an unrelated list) and wants to say so. That's a real, useful answer,
    // not a broken one -- salvage the JSON object embedded in the response rather than
    // treating "wrapped in an explanation" the same as "actually malformed." This is what
    // kept firing "provisors-poll-email is failing" alerts for a non-problem (seen
    // 2026-08-21, 2026-09-09, 2026-09-12) instead of quietly falling through to the
    // existing notRoster path below.
    const first = clean.indexOf("{")
    const last = clean.lastIndexOf("}")
    if (first !== -1 && last > first) {
      try { parsed = JSON.parse(clean.slice(first, last + 1)) } catch (e2) { /* fall through to the hard failure below */ }
    }
    if (!parsed) {
      const truncated = aData.stop_reason === "max_tokens"
      throw new Error(
        (truncated ? "model output truncated (hit max_tokens) -- " : "could not parse model output as JSON: ")
        + text.slice(0, 300)
      )
    }
  }

  const meetingGroup = parsed.meetingGroup || null
  const meetingDate = (parsed.meetingDate && /^\d{4}-\d{2}-\d{2}$/.test(parsed.meetingDate)) ? parsed.meetingDate : null
  const people = Array.isArray(parsed.people) ? parsed.people : []

  // Manual-upload overrides win over what the model read off the PDF header. The
  // group (and sometimes the date) is exactly what an inconsistent ProVisors email
  // layout gets wrong or omits, which then leaves the batch with no group/date and
  // the approve step records NO meeting and NO attendance. When the uploader names
  // them explicitly on the Meetings page, that selection is the source of truth.
  const effGroup = (meetingGroupOverride && String(meetingGroupOverride).trim()) || meetingGroup
  const effDate = (meetingDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(meetingDateOverride)) ? meetingDateOverride : meetingDate

  // Not a roster -- Claude found no attendee cards on this PDF. This is the real
  // gatekeeper now (see poll-email/route.js: the cron no longer pre-guesses "is
  // this a roster" from filename/subject keywords, since that was the actual bug
  // -- a real roster kept slipping past inconsistent human phrasing). Every PDF
  // attachment gets parsed; anything that isn't a roster just quietly produces
  // zero people and is skipped here, no batch, no alert, no noise in the review
  // queue.
  if (people.length === 0) return { notRoster: true, meetingGroup: effGroup }

  // 2) Dedupe analysis — annotate each person new/existing (read-only)
  let nNew = 0, nExisting = 0
  let nSelf = 0
  for (const p of people) {
    const m = await matchPerson(sb, { full_name: p.full_name, email: p.email, company: p.company, linkedin_url: p.linkedin_url })
    if (m && m.is_owner) {
      // Dalen is on every roster he attends. Flag, don't import.
      p._match = { id: m.id, name: m.full_name, company: m.company, is_owner: true }
      p._status = "self"
      nSelf++
    }
    else if (m) { p._match = { id: m.id, name: m.full_name, company: m.company }; p._status = "existing"; nExisting++ }
    else { p._status = "new"; nNew++ }
  }
  const summary = { total: people.length, new: nNew, existing: nExisting }

  // 3) Stage a pending batch for review
  const payload = { meetingGroup: effGroup, meetingDate: effDate, people }
  if (sourceMessageId) payload.sourceMessageId = sourceMessageId
  const { data: batch, error } = await sb.from("provisor_import_batches").insert({
    source, meeting_group: effGroup, filename, status: "pending", payload, summary,
  }).select("id").single()
  if (error || !batch) throw new Error("could not stage batch: " + (error && error.message))

  // Save the original PDF so the roster can be re-processed or audited later —
  // previously only the parsed extract survived and the file itself was discarded.
  // Best effort: a storage hiccup must never fail an otherwise-good intake.
  let file_path = null
  try {
    const path = `provisor-rosters/${batch.id}.pdf`
    const bytes = Buffer.from(pdf_base64, "base64")
    const { error: upErr } = await sb.storage.from("peerchair-files")
      .upload(path, bytes, { contentType: "application/pdf", upsert: true })
    if (!upErr) {
      file_path = path
      await sb.from("provisor_import_batches").update({ file_path }).eq("id", batch.id)
    }
  } catch (e) { /* non-fatal: keep the parsed batch even if the file didn't save */ }

  return { batch_id: batch.id, meetingGroup: effGroup, meetingDate: effDate, summary, file_path }
}
