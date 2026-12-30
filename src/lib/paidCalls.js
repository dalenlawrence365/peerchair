import { waitUntil } from "@vercel/functions"
import { serverClient } from "@/lib/supabaseServer"

// Every call to a service that costs money goes through paidFetch, so its cost lands on /spend.
//
//   const res = await paidFetch("draft_email", "https://api.anthropic.com/v1/messages", { ... })
//
// It is fetch() with a label. The answer comes back untouched and at once; the record is saved
// afterwards, and a failed save never affects the call. The label is a key in
// organization.paid_call_types, which says what the call is for and which position it belongs to.
// A new label is added there by itself, under "Not placed yet", until it is given a position.
// Calls that log their own cost (the Purchasing Manager and /api/talk) must not also use this.
export async function paidFetch(type, url, opts) {
  const service = SERVICES[new URL(url).hostname] || { name: new URL(url).hostname, read: () => ({}) }
  let res
  try {
    res = await fetch(url, opts)
  } catch (e) {
    // It may still have been charged, so the cost is left unknown rather than zero.
    save({ type, service: service.name, model: sentModel(opts), status: "failed", no_charge: service.free })
    throw e
  }
  try {
    if (!res.ok) save({ type, service: service.name, model: sentModel(opts), status: "failed", cost: 0, no_charge: service.free })
    else {
      const read = res.clone().json().catch(() => ({}))
      save(read.then((d) => ({ type, service: service.name, model: d.model || sentModel(opts), no_charge: service.free, ...service.read(d, opts) })))
    }
  } catch (e) { console.error("paid call not recorded:", type, e.message) }
  return res
}

function save(call) {
  const work = Promise.resolve(call)
    .then((p) => serverClient().rpc("record_paid_call", { p: { ...p, source: "app" } }))
    .then(({ error }) => { if (error) throw error })
    .catch((e) => console.error("paid call not recorded:", e.message))
  waitUntil(work)
}

function sentModel(opts) {
  const b = opts && opts.body
  try { return (typeof b === "string" ? JSON.parse(b).model : b.get("model")) || null } catch (e) { return null }
}

const SERVICES = {
  "api.anthropic.com": {
    name: "Anthropic",
    read(d) {
      const u = d.usage || {}
      const hour = (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0
      return {
        input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens,
        cache_write: (u.cache_creation_input_tokens || 0) - hour, cache_write_1h: hour,
        searches: u.server_tool_use && u.server_tool_use.web_search_requests,
      }
    },
  },
  // Perplexity states the cost of each call. Its input count includes the cached tokens.
  "api.perplexity.ai": {
    name: "Perplexity",
    read(d) {
      const u = d.usage || {}, c = u.input_tokens_details || {}
      const write = c.cache_creation_input_tokens || 0, read = c.cache_read_input_tokens || 0
      return { input: Math.max((u.input_tokens || 0) - write - read, 0), cache_write: write, cache_read: read, output: u.output_tokens, cost: u.cost && u.cost.total_cost }
    },
  },
  // Billed by the length of the recording, which comes back only with response_format=verbose_json.
  "api.openai.com": {
    name: "OpenAI",
    read: (d) => ({ units: (d.usage && d.usage.seconds) || d.duration, unit: "seconds" }),
  },
  // Billed by plan, not per email, so emails are counted without a cost.
  "api.resend.com": {
    name: "Resend", free: true,
    read(d, opts) {
      let n = 1
      try { const b = JSON.parse(opts.body); if (Array.isArray(b)) n = b.length } catch (e) {}
      return { units: n, unit: "emails" }
    },
  },
}
