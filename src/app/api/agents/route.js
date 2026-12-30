export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// GET /api/agents -> { agents: [...] }, one entry per position, set up or not
//
// Agents live in the walled-off `organization` schema, which PeerChair's keys cannot open.
// The database function agents_overview is the only way in: it is read-only and returns
// just what the Agents page shows. Do not read the organization tables any other way.
export async function GET() {
  const { data, error } = await serverClient().rpc("agents_overview")
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json(data)
}
