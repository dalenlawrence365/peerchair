import { cronSecret } from "@/lib/cronAuth"
import { serverClient } from "@/lib/supabaseServer"
import { graphFetch, readAccounts } from "@/lib/microsoft-auth"
import { logCronRun } from "@/lib/cron-audit"
import { moveEmail, markRead } from "@/lib/emailMover"
import { sendReply } from "@/lib/emailReply"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// Every two minutes: send the replies Dalen pressed Send on, carry read and unread over
// to Outlook, record what Dalen did in Outlook itself, then move the emails Dalen
// archived or deleted on Email Desk. Nothing is sent that Dalen didn't press Send on.
// Quiet when there is nothing to do. The list and the records live in the email_desk schema.
export async function GET(request) {
  if ((request.headers.get("authorization") || "") !== `Bearer ${cronSecret()}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }
  const sb = serverClient()
  const db = async (action, p = {}) => {
    const { data, error } = await sb.rpc("email_desk_mover", { p_action: action, p })
    if (error) throw new Error(`email_desk ${action}: ${error.message}`)
    return data
  }

  const counts = {}
  const started = Date.now()
  try {
    while (Date.now() - started < 20000) {
      const reply = await db("next_reply")
      if (!reply) break
      const state = "reply " + await sendReply(reply, { graph: graphFetch, db })
      counts[state] = (counts[state] || 0) + 1
    }
    while (Date.now() - started < 25000) {
      const job = await db("next_read")
      if (!job) break
      const state = "read " + await markRead(job, { graph: graphFetch, db })
      counts[state] = (counts[state] || 0) + 1
    }
    // What Dalen did directly in Outlook: off the desk, and recorded.
    const { changed } = await db("sync")
    if (changed) counts["from outlook"] = changed
    let accounts = null
    while (Date.now() - started < 35000) {
      const job = await db("next")
      if (!job) break
      if (!accounts) {
        const { data, error } = await sb.from("microsoft_tokens").select("id, scope")
        if (error) throw new Error(error.message)
        const scope = Object.fromEntries(data.map((r) => [r.id, r.scope || ""]))
        accounts = (await readAccounts()).map((a) => ({ id: a.id, canMove: /Mail\.ReadWrite/i.test(scope[a.id] || "") }))
      }
      const state = await moveEmail(job, { accounts, graph: graphFetch, db })
      counts[state] = (counts[state] || 0) + 1
    }
  } catch (e) {
    await logCronRun("email-desk", "Could not move emails", [e.message])
    return Response.json({ error: e.message }, { status: 500 })
  }
  if (Object.keys(counts).length) {
    await logCronRun("email-desk", Object.entries(counts).map(([k, n]) => `${k}=${n}`).join(" "), null)
  }
  return Response.json({ counts })
}
