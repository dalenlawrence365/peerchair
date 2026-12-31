// Puts every ACG 101 event that is emailed to Dalen on the CFO SoCal calendar as tentative, with the details filled
// in, and archives the email once the event is there (Dalen, 2026-12-31).
//
// The emails often leave out the time and the place, so the details come from the event's own page on acg.org, which
// the email links to. No AI. Several reminders for one event make one entry; a later email only changes what ACG
// changed, and never what Dalen changed in Outlook. An entry Dalen deletes stays deleted.
//
// graph, db and fetch are passed in so this can be tested against a pretend calendar. What was read is in schema acg101.
import { htmlToText } from "@/lib/outlookStore"

const CAL = "https://graph.microsoft.com/v1.0/me/calendar"
const SITE = "https://www.acg.org"
export const ZONE = "Pacific Standard Time"   // Outlook's name for Los Angeles time, summer and winter
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?"

const pad = (n) => String(n).padStart(2, "0")
function dayOf(year, month, day) {
  const d = new Date(Date.UTC(year, month, day))
  return d.getUTCMonth() === month && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null
}
const nextDay = (day) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
export const today = (now) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })

// "5:30-8:30pm", "9 AM - 10:30 AM", "11 AM - 1:30 PM". Without its own am or pm, the first time takes the second's.
function times(text) {
  const m = text.match(/\b(\d{1,2})(?::(\d\d))?\s*([ap])?\.?m?\.?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b/i)
  if (!m) return null
  const hour = (h, half) => (Number(h) % 12) + (half.toLowerCase() === "p" ? 12 : 0)
  const start = `${pad(hour(m[1], m[3] || m[6]))}:${m[2] || "00"}`, end = `${pad(hour(m[4], m[6]))}:${m[5] || "00"}`
  return Number(m[1]) <= 12 && Number(m[4]) <= 12 && start < end ? { start, end } : null
}

// "September 23, 2026 5:30 PM - 8:30 PM PDT"
function when(text) {
  const m = text.match(new RegExp(`${MONTH}\\s+(\\d{1,2}),?\\s+(20\\d\\d)(.*)`, "is"))
  if (!m || /\b[ECM][SD]T\b/.test(m[4])) return null
  const day = dayOf(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]))
  return day && { day, ...(times(m[4]) || {}) }
}

