// Sends one reply Dalen wrote on Email Desk and pressed Send on, from CFO SoCal.
// It is built as an Outlook draft first and then sent, so a repeated request can
// never send it twice. `graph` and `db` are passed in for testing.

const ME = "https://graph.microsoft.com/v1.0/me"
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
export const toHtml = (text) => `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${esc(text.trim()).replace(/\r?\n/g, "<br>")}</div>`

export async function sendReply(job, { graph, db }) {
  const done = (state, problem) => db("reply_done", { id: job.id, state, problem: problem || null }).then(() => state)
  const post = (path, method, body) => graph(ME + path, {
    method, headers: { "Content-Type": "application/json", Prefer: 'IdType="ImmutableId"' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const toRecipients = [{ emailAddress: { address: job.to } }]
  let draft = null
  let pressed = false
  try {
    // A real reply when the email is in the CFO SoCal mailbox, so it stays in the same conversation.
    if (job.original_id) {
      const res = await post(`/messages/${encodeURIComponent(job.original_id)}/createReply`, "POST", {})
      if (res.ok) draft = await res.json()
      else if (res.status !== 404) throw new Error(`Outlook answered ${res.status}`)
    }
    if (draft) {
      const quoted = (draft.body && draft.body.content) || ""
      const at = quoted.search(/<body[^>]*>/i)
      const cut = at < 0 ? 0 : at + quoted.slice(at).indexOf(">") + 1
      const content = quoted.slice(0, cut) + toHtml(job.body) + quoted.slice(cut)
      // Exactly the address Dalen saw, whatever Outlook put there.
      const res = await post(`/messages/${encodeURIComponent(draft.id)}`, "PATCH",
        { subject: job.subject, toRecipients, ccRecipients: [], bccRecipients: [], body: { contentType: "HTML", content } })
      if (!res.ok) throw new Error(`Outlook answered ${res.status}`)
    } else {
      const res = await post("/messages", "POST", { subject: job.subject, toRecipients, body: { contentType: "HTML", content: toHtml(job.body) } })
      if (!res.ok) throw new Error(`Outlook answered ${res.status}`)
      draft = await res.json()
    }
    pressed = true
    const sent = await post(`/messages/${encodeURIComponent(draft.id)}/send`, "POST")
    if (sent.ok) return done("sent")
    if ([400, 401, 403].includes(sent.status)) { pressed = false; throw new Error(`Outlook refused to send it (${sent.status})`) }
    return done("unknown", `Outlook answered ${sent.status}`)
  } catch (e) {
    const why = String(e.message).slice(0, 300)
    if (pressed) return done("unknown", why)
    if (draft) await post(`/messages/${encodeURIComponent(draft.id)}`, "DELETE").catch(() => {}) // only the draft made above
    return done("failed", why)
  }
}
