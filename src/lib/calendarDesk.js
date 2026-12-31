// Adds the events Dalen asked for to the CFO SoCal calendar, from the list in calendar_desk.entries.
// It only adds: it never invites anyone, and never changes or deletes an entry.
import { calendar, FIELDS, ZONE, esc } from "@/lib/acg101"

export async function runCalendarDesk({ graph, db, deadline }) {
  const results = []
  for (const e of await db("todo")) {
    if (Date.now() > deadline) break
    try {
      const day = e.starts.slice(0, 10)
      const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
      // From 8:00 to 8:00 UTC is midnight to midnight in Los Angeles in winter, and an hour off in summer.
      const { value } = await calendar(graph, `/calendarView?startDateTime=${day}T08:00:00Z&endDateTime=${next}T08:00:00Z&$top=50&${FIELDS}`)
      const there = value.find((x) => (x.subject || "").trim().toLowerCase() === e.title.trim().toLowerCase())
      const at = (t) => ({ dateTime: t.slice(0, 19), timeZone: ZONE })
      const entry = there || await calendar(graph, "/events", { method: "POST", body: JSON.stringify({
        subject: e.title, start: at(e.starts), end: at(e.ends), showAs: e.show_as,
        location: { displayName: e.place || "", ...(e.address ? { address: e.address } : {}) },
        body: { contentType: "html", content: (e.details || "").split(/\n{2,}/).map((s) => `<p>${esc(s).replace(/\n/g, "<br>")}</p>`).join("") },
        transactionId: e.id,   // asking twice gives the same entry, not a second one
      }) })
      const state = there ? "already_there" : "on_calendar"
      await db("done", { id: e.id, state, outlook_id: entry.id, ical_uid: entry.iCalUId })
      results.push({ state })
    } catch (err) {
      await db("done", { id: e.id, problem: String(err.message).slice(0, 300) })
      results.push({ state: "retry", problem: `${e.title}: ${err.message}` })
    }
  }
  return results
}
