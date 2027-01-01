// Moves one email in Outlook the way Dalen asked on Email Desk: out of the inbox to
// Archive or Deleted Items, or back again. It never deletes anything permanently, and
// it saves the full text before the email leaves the inbox.
//
// graph(url, init, accountId) and db(action, data) are passed in so this can be tested
// against a pretend mailbox.

const ME = "https://graph.microsoft.com/v1.0/me"
const FOLDER = { archive: "archive", deleted: "deleteditems", inbox: "inbox" }
const FIELDS = "$select=id,internetMessageId,subject,receivedDateTime,from,parentFolderId,body"
const LABEL = { dalen: "CFO SoCal", "cfo-circle": "CFO Circle", stalliant: "Stalliant" }

export function plainText(msg) {
  const raw = (msg.body && msg.body.content) || ""
  if (msg.body && msg.body.contentType === "text") return raw.trim().slice(0, 100000)
  return raw
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, "&")
    .replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*(\n\s*)+/g, "\n\n").trim().slice(0, 100000)
}

const sender = (m) => ((m.from && m.from.emailAddress && m.from.emailAddress.address) || "").toLowerCase()
// The filter goes in a URL, and a message id can hold + and &.
const list = (filter) => `${ME}/mailFolders/inbox/messages?$filter=${encodeURIComponent(filter)}&${FIELDS}&$top=25`

async function read(graph, url, account) {
  const res = await graph(url, {}, account)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${LABEL[account] || account}: Outlook answered ${res.status}`)
  return res.json()
}

// Every copy of this email that is in an inbox now. Only the exact email counts: same
// moment, same subject, same sender. If two different emails fit, neither is touched.
async function findCopies(job, accounts, graph) {
  const at = new Date(job.received_at).getTime()
  const iso = (ms) => new Date(ms).toISOString()
  let first = null
  for (const a of accounts) {
    const data = await read(graph, list(`receivedDateTime ge ${iso(at - 1000)} and receivedDateTime le ${iso(at + 1000)}`), a.id)
    const fits = ((data && data.value) || []).filter((m) =>
      job.outlook_id && m.id === job.outlook_id ||
      ((m.subject || "") === (job.subject || "") && job.addresses.includes(sender(m))))
    const exact = fits.filter((m) => m.id === job.outlook_id)
    const pick = exact.length ? exact : fits
    if (pick.length > 1) return { ambiguous: true }
    if (pick.length) { first = { account: a.id, msg: pick[0] }; break }
  }
  if (!first) return { copies: [] }
  const copies = [first]
  if (first.msg.internetMessageId) {
    for (const a of accounts) {
      if (a.id === first.account) continue
      const data = await read(graph, list(`internetMessageId eq '${first.msg.internetMessageId.replace(/'/g, "''")}'`), a.id)
      for (const m of (data && data.value) || []) copies.push({ account: a.id, msg: m })
    }
  }
  return { copies }
}

export async function moveEmail(job, { accounts, graph, db }) {
  const finish = (state, problem) => db("finish", { id: job.id, place: job.place, state, problem: problem || null }).then(() => state)
  // Ids that come from the email store are Outlook's permanent ones, and have to be asked for as such.
  const move = async (account, id, place, immutable) => {
    const res = await graph(`${ME}/messages/${encodeURIComponent(id)}/move`, {
      method: "POST", headers: { "Content-Type": "application/json", ...(immutable ? { Prefer: 'IdType="ImmutableId"' } : {}) },
      body: JSON.stringify({ destinationId: FOLDER[place] }),
    }, account)
    if (res.status === 404) return false
    if (!res.ok) throw new Error(`${LABEL[account] || account}: Outlook answered ${res.status} to the move`)
    const moved = await res.json()
    await db("moved_copy", { id: job.id, account, old_id: id, new_id: moved.id, place, immutable: !!immutable })
    return true
  }
  try {
    // Copies already moved earlier: bring them back, or on to the other folder.
    let lost = 0
    for (const c of job.copies) if (!(await move(c.account, c.id, job.place, c.immutable))) lost++
    if (job.place === "inbox") return finish(lost ? "failed" : "done", lost ? "It is no longer where it was put, so it could not be brought back." : null)

    const found = await findCopies(job, accounts, graph)
    if (found.ambiguous) return finish("failed", "Two emails look the same, so neither was moved.")
    if (!found.copies.length) return job.copies.length ? finish("done") : finish("not_found", "It was not in your inbox.")

    const original = found.copies[0].msg
    await db("save_text", { id: job.id, text: plainText(original), internet_message_id: original.internetMessageId || null })
    let blocked = null
    for (const c of found.copies) {
      const account = accounts.find((a) => a.id === c.account)
      if (!account.canMove) { blocked = account; continue }
      await move(c.account, c.msg.id, job.place)
    }
    if (blocked) return finish("needs_permission", `PeerChair may read ${LABEL[blocked.id]} mail but not move it.`)
    return finish("done")
  } catch (e) {
    return finish("retry", String(e.message).slice(0, 300))
  }
}

// Carries read or unread, as Dalen set it on Email Desk, to every copy of the email.
export async function markRead(job, { graph, db }) {
  let problem = null
  for (const c of job.copies) {
    try {
      const res = await graph(`${ME}/messages/${encodeURIComponent(c.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
        body: JSON.stringify({ isRead: job.read }),
      }, c.account)
      if (!res.ok && res.status !== 404) problem = `${LABEL[c.account] || c.account}: Outlook answered ${res.status}`
    } catch (e) { problem = String(e.message).slice(0, 300) }
  }
  await db("read_done", { id: job.id, set_at: job.set_at, problem })
  return problem ? "not marked" : "marked"
}
