export const dynamic = "force-dynamic"
import { serverClient } from "@/lib/supabaseServer"

// GET /api/clients — everyone in the Client category (people.roles contains "client").
// Client = someone Dalen works for directly, or is trying to, through Stalliant or
// Lawrence Strategic Partners. It has no stages and sits alongside any other category.
export async function GET() {
  const { data, error } = await serverClient().from("people")
    .select("id, full_name, title, company, roles, provisors_member, cfo_circle_member, linkedin_connected, linkedin_url, last_meaningful_touch")
    .contains("roles", ["client"])
    .order("full_name", { ascending: true })
    .limit(1000)
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ people: data || [] })
}
