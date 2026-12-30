export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"
import { buildReport } from "@/lib/morningCash"

// Morning cash report (page: /cash). A scheduled Claude run reads QuickBooks every morning and
// saves the day's numbers with the database function save_morning_cash. This route only reads them.
// Behind the PeerChair login (middleware).

async function load(db) {
  const [day, settings] = await Promise.all([
    db.from("morning_cash_days").select("data, saved_at").order("report_date", { ascending: false }).limit(1).maybeSingle(),
    db.from("morning_cash_settings").select("key, value"),
  ])
  if (day.error || settings.error) throw new Error((day.error || settings.error).message)
  const s = Object.fromEntries(settings.data.map((r) => [r.key, r.value]))
  return { day: day.data, config: s.config, seen: s.seen || {} }
}

export async function GET() {
  try {
    const { day, config, seen } = await load(serverClient())
    if (!day || !config) return Response.json({ error: "There is no report saved yet." }, { status: 404 })
    return Response.json({ ...buildReport(day.data, config, seen), saved_at: day.saved_at }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    console.error("morning-cash", e.message)
    return Response.json({ error: "The report didn't load. Refresh to try again." }, { status: 500 })
  }
}

// POST { ids: [...] } marks those feed items as seen. Changes nothing in QuickBooks.
export async function POST(req) {
  const body = await req.json().catch(() => ({}))
  if (!Array.isArray(body.ids)) return Response.json({ error: "That wasn't saved. Try again." }, { status: 400 })
  try {
    const db = serverClient()
    const { day, seen } = await load(db)
    // Only ids in the current report count, which also keeps the saved list short.
    const current = day.data.feed_items.map((t) => t.book + ":" + t.account_id + "-" + t.id)
    const marked = new Set([...(seen.ids || []), ...body.ids])
    const value = { ...seen, ids: current.filter((id) => marked.has(id)) }
    const { error } = await db.from("morning_cash_settings").upsert({ key: "seen", value, updated_at: new Date().toISOString() })
    if (error) throw new Error(error.message)
    return Response.json({ ok: true })
  } catch (e) {
    console.error("morning-cash seen", e.message)
    return Response.json({ error: "That wasn't saved. Try again." }, { status: 500 })
  }
}
