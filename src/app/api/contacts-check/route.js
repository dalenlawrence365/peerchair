export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// Contacts that may be the same person, and people added from their emails.
// Everything lives in the `intake` schema; the database function contacts_check is the only way in.
// GET -> { pairs, differences, added }. POST { action: "merge" | "different", a, b } settles one pair;
// { action: "use" | "keep", ids } settles details that differ from the person's own email.
export async function GET() {
  const { data, error } = await serverClient().rpc("contacts_check", { p_action: "list", p: {} })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(data)
}

export async function POST(request) {
  const { action, a, b, ids } = await request.json().catch(() => ({}))
  const ok = ["merge", "different"].includes(action) ? a && b : ["use", "keep"].includes(action) && Array.isArray(ids) && ids.length
  if (!ok) return Response.json({ error: "Bad request" }, { status: 400 })
  const { data, error } = await serverClient().rpc("contacts_check", { p_action: action, p: ids ? { ids } : { a, b } })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(data)
}
