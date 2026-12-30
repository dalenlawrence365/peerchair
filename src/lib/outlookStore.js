// Keeps a complete copy of Dalen's Outlook email and calendars in the outlook schema (Dalen, 2026-12-30:
// "every single email that goes in or out of any Microsoft account fully documented in the database").
// Matching to people is a layer on top (views outlook.message_people and outlook.event_people), never a filter here.
//
// Email: Graph's "delta" list, folder by folder. The first round returns everything in the folder, later rounds only
// what changed. The place to carry on is saved with each page, so a run can stop anywhere.
// Calendars: read by period, because occurrences of a repeating meeting only show up that way.
import { serverClient } from "@/lib/supabaseServer"
import { graphFetch, readAccounts } from "@/lib/microsoft-auth"

const GRAPH = "https://graph.microsoft.com/v1.0/me"
const DAY = 86400000
const HISTORY_START = "2010-01-01"
const MAX_BYTES = 4 * 1024 ** 3   // stop before this could outgrow the database plan and cost money
const NOT_MAIL = ["drafts", "outbox", "syncissues", "conversationhistory"]
const STANDARD = ["inbox", "sentitems", "archive", "deleteditems", "junkemail", ...NOT_MAIL]
const MESSAGE_FIELDS = "id,internetMessageId,conversationId,subject,from,sender,toRecipients,ccRecipients,bccRecipients,sentDateTime,receivedDateTime,bodyPreview,body,isRead,isDraft,flag,importance,categories,hasAttachments,webLink"
const EVENT_FIELDS = "id,iCalUId,seriesMasterId,type,subject,body,start,end,isAllDay,originalStartTimeZone,location,onlineMeeting,onlineMeetingUrl,organizer,attendees,isOrganizer,responseStatus,showAs,sensitivity,isCancelled,categories,hasAttachments,webLink,createdDateTime,lastModifiedDateTime"

const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", zwnj: "", copy: "©", reg: "®", trade: "™", bull: "•" }
export function htmlToText(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/<br\b[^>]*>|<\/(div|tr|li|h[1-6]|table|blockquote)\s*>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, e) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? whole
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ""
    })
    .replace(/[ \u00a0\u200b\u200c\u034f\ufeff]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// Postgres refuses NUL and broken surrogate pairs, which real emails do contain.
function clean(v) {
  if (typeof v === "string") return v.replace(/\u0000/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
  if (Array.isArray(v)) return v.map(clean)
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)]))
  return v
}

const person = (r) => r?.emailAddress ? { name: r.emailAddress.name || null, address: r.emailAddress.address?.toLowerCase() || null } : null
const people = (list) => (list || []).map(person).filter(Boolean)
// Pictures pasted into the HTML as text can run to many megabytes; the email is readable without them.
const slimHtml = (h) => h ? h.replace(/data:[a-z0-9.+/-]+;base64,[a-z0-9+/=\s]{2000,}/gi, "data:,").slice(0, 2000000) : null
function bodies(b) {
  if (!b?.content) return { body_text: null, body_html: null }
  return b.contentType === "html"
    ? { body_text: htmlToText(b.content), body_html: slimHtml(b.content) }
    : { body_text: b.content, body_html: null }
}

export function toMessage(m, account, folder) {
  const from = person(m.from) || person(m.sender)
  return clean({
    graph_id: m.id, internet_message_id: m.internetMessageId || null, conversation_id: m.conversationId || null,
    direction: folder.kind === "sentitems" || from?.address === account.email ? "out" : "in",
    subject: m.subject || null, sender_name: from?.name || null, sender_address: from?.address || null,
    to_list: people(m.toRecipients), cc_list: people(m.ccRecipients), bcc_list: people(m.bccRecipients),
    sent_at: m.sentDateTime || null, received_at: m.receivedDateTime || null,
    preview: m.bodyPreview || null, ...bodies(m.body),
    is_read: m.isRead ?? null, flag: m.flag?.flagStatus || null, importance: m.importance || null, categories: m.categories || [],
    has_attachments: !!m.hasAttachments, web_link: m.webLink || null, problem: null,
  })
}

const utc = (t) => t?.dateTime ? t.dateTime.replace(/Z?$/, "Z") : null
export function toEvent(e) {
  return clean({
    graph_id: e.id, ical_uid: e.iCalUId || null, series_id: e.seriesMasterId || null, kind: e.type || null,
    title: e.subject || null, ...bodies(e.body),
    starts_at: utc(e.start), ends_at: utc(e.end), all_day: !!e.isAllDay, time_zone: e.originalStartTimeZone || null,
    location: e.location?.displayName || null, online_url: e.onlineMeeting?.joinUrl || e.onlineMeetingUrl || null,
    organizer: person(e.organizer),
    attendees: (e.attendees || []).map((a) => ({ ...person(a), type: a.type || null, response: a.status?.response || null })),
    is_organizer: e.isOrganizer ?? null, my_response: e.responseStatus?.response || null, show_as: e.showAs || null,
    sensitivity: e.sensitivity || null, is_canceled: !!e.isCancelled, categories: e.categories || [],
    has_attachments: !!e.hasAttachments, web_link: e.webLink || null,
    outlook_created_at: e.createdDateTime || null, outlook_changed_at: e.lastModifiedDateTime || null,
  })
}

