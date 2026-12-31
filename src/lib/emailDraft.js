// Puts one email Dalen wrote (a reply or a new one) into Outlook Drafts, with Dalen's own
// signature for that account. CFO SoCal unless Dalen asked for CFO Circle. It never sends: Dalen presses Send in Outlook.
// Keep it that way, there must be no send call here. `graph`, `db` and `upload` are passed in for testing.

const ME = "https://graph.microsoft.com/v1.0/me"
const BIG = 3 * 1024 * 1024 // Outlook takes larger files only in pieces
const PIECE = 10 * 320 * 1024
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
export const toHtml = (text) => `<div style="font-family:Aptos,Arial,Helvetica,sans-serif;font-size:12pt">${esc(text.trim()).replace(/\r?\n/g, "<br>")}</div>`

// The signature block at the end of an email Dalen sent: the first one, before anything quoted.
export function findSignature(html) {
  const s = String(html || "")
  const start = s.indexOf('<div id="ms-outlook-mobile-signature"')
  const quoted = s.indexOf('id="mail-editor-reference-message-container"')
  if (start < 0 || (quoted >= 0 && quoted < start)) return null
  const tags = /<(\/?)div\b[^>]*>/gi
  tags.lastIndex = start
  let depth = 0
  for (let t; (t = tags.exec(s)); ) {
    depth += t[1] ? -1 : 1
    if (depth === 0) {
      const block = s.slice(start, tags.lastIndex)
      const words = block.replace(/<[^>]*>/g, " ").replace(/&nbsp;|\s+/g, " ")
      return /Dalen\s+Lawrence/.test(words) ? block : null
    }
  }
  return null
}

