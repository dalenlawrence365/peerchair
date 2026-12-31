export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// Contacts that may be the same person, and people added from their emails.
// Everything lives in the `intake` schema; the database function contacts_check is the only way in.
// GET -> { pairs, differences, added }. POST { action: "merge" | "different", a, b } settles one pair;
// { action: "use" | "keep", ids } settles details that differ from the person's own email.
export async function GET() {
  const sb = serverClient()
  const { data, error } = await sb.rpc("contacts_check", { p_action: "list", p: {} })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ ...data, badges: await badges(sb, data) })
}

// What each listed person is in PeerChair (ProVisors, CFO, sponsor…), by id, for <PersonBadges>.
async function badges(sb, d) {
  const ids = [...new Set([...d.pairs.flatMap((p) => [p.a.id, p.b.id]), ...d.differences.map((x) => x.person), ...d.added.map((c) => c.id)])]
  const parts = []
  for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100))
  const found = await Promise.all(parts.map(async (part) => {
    const [people, tags] = await Promise.all([
      sb.from("people").select("id, roles, provisors_member, cfo_circle_member").in("id", part),
      sb.from("person_status_tags").select("person_id, tag").in("person_id", part).in("tag", ["hospitality_restaurant", "cfo_era", "legacy"]).is("removed_at", null),
    ])
    if (people.error || tags.error) console.error("contacts-check badges:", (people.error || tags.error).message)
    return (people.data || []).map((p) => [p.id, { ...p, ...Object.fromEntries((tags.data || []).filter((t) => t.person_id === p.id).map((t) => [t.tag, true])) }])
  }))
  return Object.fromEntries(found.flat())
}

export async function POST(request) {
  const { action, a, b, ids } = await request.json().catch(() => ({}))
  const ok = ["merge", "different"].includes(action) ? a && b : ["use", "keep"].includes(action) && Array.isArray(ids) && ids.length
  if (!ok) return Response.json({ error: "Bad request" }, { status: 400 })
  const { data, error } = await serverClient().rpc("contacts_check", { p_action: action, p: ids ? { ids } : { a, b } })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(data)
}
