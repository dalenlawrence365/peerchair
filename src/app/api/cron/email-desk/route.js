import { cronSecret } from "@/lib/cronAuth"
import { serverClient } from "@/lib/supabaseServer"
import { graphFetch, readAccounts } from "@/lib/microsoft-auth"
import { clearCronFailure, logCronRun } from "@/lib/cron-audit"
import { moveEmail, markRead } from "@/lib/emailMover"
import { findSent, loadSignature, makeDraft } from "@/lib/emailDraft"
import { copyPictures } from "@/lib/smallPicture"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// Every minute: put the replies Dalen finished on Email Desk into Outlook Drafts, carry
// read and unread over to Outlook, record what Dalen did in Outlook itself, then move the
// emails Dalen archived or deleted on Email Desk. Nothing is ever sent from here: Dalen
// presses Send in Outlook.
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
    // Once: keep Dalen's signature, photo included, as the fixed one for each account.
    const source = await db("next_signature")
    if (source) {
      const { html, pictures, state } = await loadSignature(source, { graph: graphFetch })
      if (state === "full") await db("save_signature", { id: source.id, html, pictures })
      counts["signature " + state] = 1
    }
    while (Date.now() - started < 20000) {
      const job = await db("next_draft")
      if (!job) break
      const state = "reply " + await makeDraft(job, { graph: graphFetch, db })
      counts[state] = (counts[state] || 0) + 1
    }
    // A reply Dalen has sent from Outlook takes its email off the list.
    const sent = await findSent(await db("open_drafts"), { graph: graphFetch, db })
    if (sent) counts["sent from outlook"] = sent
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
    // Small copies of the contact pictures Dalen saved, for the card on Email Desk.
    const people = Date.now() - started < 30000 ? await db("next_pictures") : null
    if (people) {
      const pictures = await copyPictures(people)
      await db("pictures_done", { pictures })
      counts.pictures = pictures.filter((x) => x.data).length
    }
  } catch (e) {
    await logCronRun("email-desk", "Could not move emails", [e.message])
    return Response.json({ error: e.message }, { status: 500 })
  }
  if (Object.keys(counts).length) {
    await logCronRun("email-desk", Object.entries(counts).map(([k, n]) => `${k}=${n}`).join(" "), null)
  } else {
    await clearCronFailure(sb, "email-desk").catch(() => {})
  }
  return Response.json({ counts })
}