class GraphError extends Error {
  constructor(status, text) { super(`Outlook HTTP ${status} ${text.slice(0, 200)}`); this.status = status; this.text = text }
}
async function get(account, url, prefer = []) {
  const res = await graphFetch(url, { cache: "no-store", headers: { Prefer: ['IdType="ImmutableId"', ...prefer].join(", ") } }, account.id)
  if (!res.ok) throw new GraphError(res.status, await res.text().catch(() => ""))
  return res.json()
}
async function getAll(account, url, prefer) {
  const all = []
  for (let next = url; next;) {
    const page = await get(account, next, prefer)
    all.push(...(page.value || []))
    next = page["@odata.nextLink"]
  }
  return all
}

function storeFor(account) {
  const sb = serverClient()
  return async (action, p = {}) => {
    const { data, error } = await sb.rpc("outlook_store", { p_action: action, p: { account: account.id, ...p } })
    if (error) throw new Error(`${action}: ${error.message}`)
    return data
  }
}

async function readFolders(account) {
  const kinds = {}
  for (const name of STANDARD) {
    try { kinds[(await get(account, `${GRAPH}/mailFolders/${name}?$select=id`)).id] = name }
    catch (e) { if (e.status !== 404) throw e }   // not every mailbox has every one
  }
  const folders = []
  const walk = async (url, skipped) => {
    for (const f of await getAll(account, url)) {
      if (String(f["@odata.type"] || "").includes("mailSearchFolder")) continue  // a saved search, not a place
      const kind = kinds[f.id] || null
      const skip = skipped || NOT_MAIL.includes(kind)
      folders.push({ graph_id: f.id, name: f.displayName || "", parent_id: f.parentFolderId || null, kind, total_items: f.totalItemCount ?? null, skipped: skip })
      if (f.childFolderCount) await walk(`${GRAPH}/mailFolders/${f.id}/childFolders?includeHiddenFolders=true&$top=100`, skip)
    }
  }
  await walk(`${GRAPH}/mailFolders?includeHiddenFolders=true&$top=100`, false)
  return folders
}

async function savePage(store, page) {
  try { return (await store("messages", page)).saved }
  catch (e) {
    // One odd email must not hold up the rest: save them one by one, and without its text if need be.
    // A database that is slow or away is a different thing: stop, and the next run reads this page again.
    const away = (x) => /timeout|timed out|fetch|gateway|connect|unavailable|deadlock/i.test(x.message)
    if (away(e)) throw e
    const base = { folder_id: page.folder_id, cursor: page.was, removed: [], done: false }
    for (const item of page.items) {
      try { await store("messages", { ...base, items: [item] }) }
      catch (one) { if (away(one)) throw one; await store("messages", { ...base, items: [{ ...item, body_text: null, body_html: null, preview: null, problem: String(one.message).slice(0, 300) }] }) }
    }
    await store("messages", { ...page, items: [] })
    return page.items.length
  }
}

async function saveFolder(account, store, folder, deadline) {
  let saved = 0
  let was = folder.cursor
  let next = was || `${GRAPH}/mailFolders/${folder.graph_id}/messages/delta?$select=${MESSAGE_FIELDS}`
  while (Date.now() < deadline) {
    let page
    try { page = await get(account, next, ["odata.maxpagesize=25"]) }
    catch (e) {
      if (was && (e.status === 410 || /syncState|resyncRequired/i.test(e.text || ""))) {
        await store("restart_folder", { folder_id: folder.graph_id })
        return { saved, done: false }
      }
      throw e
    }
    const removed = [], items = []
    for (let m of page.value || []) {
      if (m["@removed"]) { removed.push(m.id); continue }
      if (!("body" in m) || !m.receivedDateTime) {  // a change notice without the whole email
        try { m = await get(account, `${GRAPH}/messages/${encodeURIComponent(m.id)}?$select=${MESSAGE_FIELDS}`) }
        catch (e) { if (e.status === 404) continue; throw e }
      }
      if (!m.isDraft) items.push(toMessage(m, account, folder))
    }
    const link = page["@odata.nextLink"] || page["@odata.deltaLink"]
    if (!link) throw new Error("Outlook gave no place to carry on")
    const done = !page["@odata.nextLink"]
    saved += await savePage(store, { folder_id: folder.graph_id, items, removed, cursor: link, was, done })
    was = next = link
    if (done) return { saved, done }
  }
  return { saved, done: false }
}