const cids = (html) => [...new Set([...html.matchAll(/src="cid:([^"]+)"/gi)].map((m) => m[1]))]

// Reads the signature and its pictures from the sent email the database points to.
export async function loadSignature(source, { graph }) {
  const html = source && findSignature(source.html)
  if (!html) return { html: null, pictures: [], state: "none" }
  const wanted = cids(html)
  if (!wanted.length) return { html, pictures: [], state: "full" }
  // One saved in the database (email_desk.signatures) brings its own pictures.
  if (source.pictures) return { html, pictures: source.pictures, state: wanted.every((c) => source.pictures.some((p) => p.cid === c)) ? "full" : "no_picture" }
  let pictures = []
  try {
    const res = await graph(`${ME}/messages/${encodeURIComponent(source.id)}/attachments`, { headers: { Prefer: 'IdType="ImmutableId"' } })
    if (res.ok) pictures = ((await res.json()).value || []).filter((a) => a.contentBytes && wanted.includes(String(a.contentId || "").replace(/^<|>$/g, "")))
      .map((a) => ({ cid: String(a.contentId).replace(/^<|>$/g, ""), name: a.name || "picture", type: a.contentType || "image/jpeg", bytes: a.contentBytes }))
  } catch { /* the draft still gets the words of the signature */ }
  const got = new Set(pictures.map((p) => p.cid))
  // A picture that couldn't be read is left out, so the email shows no broken image.
  const clean = html.replace(/<img\b[^>]*>/gi, (tag) => { const c = cids(tag)[0]; return !c || got.has(c) ? tag : "" })
  return { html: clean, pictures, state: got.size === wanted.length ? "full" : "no_picture" }
}

export async function makeDraft(job, { graph, db, upload = fetch }) {
  const post = async (path, method, body) => {
    const res = await graph(ME + path, {
      method, headers: { "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, job.account || "dalen")
    if (!res.ok && !(res.status === 404 && path.endsWith("/createReply"))) throw new Error(`Outlook answered ${res.status}`)
    return res
  }
  async function attach(draftId, p, cid) {
    const at = `/messages/${encodeURIComponent(draftId)}/attachments`
    const data = Buffer.from(p.bytes, "base64")
    if (data.length < BIG) {
      await post(at, "POST", { "@odata.type": "#microsoft.graph.fileAttachment", name: p.name, contentType: p.type, contentBytes: p.bytes, isInline: true, contentId: cid })
      return
    }
    const res = await post(`${at}/createUploadSession`, "POST", { AttachmentItem: { attachmentType: "file", name: p.name, contentType: p.type, size: data.length, isInline: true, contentId: cid } })
    const { uploadUrl } = await res.json()
    for (let i = 0; i < data.length; i += PIECE) {
      const part = data.subarray(i, i + PIECE)
      const up = await upload(uploadUrl, { method: "PUT", body: part, headers: { "Content-Type": "application/octet-stream", "Content-Range": `bytes ${i}-${i + part.length - 1}/${data.length}` } })
      if (!up.ok) throw new Error(`Outlook answered ${up.status} to the picture`)
    }
  }

  let draft = null
  try {
    const sign = await loadSignature(job.signature, { graph })
    // The signature has Dalen's name, so a typed "Dalen" at the end would show it twice.
    const text = sign.html ? job.body.trim().replace(/\n\s*[-–—]?\s*Dalen( Lawrence)?\.?$/, "") || job.body : job.body
    const tag = String(job.id).slice(0, 8)
    let signature = sign.html || ""
    sign.pictures.forEach((p, i) => { signature = signature.replaceAll(`cid:${p.cid}`, `cid:sig${i}.${tag}`) })
    const mine = toHtml(text) + (signature ? "<br>" + signature : "")
    const toRecipients = [{ emailAddress: { address: job.to } }]
    const ccRecipients = (job.cc || []).map((address) => ({ emailAddress: { address } }))

    // A real reply when the email is in the same mailbox, so it stays in the same conversation.
    if (job.original_id) {
      const res = await post(`/messages/${encodeURIComponent(job.original_id)}/createReply`, "POST", {})
      if (res.ok) draft = await res.json()
    }
    if (draft) {
      const quoted = (draft.body && draft.body.content) || ""
      const at = quoted.search(/<body[^>]*>/i)
      const cut = at < 0 ? 0 : at + quoted.slice(at).indexOf(">") + 1
      // Exactly the addresses Dalen approved, whatever Outlook put there.
      await post(`/messages/${encodeURIComponent(draft.id)}`, "PATCH",
        { subject: job.subject, toRecipients, ccRecipients, bccRecipients: [], body: { contentType: "HTML", content: quoted.slice(0, cut) + mine + quoted.slice(cut) } })
    } else {
      draft = await (await post("/messages", "POST", { subject: job.subject, toRecipients, ccRecipients, body: { contentType: "HTML", content: mine } })).json()
    }
    for (const [i, p] of sign.pictures.entries()) await attach(draft.id, p, `sig${i}.${tag}`)
    await db("draft_done", { id: job.id, state: "drafted", draft_id: draft.id, web_link: draft.webLink || null, conversation_id: draft.conversationId || null, signature: sign.state })
    return "drafted"
  } catch (e) {
    if (draft) await post(`/messages/${encodeURIComponent(draft.id)}`, "DELETE").catch(() => {}) // only the draft made above
    await db("draft_done", { id: job.id, state: "failed", problem: String(e.message).slice(0, 300) })
    return "failed"
  }
}

// Which of the drafts made above has Dalen sent from Outlook? It keeps its id when it is sent. Only looks, changes nothing in Outlook.
export async function findSent(drafts, { graph, db }) {
  const sent = await Promise.all((drafts || []).map(async (d) => {
    try {
      const res = await graph(`${ME}/messages/${encodeURIComponent(d.draft_id)}?$select=isDraft,sentDateTime`, { headers: { Prefer: 'IdType="ImmutableId"' } }, d.account)
      const m = res.ok ? await res.json() : null // a deleted draft is simply not there
      if (!m || m.isDraft !== false) return false
      return (await db("draft_sent", { id: d.id, sent_at: m.sentDateTime || null })).ok
    } catch { return false } // the email store still finds it a few minutes later
  }))
  return sent.filter(Boolean).length
}
