import crypto from "crypto"

// Calendly webhook security: the signing key, the signature check, and keeping one
// signed subscription in place.
//
// The signing key is derived from the Supabase service role key, so there is nothing to
// copy into Vercel and nothing secret in this public repository. If that key is ever
// changed, the callback address below changes with it, so the next hourly run of
// /api/setup-calendly-webhook replaces the subscription by itself.

const CALLBACK_BASE = "https://www.peerchair.com/api/calendly-webhook"
const EVENTS = ["invitee.created", "invitee.canceled"]
const API = "https://api.calendly.com"

// Calendly retries a failed delivery for up to 24 hours and does not say whether a retry
// is re-signed, so the age limit has to cover that. A replayed message changes nothing:
// the route ignores a booking or cancellation it has already logged.
const MAX_AGE_SEC = 25 * 60 * 60

function signingKey() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) return null
  return crypto.createHmac("sha256", secret).update("peerchair-calendly-webhook-v1").digest("hex")
}

// The ?k= part is a fingerprint of the key, not the key. Calendly never reveals which key a
// subscription uses, so this is how we recognize one that signs with the current key.
function callbackUrl(key) {
  return CALLBACK_BASE + "?k=" + crypto.createHash("sha256").update("fingerprint:" + key).digest("hex").slice(0, 12)
}

// Header: "t=<unix seconds>,v1=<hex>", HMAC-SHA256 over "<t>.<raw body>".
// FAIL-CLOSED: no key, no header or a malformed header is never valid.
export function verifyCalendly(rawBody, header) {
  const key = signingKey()
  if (!key || !header) return false
  let t = null
  const sigs = []
  for (const part of String(header).split(",")) {
    const i = part.indexOf("=")
    const name = part.slice(0, i).trim(), value = part.slice(i + 1).trim()
    if (name === "t") t = value
    if (name === "v1") sigs.push(value)
  }
  if (!/^\d+$/.test(t || "") || Math.abs(Date.now() / 1000 - Number(t)) > MAX_AGE_SEC) return false
  const expected = Buffer.from(crypto.createHmac("sha256", key).update(t + "." + rawBody).digest("hex"))
  return sigs.some(function (s) {
    const got = Buffer.from(s)
    return got.length === expected.length && crypto.timingSafeEqual(got, expected)
  })
}

async function api(token, path, opts = {}) {
  const res = await fetch(path.startsWith("http") ? path : API + path, {
    ...opts, cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Calendly ${opts.method || "GET"} failed (${res.status}): ${data.message || data.title || "no details"}`)
  return data
}

// Make sure exactly one active, signed subscription points at PeerChair. The new one is
// created before any old one is removed, so no booking falls in between.
export async function ensureCalendlySubscription() {
  const token = process.env.CALENDLY_TOKEN
  if (!token) throw new Error("CALENDLY_TOKEN is not set in Vercel")
  const key = signingKey()
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set in Vercel")
  const url = callbackUrl(key)

  const { resource: user } = await api(token, "/users/me")
  const org = encodeURIComponent(user.current_organization)
  const mine = await api(token, `/webhook_subscriptions?scope=user&organization=${org}&user=${encodeURIComponent(user.uri)}&count=100`)
  // Organization-wide subscriptions are only visible to an account admin.
  const orgWide = await api(token, `/webhook_subscriptions?scope=organization&organization=${org}&count=100`).catch(() => ({ collection: [] }))
  const ours = [...(mine.collection || []), ...(orgWide.collection || [])]
    .filter((s) => (s.callback_url || "").split("?")[0] === CALLBACK_BASE)

  let current = ours.find((s) => s.callback_url === url && s.state === "active")
  let created = false
  const removed = []
  const remove = async (s) => { await api(token, s.uri, { method: "DELETE" }); removed.push(s.uri) }

  if (!current) {
    // A disabled subscription at the same address would block a new one.
    for (const s of ours.filter((s) => s.callback_url === url)) await remove(s)
    const res = await api(token, "/webhook_subscriptions", {
      method: "POST",
      body: JSON.stringify({ url, events: EVENTS, organization: user.current_organization, user: user.uri, scope: "user", signing_key: key }),
    })
    current = res.resource
    created = true
  }
  for (const s of ours.filter((s) => s.callback_url !== url)) await remove(s)

  return { state: current.state, created, removed: removed.length, failing_since: current.retry_started_at || null }
}
