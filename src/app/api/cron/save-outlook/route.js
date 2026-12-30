import { cronSecret } from "@/lib/cronAuth"
import { logCronRun } from "@/lib/cron-audit"
import { saveOutlook } from "@/lib/outlookStore"
import { serverClient } from "@/lib/supabaseServer"
export const dynamic = "force-dynamic"
export const maxDuration = 300

// Every 5 minutes: copy new and changed Outlook email and calendar events into the outlook schema.
// Reads Outlook only; it never sends, moves or changes anything there.
export async function GET(request) {
  if ((request.headers.get("authorization") || "") !== `Bearer ${cronSecret()}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }
  let results
  try { results = await saveOutlook(Date.now() + 230000) }
  catch (e) { results = [{ account: "all", problems: [e.message] }] }
  const problems = results.flatMap((r) => (r.problems || []).map((p) => `${r.account}: ${p}`))
  // Then make sure everyone who emailed is a contact (schema intake; uses no AI).
  let contacts = null
  try {
    const { data, error } = await serverClient().rpc("contacts_check", { p_action: "run", p: {} })
    if (error) throw new Error(error.message)
    contacts = data
    problems.push(...(data.problems || []).map((p) => `contacts: ${p}`))
  } catch (e) { problems.push(`contacts: ${e.message}`) }
  const saved = results.reduce((n, r) => n + (r.emails || 0) + (r.events || 0), 0)
  // One log line an hour is enough when nothing happens; cron-health looks for it.
  if (problems.length || saved > 0 || new Date().getUTCMinutes() < 5) {
    await logCronRun("save-outlook", results.map((r) => r.busy ? `${r.account}: still running` : `${r.account}: emails=${r.emails || 0} events=${r.events || 0} folders left=${r.foldersLeft ?? "?"}`).join("; ") + (contacts && !contacts.busy ? `; contacts added=${contacts.added} linked=${contacts.linked} filled=${contacts.filled}` : ""), problems.slice(0, 5))
  }
  return Response.json({ results, contacts })
}
