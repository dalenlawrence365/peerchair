export const dynamic = "force-dynamic"

import { serverClient } from "@/lib/supabaseServer"

// POST /api/agents/links { action: "add" | "remove", id, url } -> { liked: [...] }
//
// Saves links to products Dalen likes on one of an agent's tasks. It starts no search and
// uses no AI. The database function task_links is the only way in.
export async function POST(req) {
  const b = await req.json().catch(() => ({}))
  if (!["add", "remove"].includes(b.action) || !/^[0-9a-f-]{36}$/i.test(b.id || "")) {
    return Response.json({ error: "That didn't work. Refresh the page and try again." }, { status: 400 })
  }
  const url = b.action === "add" ? linkIn(b.url) : String(b.url || "")
  const { data, error } = await serverClient().rpc("task_links", { p_action: b.action, p: { id: b.id, url } })
  if (error) {
    console.error("task_links", error.message)
    return Response.json({ error: "That didn't save. Try again." }, { status: 500 })
  }
  return Response.json(data, { status: data.error ? 400 : 200 })
}

// Shop apps often share a sentence with the link inside it, and people leave off https://.
function linkIn(text) {
  const t = String(text || "").trim()
  const found = t.match(/https?:\/\/\S+/i)
  return found ? found[0] : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t) ? "https://" + t : t
}
