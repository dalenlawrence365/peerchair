export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// Contacts that may be the same person, and people added from their emails.
// Everything lives in the `intake` schema; the database function contacts_check is the only way in.
// GET -> { pairs, added }. POST { action: "merge" | "different", a, b } settles one pair.
export async function GET() {
  const { data, error } = await serverClient().rpc("contacts_check", { p_action: "list", p: {} })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(data)
}

export async function POST(request) {
  const { action, a, b } = await request.json().catch(() => ({}))
  if (!["merge", "different"].includes(action) || !a || !b) return Response.json({ error: "Bad request" }, { status: 400 })
  const { data, error } = await serverClient().rpc("contacts_check", { p_action: action, p: { a, b } })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(data)
}