// Every day an email names, in order. Without a year it is the first such day from the email on.
export function daysNamed(text, receivedAt) {
  const found = [], from = today(receivedAt)
  for (const m of text.matchAll(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*,?\\s+(20\\d\\d))?`, "gi"))) {
    const month = MONTHS.indexOf(m[1].toLowerCase()), year = Number(m[3] || from.slice(0, 4))
    let day = dayOf(year, month, Number(m[2]))
    if (day && !m[3] && day < from) day = dayOf(year + 1, month, Number(m[2]))
    if (day && !found.includes(day)) found.push(day)
  }
  return found
}

const pick = (html, re) => { const m = html.match(re); return m ? htmlToText(m[1]).replace(/\s+/g, " ").trim() : "" }
const between = (html, a, b) => { const i = html.search(a); if (i < 0) return ""; const rest = html.slice(i); const j = rest.slice(1).search(b); return j < 0 ? rest : rest.slice(0, j + 1) }

export function readPage(html, url) {
  const w = when(pick(html, /<h5>\s*When:\s*<\/h5>\s*<p>([\s\S]*?)<\/p>/i))
  const title = pick(html, /property="og:title" content="([^"]*)"/i)
  const page_id = (html.match(/href="\/event\/(\d+)\/ics"/) || [])[1]
  if (!w || !title || !page_id) return null
  const span = (name) => pick(html, new RegExp(`<span class="${name}">([\\s\\S]*?)</span>`, "i"))
  const street = ["address-line1", "address-line2"].map(span).filter(Boolean).join(", ")
  const about = between(html, /<div class="[^"]*field--name-field-event-body/i, /<h2 class="event-section-title"|Hosted by:/i)
  const speakers = html.split(/<h3\s+class="bio-name">/i).slice(1).map((s) => {
    const name = pick(s, /^([\s\S]*?)<\/h3>/), org = pick(s, /field--name-field-person-org\b[^>]*>([\s\S]*?)<\/div>/i).replace(/,$/, ""), role = pick(s, /field--name-field-person-orgtitle\b[^>]*>([\s\S]*?)<\/div>/i)
    return [name, role, org].filter(Boolean).join(", ")
  })
  return {
    page_id, url, title, ...w,
    place: pick(html, /field--name-field-event-location-name[\s\S]*?<div class="field__item">([\s\S]*?)<\/div>/i),
    address: { street, city: span("locality"), state: span("administrative-area"), postalCode: span("postal-code") },
    about: htmlToText(about.replace(/^<div[^>]*>\s*<div class="field__label">Body<\/div>/i, "").replace(/<li\b[^>]*>/gi, "• ")).replace(/\n{3,}/g, "\n\n").slice(0, 8000),
    speakers,
  }
}

// ACG's list of coming events, for an email whose link does not lead to an event page.
export function readList(html) {
  return html.split('class="events-search-result"').slice(1).map((c) => ({
    day: (when(pick(c, /events-search-result--date">([\s\S]*?)<\/div>/)) || {}).day,
    path: (c.match(/href="(\/101\/events\/[^"?#]+)"/) || [])[1],
  })).filter((c) => c.day && c.path)
}

export function registerLinks(html) {
  const links = []
  for (const m of String(html || "").matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (/click here|regist/i.test(htmlToText(m[2])) && !/unsubscribe|sponsor/i.test(htmlToText(m[2]))) links.push(m[1].replace(/&amp;/g, "&"))
  }
  return [...new Set(links)].slice(0, 3)
}

// Only ever opens ACG's own addresses, and never the registration page itself.
export function safeUrl(link, base) {
  let u
  try { u = new URL(link, base) } catch (e) { return null }
  if (u.hostname.endsWith(".awstrack.me")) {   // the real address is written inside the link
    const inner = decodeURIComponent((u.pathname.match(/^\/L0\/([^/]+)/) || [])[1] || "")
    return inner ? safeUrl(inner) : null
  }
  const reg = u.hostname === "my.acg.org" && u.pathname.match(/^\/integratedEvents\/register\/([\w-]+)/i)
  if (reg) return `${SITE}/101/events/${reg[1].toLowerCase()}`
  if (u.hostname === "send.acg.org") return u.href
  if (/^(www\.)?acg\.org$/.test(u.hostname) && u.pathname.startsWith("/101/events/")) return SITE + u.pathname
  return null
}

async function open(fetch, link) {
  let url = safeUrl(link)
  for (let i = 0; url && i < 8; i++) {
    const res = await fetch(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0" } })
    if (res.status >= 300 && res.status < 400) { url = safeUrl(res.headers.get("location"), url); continue }
    if (res.status === 404 || res.status === 410) return null
    if (!res.ok) throw new Error(`acg.org answered ${res.status}`)
    return url.startsWith(SITE) ? { url, html: await res.text() } : null
  }
  return null
}

async function readList101(fetch) {
  const res = await fetch(`${SITE}/101/events`, { cache: "no-store", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0" } })
  if (!res.ok) throw new Error(`acg.org answered ${res.status}`)
  return readList(await res.text())
}

const emailText = (m) => `${m.subject || ""}\n${m.body_text || ""}`

async function eventsIn(m, fetch) {
  const pages = new Map()
  const add = async (link) => {
    const got = await open(fetch, link)
    const page = got && readPage(got.html, got.url)
    if (page) pages.set(page.page_id, page)
  }
  for (const link of registerLinks(m.body_html)) await add(link)
  if (pages.size) return [...pages.values()]
  const days = daysNamed(emailText(m), m.received_at)
  if (!days.length) return []
  for (const c of await readList101(fetch)) if (days.includes(c.day)) await add(SITE + c.path)
  if (pages.size) return [...pages.values()]
  // No page at all: the email itself, if it is clearly about one day.
  if (days.length > 1 || !/regist/i.test(emailText(m))) return []
  const named = (m.subject || "").match(/ACG 101\b[^!|]*/i)
  return [{ page_id: null, url: null, title: named ? named[0].trim() : "ACG 101 event", day: days[0], ...(times(m.body_text || "") || {}), place: "", address: {}, about: (m.body_text || "").split(/\n(?:Upcoming events?|Unsubscribe|Questions\? Contact)/i)[0].slice(0, 8000), speakers: [] }]
}

export const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
export function toOutlook(ev, registered) {
  const block = (s) => `<p>${esc(s).replace(/\n/g, "<br>")}</p>`
  const parts = []
  if (registered) parts.push(block(registered))
  if (!ev.start) parts.push(block("ACG has not given the time yet, so this is down for the whole day."))
  if (ev.url) parts.push(`<p>Event page and registration: <a href="${esc(ev.url)}">${esc(ev.url)}</a></p>`)
  if (ev.about) parts.push(...ev.about.split(/\n{2,}/).map(block))
  if (ev.speakers.length) parts.push(block("Speakers\n" + ev.speakers.join("\n")))
  const a = ev.address
  return {
    subject: ev.title,
    time: ev.start
      ? { isAllDay: false, start: { dateTime: `${ev.day}T${ev.start}:00`, timeZone: ZONE }, end: { dateTime: `${ev.day}T${ev.end}:00`, timeZone: ZONE } }
      : { isAllDay: true, start: { dateTime: `${ev.day}T00:00:00`, timeZone: ZONE }, end: { dateTime: `${nextDay(ev.day)}T00:00:00`, timeZone: ZONE } },
    location: { displayName: [ev.place, a.street, [a.city, [a.state, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", "),
      ...(a.street ? { address: { street: a.street, city: a.city, state: a.state, postalCode: a.postalCode, countryOrRegion: "United States" } } : {}) },
    body: { contentType: "html", content: parts.join("") },
  }
}
const seen = (e) => ({ subject: e.subject || "", location: e.location?.displayName || "", body: e.body ? htmlToText(e.body.content).replace(/\s+/g, " ") : "" })
export const FIELDS = "$select=id,iCalUId,subject,location,body,start,end,isAllDay,showAs"

export async function calendar(graph, path, init) {
  const res = await graph(CAL + path, { ...init, cache: "no-store", headers: { "Content-Type": "application/json", Prefer: `IdType="ImmutableId", outlook.timezone="${ZONE}"` } })
  if (!res.ok) throw new Error(`Outlook calendar answered ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`)
  return res.json()
}
// Asked by calendar, not by id: an entry Dalen deleted can still be opened by its id.
const current = async (graph, row) => (await calendar(graph, `/events?$filter=${encodeURIComponent(`iCalUId eq '${row.ical_uid.replace(/'/g, "''")}'`)}&${FIELDS}`)).value[0] || null

async function putOnCalendar(ev, registered, { graph, db }) {
  let row = await db("event", { page_id: ev.page_id, day: ev.day })
  if (["removed", "canceled", "already_there"].includes(row.state)) return row
  // A later email read without its page must not wipe out what the page gave.
  if (!ev.page_id && row.page_id) return row
  registered = registered || row.registered
  const want = toOutlook(ev, registered)
  const { time, ...rest } = want
  const save = (state, e) => db("save", { id: row.id, day: ev.day, state, wanted: want, registered, ...(e ? { outlook_id: e.id, ical_uid: e.iCalUId, written: seen(e) } : {}) })

  if (row.state === "new") {
    const there = (await calendar(graph, `/calendarView?startDateTime=${ev.day}T08:00:00Z&endDateTime=${nextDay(ev.day)}T08:00:00Z&$top=50&${FIELDS}`)).value.find((e) => /\bacg\s*101\b/i.test(e.subject || ""))
    if (there) return save("already_there", there)
    // transactionId: if the answer got lost, asking again gives back the same entry instead of a second one.
    return save("on_calendar", await calendar(graph, "/events", { method: "POST", body: JSON.stringify({ ...rest, ...time, showAs: "tentative", transactionId: row.id }) }))
  }

  const now = await current(graph, row)
  if (!now) return db("save", { id: row.id, state: "removed" })
  const same = (a, b) => canonical(a) === canonical(b)
  const patch = same(time, row.wanted.time) ? {} : { ...time }
  const mine = seen(now)
  for (const k of ["subject", "location", "body"]) if (!same(rest[k], row.wanted[k]) && mine[k] === row.written[k]) patch[k] = rest[k]
  if (!Object.keys(patch).length) return row
  const after = await calendar(graph, `/events/${encodeURIComponent(now.id)}`, { method: "PATCH", body: JSON.stringify(patch) })
  // What Dalen changed stays marked as theirs: only fields written now are remembered as ours.
  const written = { ...row.written }
  for (const k of ["subject", "location", "body"]) if (patch[k]) written[k] = seen(after)[k]
  return db("save", { id: row.id, day: ev.day, state: "on_calendar", wanted: want, written, registered })
}
// The database gives keys back in its own order.
const canonical = (v) => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x)

const CALLED_OFF = /\b(event|panel|luncheon|social|meeting|celebration|breakfast)\b[^.!\n]{0,60}\b(is|has been|was)\s+(cancell?ed|postponed)\b/i
const calledOff = (m, evs) => /\b(cancell?ed|cancell?ation|postponed)\b/i.test(m.subject || "") || CALLED_OFF.test(m.body_text || "") || evs.some((e) => /\b(cancell?ed|postponed)\b/i.test(e.title))

export async function readEmail(m, { graph, db, fetch, now = Date.now() }) {
  const finish = (state, more) => db("done", { message_id: m.id, state, ...more }).then((r) => ({ state, archived: !!r?.archived }))
  try {
    const all = await eventsIn(m, fetch)
    const evs = all.filter((e) => e.day >= today(now))
    if (calledOff(m, all)) {   // marked on the calendar, and the email stays in the inbox for Dalen to see
      for (const ev of evs) {
        const row = await db("event", { page_id: ev.page_id, day: ev.day })
        const e = row.state === "on_calendar" && await current(graph, row)
        if (e) await calendar(graph, `/events/${encodeURIComponent(e.id)}`, { method: "PATCH", body: JSON.stringify({ subject: `CALLED OFF? See ACG's email: ${e.subject}`.slice(0, 250) }) })
        await db("save", { id: row.id, state: "canceled" })
      }
      return finish("canceled")
    }
    if (!all.length) return finish("no_event")
    if (!evs.length) return finish("past")
    const conf = /^registration confirmation:/i.test(m.subject || "")
    const paid = conf && (m.body_text || "").match(/Amount paid:\s*\$?([\d.,]+)/i)
    const registered = conf ? `You are registered. ACG confirmed it on ${new Date(m.received_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "long", day: "numeric", year: "numeric" })}${paid ? `, amount paid $${paid[1]}` : ""}.` : null
    const rows = []
    for (const ev of evs) rows.push(await putOnCalendar(ev, registered, { graph, db }))
    const event_ids = rows.map((r) => r.id)
    if (rows.every((r) => ["on_calendar", "already_there"].includes(r.state))) return finish("on_calendar", { event_ids })
    return finish(rows.some((r) => r.state === "canceled") ? "canceled" : "removed", { event_ids })
  } catch (e) {
    await finish("retry", { problem: String(e.message).slice(0, 300) })
    return { state: "retry", problem: e.message }
  }
}

export async function runAcg101({ graph, db, fetch, deadline }) {
  const { can_write, emails, pages = [] } = await db("todo")
  // Until Dalen has reconnected CFO SoCal, PeerChair may only read the calendar, so everything waits.
  if (!can_write) return { waiting: emails.length, needs_permission: true, results: [] }
  const results = []
  // Events taken from ACG's website rather than from an email (table acg101.pages).
  for (const path of pages) {
    if (Date.now() > deadline) break
    try {
      const got = await open(fetch, SITE + path)
      const ev = got && readPage(got.html, got.url)
      if (!ev) throw new Error("the event page could not be read")
      const row = ev.day >= today(Date.now()) ? await putOnCalendar(ev, null, { graph, db }) : null
      await db("page_done", { path, state: row ? row.state : "past", event_id: row && row.id })
      results.push({ state: row ? row.state : "past" })
    } catch (e) {
      await db("page_done", { path, problem: String(e.message).slice(0, 300) })
      results.push({ state: "retry", problem: `${path}: ${e.message}` })
    }
  }
  for (const m of emails) {
    if (Date.now() > deadline) break
    results.push(await readEmail(m, { graph, db, fetch }))
  }
  return { waiting: 0, results }
}
