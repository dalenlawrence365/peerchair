export const dynamic = "force-dynamic"
export const maxDuration = 120
import { serverClient } from "@/lib/supabaseServer"
import { parseAndStageRoster } from "@/lib/provisorsParse"

// POST /api/provisors/parse — manual roster intake. A ProVisors roster PDF comes
// in (base64); the shared core extracts attendees, runs the dedupe analysis, and
// drops a PENDING batch into provisor_import_batches for one-click review/approve.
// The hourly Outlook cron (/api/provisors/poll-email) uses the same core.
// Body: { pdf_base64, filename?, source?, sourceMessageId?, meetingGroupOverride?, meetingDateOverride? }
// meetingGroupOverride / meetingDateOverride: set by the Meetings-page upload so the
// reviewer names the group/date directly when the PDF header can't be read cleanly.
export async function POST(request) {
  let body
  try { body = await request.json() } catch (e) { return Response.json({ error: "invalid JSON" }, { status: 400 }) }
  if (!body.pdf_base64) return Response.json({ error: "pdf_base64 required" }, { status: 400 })
  try {
    const sb = serverClient()
    const result = await parseAndStageRoster(sb, {
      pdf_base64: body.pdf_base64,
      filename: body.filename || null,
      source: body.source || "email",
      sourceMessageId: body.sourceMessageId || null,
      meetingGroupOverride: body.meetingGroupOverride || null,
      meetingDateOverride: body.meetingDateOverride || null,
    })
    if (result.duplicate) return Response.json({ ok: true, duplicate: true, batch_id: result.batch_id, status: result.status })
    if (result.notRoster) return Response.json({ ok: true, notRoster: true, meetingGroup: result.meetingGroup })
    return Response.json({ ok: true, batch_id: result.batch_id, meetingGroup: result.meetingGroup, meetingDate: result.meetingDate, summary: result.summary })
  } catch (e) {
    return Response.json({ error: String(e && e.message || e) }, { status: 502 })
  }
}
