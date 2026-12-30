export const dynamic = "force-dynamic"
export const maxDuration = 45

import { serverClient } from "@/lib/supabaseServer"
import { paidFetch } from "@/lib/paidCalls"

// Three Things is Dalen's one to-do list (2026-12-30). It is its own app (Mac app and
// phone Shortcuts) in the walled-off `three_things` schema; PeerChair shows the same tasks.
// Everything goes through the database function three_things_api, so both apps follow the
// same rules. Do not read or write the three_things tables from anywhere else in PeerChair.
//
// GET  /api/three-things            -> { tasks: [...] }
// GET  /api/three-things?q=<name>   -> { people: [...] }   best matches for the people picker
// POST /api/three-things { action, id?, ... }
//   capture { text } · edit { title, details } · focus · pool · done · delete
//   put_back { to } · link { person_id, link_id? } · unlink { link_id }

const ACTIONS = new Set(["edit", "focus", "pool", "done", "delete", "put_back", "link", "unlink"])
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MODEL = process.env.DRAFT_EMAIL_MODEL || "claude-sonnet-4-6"

async function call(action, p) {
  const { data, error } = await serverClient().rpc("three_things_api", { p_action: action, p: p || {} })
  if (!error) return Response.json(data)
  const full = (error.message || "").includes("focus_full")
  return Response.json({ error: full ? "Focus is full. Finish or move one back first." : error.message }, { status: full ? 409 : 500 })
}

export async function GET(request) {
  const q = (new URL(request.url).searchParams.get("q") || "").trim()
  return q ? call("find_people", { q }) : call("list")
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}))

  if (body.action === "capture") {
    const text = (body.text || "").toString().trim().slice(0, 8000)
    if (!text) return Response.json({ error: "Type a task first." }, { status: 400 })
    return call("add", { raw: text, tasks: await tidy(text) })
  }

  if (!ACTIONS.has(body.action)) return Response.json({ error: "Unknown action" }, { status: 400 })
  if (!UUID.test(body.id || "")) return Response.json({ error: "id required" }, { status: 400 })
  if (body.action === "edit" && !(body.title || "").trim()) return Response.json({ error: "A task needs a title." }, { status: 400 })
  if (body.action === "link" && !UUID.test(body.person_id || "")) return Response.json({ error: "person_id required" }, { status: 400 })
  if (body.action === "unlink" && !UUID.test(body.link_id || "")) return Response.json({ error: "link_id required" }, { status: 400 })
  return call(body.action, {
    id: body.id, title: body.title, details: body.details, to: body.to,
    person_id: body.person_id, link_id: body.link_id,
  })
}

// Same instructions as the Three Things app. If the AI is unavailable the words are still saved.
const PROMPT = `You turn a note into to-do items for a personal daily task list.
Reply with only JSON: {"tasks":[{"title":"...","details":"...","people":["..."]}]}
- title: a short imperative action, at most 8 words, no trailing period.
- details: one to three short sentences keeping every specific (names, numbers, places, reasons). "" if nothing beyond the title.
- people: the names of the real people this task involves (someone to call, meet, write to, or do something for or about), as written, with first and last name when both are given. Leave out companies, products, apps, and authors or video makers who are only being cited. [] if none.
- Split into several tasks only when the note clearly has separate jobs.
- Fix obvious typos or mis-hearings; never invent facts.`

async function tidy(text) {
  try {
    const r = await paidFetch("capture_task", "https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "anthropic-version": "2023-06-01", "x-api-key": process.env.ANTHROPIC_API_KEY || "" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1500, system: PROMPT, messages: [{ role: "user", content: `Note:\n"""${text}"""` }] }),
      signal: AbortSignal.timeout(25000),
    })
    if (!r.ok) throw new Error("AI error " + r.status)
    const raw = (((await r.json()).content || []).find(b => b.type === "text") || {}).text || ""
    const parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1))
    const tasks = (Array.isArray(parsed.tasks) ? parsed.tasks : [])
      .filter(t => t && typeof t.title === "string" && t.title.trim()).slice(0, 5)
      .map(t => ({
        title: t.title.trim(),
        details: typeof t.details === "string" ? t.details.trim() : "",
        people: (Array.isArray(t.people) ? t.people : []).filter(p => typeof p === "string" && p.trim()),
      }))
    if (tasks.length) return tasks
  } catch (e) {
    console.error("three_things_tidy", e.message || e)
  }
  const first = text.split(/[.!?\n]/)[0].trim() || text
  const title = first.length > 70 ? first.slice(0, 69).trim() + "…" : first
  return [{ title, details: title === text ? "" : text, people: [] }]
}
