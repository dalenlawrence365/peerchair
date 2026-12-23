import { cronSecret } from "@/lib/cronAuth"
export const dynamic = "force-dynamic"

import { logCronRun } from "@/lib/cron-audit"
import { getAccessToken, readAccounts } from "@/lib/microsoft-auth"

export async function GET(request) {
  const auth = request.headers.get("authorization")
  if (auth !== "Bearer " + cronSecret()) {
    return Response.json({ error: "unauthorized" }, { status: 401 })
  }

  try {
    const done = []
    const errors = []
    for (const account of await readAccounts()) {
      try {
        await getAccessToken({ account: account.id, force: true })
        done.push(account.label)
      } catch (e) {
        errors.push(`${account.label}: ${e.message}`.slice(0, 300))
      }
    }
    await logCronRun(
      "microsoft-refresh",
      done.length ? `Token refreshed: ${done.join(", ")}` : "Refresh failed",
      errors
    )
    return Response.json({ success: !errors.length, refreshed: done, errors }, { status: errors.length ? 500 : 200 })
  } catch(e) {
    await logCronRun("microsoft-refresh", "Exception", [e.message])
    return Response.json({ error: e.message }, { status: 500 })
  }
}