// Once a day, a second opinion: list each folder afresh, without the change feed, and compare it with what is saved.
async function checkFolders(account, folders, deadline) {
  const sb = serverClient()
  const check = async (action, p = {}) => {
    const { data, error } = await sb.rpc("outlook_check", { p_action: action, p: { account: account.id, ...p } })
    if (error) throw new Error(`check ${action}: ${error.message}`)
    return data
  }
  if (!(await check("due"))) return
  for (const f of folders) {
    if (Date.now() > deadline) return   // tried again on the next run
    const live = await getAll(account, `${GRAPH}/mailFolders/${f.graph_id}/messages?$select=id,subject,receivedDateTime,isRead,isDraft&$top=500`)
    const items = live.filter((m) => !m.isDraft)
    await check("folder", { folder_id: f.graph_id, folder_name: f.name, drafts: live.length - items.length, items: clean(items.map((m) => ({
      graph_id: m.id, subject: m.subject || null, received_at: m.receivedDateTime, is_read: m.isRead ?? null }))) })
  }
  await check("done")
}

async function saveAttachmentLists(account, store, deadline) {
  for (const id of await store("attachments_todo")) {
    if (Date.now() > deadline) return
    let items
    try {
      items = (await getAll(account, `${GRAPH}/messages/${encodeURIComponent(id)}/attachments?$select=name,contentType,size,isInline`))
        .map((a) => clean({ name: a.name || null, type: a.contentType || null, size: a.size ?? null, inline: !!a.isInline }))
    } catch (e) { if (e.status !== 404) throw e; continue }
    await store("attachments", { graph_id: id, items })
  }
}

async function savePeriod(account, store, cal, from, to, extra) {
  const run_at = new Date(Date.now() - 1000).toISOString()
  let changed = 0
  let next = `${GRAPH}/calendars/${cal.graph_id}/calendarView?startDateTime=${from}&endDateTime=${to}&$top=50&$select=${EVENT_FIELDS}`
  while (next) {
    const page = await get(account, next, ['outlook.timezone="UTC"'])
    changed += (await store("events", { calendar_id: cal.id, items: (page.value || []).map(toEvent).filter((e) => e.starts_at) })).changed
    next = page["@odata.nextLink"]
  }
  await store("events_done", { calendar_id: cal.id, run_at, from, to, ...extra })
  return changed
}

async function saveCalendars(account, store, deadline, problems) {
  const list = await getAll(account, `${GRAPH}/calendars?$top=100`)
  const calendars = await store("calendars", { items: list.map((c) => clean({
    graph_id: c.id, name: c.name || null, owner_name: c.owner?.name || null, owner_address: c.owner?.address?.toLowerCase() || null,
    can_edit: c.canEdit ?? null, is_default: !!c.isDefaultCalendar,
  })) })
  const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10) + "T00:00:00Z"
  let changed = 0
  for (const cal of calendars) {
    try {
      changed += cal.wide_due
        ? await savePeriod(account, store, cal, day(-30), day(730), { wide: true })
        : await savePeriod(account, store, cal, day(-7), day(60), {})
      // The past, two years at a time, once.
      let to = cal.history_to || day(-29).slice(0, 10)
      while (to > HISTORY_START && Date.now() < deadline) {
        let from = `${Number(to.slice(0, 4)) - 2}-01-01`
        if (from < HISTORY_START) from = HISTORY_START
        changed += await savePeriod(account, store, cal, `${from}T00:00:00Z`, `${to}T00:00:00Z`, { history_to: from })
        to = from
      }
    } catch (e) {
      problems.push(`calendar "${cal.name}": ${e.message}`)
      await store("calendar_problem", { calendar_id: cal.id, problem: e.message.slice(0, 300) }).catch(() => {})
    }
  }
  return changed
}

async function saveAccount(account, deadline) {
  const store = storeFor(account)
  const out = { account: account.label, emails: 0, events: 0, problems: [] }
  const claim = await store("claim", { email: account.email })
  if (!claim.ok) return { ...out, busy: true }
  try {
    if (claim.bytes > MAX_BYTES) throw new Error("the saved email has reached 4 GB, so saving has stopped before it could cost money")
    try { out.events = await saveCalendars(account, store, Math.min(deadline, Date.now() + 90000), out.problems) }
    catch (e) { out.problems.push("calendars: " + e.message) }
    const folders = await store("folders", { items: await readFolders(account) })
    out.foldersLeft = 0
    for (const f of folders) {
      try {
        const r = await saveFolder(account, store, f, deadline)
        out.emails += r.saved
        if (!r.done) out.foldersLeft++
      } catch (e) {
        out.foldersLeft++
        out.problems.push(`folder "${f.name}": ${e.message}`)
        if (e.status === 429) break
      }
    }
    await saveAttachmentLists(account, store, deadline)
    if (!out.foldersLeft) await checkFolders(account, folders, deadline)
  } catch (e) {
    out.problems.push(e.message)
  } finally {
    await store("release", { problem: out.problems[0] || null }).catch(() => {})
  }
  return out
}

export async function saveOutlook(deadline) {
  return Promise.all((await readAccounts()).map((a) => saveAccount(a, deadline).catch((e) => ({ account: a.label, problems: [e.message] }))))
}
