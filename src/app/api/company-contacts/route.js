export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// Addresses that email Dalen and aren't a person's, filed under their company (schema company_mail).
// GET -> { addresses }. GET ?company=<id> -> { addresses, emails: { total, list } } for that company.
export async function GET(request) {
  const id = new URL(request.url).searchParams.get("company")
  if (id && !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Bad request" }, { status: 400 })
  const { data, error } = await serverClient().rpc("company_contacts", id ? { p_action: "company", p: { id } } : { p_action: "list", p: {} })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(id ? data : { addresses: data })
}
