import { cronSecret } from "@/lib/cronAuth"
import { logCronRun } from "@/lib/cron-audit"
import { saveOutlook } from "@/lib/outlookStore"
import { serverClient } from "@/lib/supabaseServer"
import { graphFetch } from "@/lib/microsoft-auth"
import { runAcg101 } from "@/lib/acg101"
import { runCalendarDesk } from "@/lib/calendarDesk"
export const dynamic = "force-dynamic"
export const maxDuration = 300

// Every 5 minutes: copy new and changed Outlook email and calendar events into the outlook schema.
// The copying only reads Outlook. Afterwards, ACG 101 events in new emails go on the CFO SoCal calendar as tentative.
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
  // Senders who aren't people are filed under their company (schema company_mail; no AI).
  let companies = null
  try {
    const { data, error } = await serverClient().rpc("company_contacts", { p_action: "run", p: {} })
    if (error) throw new Error(error.message)
    companies = data
    problems.push(...(data.problems || []).map((p) => `company contacts: ${p}`))
  } catch (e) { problems.push(`company contacts: ${e.message}`) }
  // Last, so that nothing above waits for it.
  let acg = null
  try {
    acg = await runAcg101({ graph: graphFetch, fetch, deadline: Date.now() + 25000, db: async (action, p = {}) => {
      const { data, error } = await serverClient().rpc("acg101", { p_action: action, p })
      if (error) throw new Error(`${action}: ${error.message}`)
      return data
    } })
    problems.push(...acg.results.filter((r) => r.problem).map((r) => `ACG 101: ${r.problem}`))
  } catch (e) { problems.push(`ACG 101: ${e.message}`) }
  // Events Dalen asked for in words (calendar_desk.entries).
  let added = []
  try {
    added = await runCalendarDesk({ graph: graphFetch, deadline: Date.now() + 15000, db: async (action, p = {}) => {
      const { data, error } = await serverClient().rpc("calendar_desk", { p_action: action, p })
      if (error) throw new Error(`${action}: ${error.message}`)
      return data
    } })
    problems.push(...added.filter((r) => r.problem).map((r) => `calendar: ${r.problem}`))
  } catch (e) { problems.push(`calendar: ${e.message}`) }
  const saved = results.reduce((n, r) => n + (r.emails || 0) + (r.events || 0), 0)
  // One log line an hour is enough when nothing happens; cron-health looks for it.
  if (problems.length || saved > 0 || acg?.results.length || added.length || new Date().getUTCMinutes() < 5) {
    await logCronRun("save-outlook", results.map((r) => r.busy ? `${r.account}: still running` : `${r.account}: emails=${r.emails || 0} events=${r.events || 0} folders left=${r.foldersLeft ?? "?"}`).join("; ") + (contacts && !contacts.busy ? `; contacts added=${contacts.added} linked=${contacts.linked} filled=${contacts.filled}` : "") + (acg?.results.length ? `; ACG 101: ${acg.results.map((r) => r.state + (r.archived ? "+archived" : "")).join(", ")}` : "") + (added.length ? `; calendar: ${added.map((r) => r.state).join(", ")}` : ""), problems.slice(0, 5))
  }
  return Response.json({ results, contacts, companies, acg, added })
}
