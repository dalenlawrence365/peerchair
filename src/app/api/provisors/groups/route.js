export const dynamic = "force-dynamic"
import { serverClient } from "@/lib/supabaseServer"

// GET /api/provisors/groups — active ProVisors groups, for the Meetings-page
// upload dropdown. Returns names (the group override is resolved by name in
// ingestProvisors), so the uploader picks the exact group the roster is for.
export async function GET() {
  const sb = serverClient()
  const { data, error } = await sb.from("provisors_groups")
    .select("id, name, active")
    .order("name", { ascending: true })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  const groups = (data || []).filter(g => g.active !== false).map(g => ({ id: g.id, name: g.name }))
  return Response.json({ groups })
}
