export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// GET /api/spend?month=2026-12 -> what the app's paid calls cost that month, and the last 30 days.
//
// The records live in the walled-off `organization` schema. service_spend_report is the only way in,
// and it is read-only. Calls are recorded by src/lib/paidCalls.js.
export async function GET(req) {
  const month = new URL(req.url).searchParams.get("month")
  const args = /^\d{4}-(0[1-9]|1[0-2])$/.test(month || "") ? { p_month: month + "-01" } : {}
  const { data, error } = await serverClient().rpc("service_spend_report", args)
  if (error) return Response.json({ error: "The spending report didn’t load: " + error.message }, { status: 500 })
  return Response.json(data)
}
