import { createClient } from "@supabase/supabase-js"

// THE bug this file kept losing to:
// supabase-js reads are GET requests, and Next.js caches GET fetches in its Data
// Cache even on a force-dynamic route. lib/supabaseServer.js already documents
// this and defeats it with a no-store fetch — but this file called createClient()
// raw, so the token row was a frozen snapshot from 2026-07-09. Every caller then
// refreshed a corpse, and the "fix" of trusting the JWT exp claim only made the
// app read the stale row's expiry more accurately.
// Reads AND the Azure refresh POST must both bypass the cache. No exceptions.
const noStoreFetch = (url, opts = {}) => fetch(url, { ...opts, cache: "no-store" })

function tokenClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: noStoreFetch },
    }
  )
}

// A Graph access token states its own expiry in its `exp` claim. Trust THAT, not
// the expires_at column — the column has been observed claiming "valid for 45 more
// minutes" while holding a token that actually died six days earlier, which made
// getAccessToken hand out a corpse and every non-retrying caller 401.
// The token is self-describing; the column is hearsay.
function tokenExpiryMs(jwt) {
  try {
    const part = String(jwt || "").split(".")[1]
    if (!part) return 0
    const pad = part.replace(/-/g, "+").replace(/_/g, "/")
    const json = JSON.parse(Buffer.from(pad, "base64").toString("utf8"))
    return json.exp ? json.exp * 1000 : 0
  } catch (e) { return 0 }
}

const FULL_SCOPES = [
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/Mail.ReadWrite",
  "https://graph.microsoft.com/Contacts.ReadWrite",
  "https://graph.microsoft.com/Calendars.ReadWrite",   // to put ACG 101 events on the calendar (src/lib/acg101.js)
]
// ReadWrite is for moving an email out of the inbox from Email Desk. No Mail.Send:
// PeerChair never sends from CFO Circle.
const NO_SEND_SCOPES = [
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Mail.ReadWrite",
  "https://graph.microsoft.com/Calendars.Read",
]

// Stalliant is a company Dalen works through, not Dalen's own, so PeerChair asks it for
// reading only: nothing can be sent, moved, deleted or changed there.
const READ_ONLY_SCOPES = [
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Calendars.Read",
]

// The Microsoft accounts PeerChair knows about. Each has its own row in
// microsoft_tokens, keyed by id.
//
// The first is the primary: every send, draft and contact write uses it, because
// it is the default for getAccessToken() and graphFetch(). The others never send.
// Email Desk may move their mail to Archive or Deleted Items (src/lib/emailMover.js).
//
// CFO Circle is a different Microsoft organization from CFO SoCal, so its sign-in
// goes through its own tenant. It uses the same app registration unless
// AZURE_CFO_CIRCLE_CLIENT_ID / _SECRET are set.
export const PRIMARY_ACCOUNT = "dalen"
export const MICROSOFT_ACCOUNTS = [
  {
    id: PRIMARY_ACCOUNT,
    label: "CFO SoCal",
    email: "dalen@cfo-socal.com",
    scopes: FULL_SCOPES,
    credentials: () => ({
      tenantId: process.env.AZURE_TENANT_ID,
      clientId: process.env.AZURE_CLIENT_ID,
      clientSecret: process.env.AZURE_CLIENT_SECRET,
    }),
  },
  {
    id: "cfo-circle",
    label: "CFO Circle",
    email: "dalen.lawrence@cfo-circle.com",
    scopes: NO_SEND_SCOPES,
    credentials: () => ({
      tenantId: process.env.AZURE_CFO_CIRCLE_TENANT_ID || "f9831f73-8025-4968-ba66-def14660b82f",
      clientId: process.env.AZURE_CFO_CIRCLE_CLIENT_ID || process.env.AZURE_CLIENT_ID,
      clientSecret: process.env.AZURE_CFO_CIRCLE_CLIENT_SECRET || process.env.AZURE_CLIENT_SECRET,
    }),
  },
  {
    // Nothing is read until Stalliant has approved PeerChair and Dalen has signed in.
    id: "stalliant",
    label: "Stalliant",
    email: "dalen.lawrence@stalliant.com",
    optional: true,   // not being connected is normal, see allAccountsConnected()
    scopes: READ_ONLY_SCOPES,
    credentials: () => ({
      tenantId: "b194d3d3-5c9d-4931-9104-955fbc834af1",
      clientId: process.env.AZURE_CLIENT_ID,
      clientSecret: process.env.AZURE_CLIENT_SECRET,
    }),
  },
]

// Dalen's own addresses, so mail between the accounts is never logged as a
// conversation with someone else.
export const OWN_EMAILS = new Set(MICROSOFT_ACCOUNTS.map((a) => a.email))

export function microsoftAccount(id) {
  return MICROSOFT_ACCOUNTS.find((a) => a.id === (id || PRIMARY_ACCOUNT)) || null
}

// What a saved sign-in was actually granted. A refresh may only ask for that: asking
// for a permission added to the list above since then fails until Dalen reconnects.
function grantedScopes(account, row) {
  const granted = String(row.scope || "").split(/\s+/).filter((s) => s.startsWith("https://graph.microsoft.com/"))
  return granted.length ? granted : account.scopes
}

// Accounts to read from: the primary always (so a missing sign-in still raises
// its usual error), plus any other account that has been connected.
export async function readAccounts() {
  const { data, error } = await tokenClient().from("microsoft_tokens").select("id")
  if (error) throw new Error("Microsoft account lookup failed: " + error.message)
  const connected = new Set((data || []).map((r) => r.id))
  return MICROSOFT_ACCOUNTS.filter((a) => a.id === PRIMARY_ACCOUNT || connected.has(a.id))
}

// False when an account that should be connected isn't, so an absent meeting may only be unread.
export async function allAccountsConnected() {
  const connected = new Set((await readAccounts()).map((a) => a.id))
  return MICROSOFT_ACCOUNTS.every((a) => a.optional || connected.has(a.id))
}

export async function getAccessToken(opts = {}) {
  const account = microsoftAccount(opts.account)
  if (!account) throw new Error("Unknown Microsoft account: " + opts.account)
  const supabase = tokenClient()
  // sync-sent/sync-email/sync-calendar used to all fire on the same */30
  // schedule (now staggered in vercel.json), which routinely stacked 3-5
  // concurrent reads of this same row and occasionally drew a Supabase
  // gateway timeout. Staggering removes most of that, but a lone request can
  // still hit a transient blip on its own -- retry the read itself before
  // treating it as a real failure.
  let row, readErr
  for (let attempt = 1; attempt <= 3; attempt++) {
    ;({ data: row, error: readErr } = await supabase.from("microsoft_tokens").select("*").eq("id", account.id).single())
    if (!readErr || readErr.code === "PGRST116") break
    if (attempt < 3) await new Promise((r) => setTimeout(r, 300 * attempt))
  }
  // PGRST116 = "no rows" -- that's the real "you need to re-authorize" case.
  // Any other error (network blip, timeout, Supabase hiccup) is NOT that, and
  // reporting it as "No Microsoft token" sent Dalen chasing a re-auth that
  // wasn't needed twice in one day (sync-calendar, sync-sent -- 2026-09-09).
  // Surface what actually broke instead of flattening every failure into the
  // same misleading message.
  if (readErr && readErr.code !== "PGRST116") {
    throw new Error("Microsoft token lookup failed (not a missing-token issue): " + readErr.message)
  }
  if (!row) throw new Error("No Microsoft token. Visit /api/auth/microsoft to authorize.")
  // Prefer the token's own exp claim; fall back to the column only if it won't parse.
  const realExpiry = tokenExpiryMs(row.access_token) || new Date(row.expires_at).getTime()
  if (!opts.force && realExpiry > Date.now() + 5 * 60000) return row.access_token

  const { tenantId, clientId, clientSecret } = account.credentials()
  const res = await fetch(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    { method:"POST", cache:"no-store", headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body: new URLSearchParams({
        client_id:clientId, client_secret:clientSecret,
        refresh_token:row.refresh_token, grant_type:"refresh_token",
        scope:[...grantedScopes(account, row), "offline_access"].join(" ")
      })
    }
  )
  if (!res.ok) throw new Error("Token refresh failed: " + await res.text())
  const tokens = await res.json()
  // Guard the poisoning case directly: writing expires_at without a fresh
  // access_token is what left a dead token looking alive for six days.
  if (!tokens.access_token) {
    throw new Error("Refresh returned no access_token (keys: " + Object.keys(tokens).join(",") + ")")
  }
  const exp = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString()
  await supabase.from("microsoft_tokens").upsert({id:account.id,access_token:tokens.access_token,refresh_token:tokens.refresh_token||row.refresh_token,expires_at:exp,updated_at:new Date().toISOString()},{onConflict:"id"})
  return tokens.access_token
}


// Every Graph call must survive a stale cached token. getAccessToken() trusts the
// stored expires_at, which can say "valid" while Graph considers the token expired
// (401 InvalidAuthenticationToken). That silently killed the sync crons. One forced
// refresh + retry fixes it, and self-heals the stored token for the next caller.
export async function graphFetch(url, init = {}, account = PRIMARY_ACCOUNT) {
  let token = await getAccessToken({ account })
  const call = (t) => fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: "Bearer " + t },
  })
  let res = await call(token)
  if (res.status === 401) {
    token = await getAccessToken({ account, force: true })
    res = await call(token)
  }
  // Microsoft Graph throws occasional transient gateway errors (502/503/504) and 429s.
  // Retry briefly so a one-off blip doesn't fail a cron run or raise a false alarm.
  for (let i = 0; i < 2 && [429, 502, 503, 504].includes(res.status); i++) {
    const ra = Number(res.headers.get("retry-after"))
    await new Promise(r => setTimeout(r, Math.min((Number.isFinite(ra) && ra > 0 ? ra : 1.5 * (i + 1)), 5) * 1000))
    res = await call(token)
  }
  return res
}

// Read a Graph list from every connected account, following its pages.
// Returns the items (each tagged with _account), in account order, plus one error
// string per account that failed. One broken account never hides the other's mail.
export async function graphListAll(url, init = {}, { maxPages = 10 } = {}) {
  const accounts = await readAccounts()
  const results = await Promise.all(accounts.map(async (a) => {
    const items = []
    try {
      let next = url
      for (let page = 0; next && page < maxPages; page++) {
        const res = await graphFetch(next, init, a.id)
        if (!res.ok) {
          const t = await res.text().catch(() => "")
          return { items, error: `${a.label}: HTTP ${res.status} ${t.slice(0, 200)}`.trim() }
        }
        const data = await res.json()
        for (const it of data.value || []) items.push({ ...it, _account: a.id })
        next = data["@odata.nextLink"] || null
      }
      return { items, error: next ? `${a.label}: more than ${maxPages} pages; the oldest were not read` : null }
    } catch (e) {
      return { items, error: `${a.label}: ${e.message}` }
    }
  }))
  const errors = results.map((r) => r.error).filter(Boolean)
  return {
    items: results.flatMap((r) => r.items),
    errors,
    allFailed: results.every((r) => r.error && !r.items.length),
  }
}

// The same email or meeting can sit in both accounts. Keep the first copy, which
// is the primary account's when it has one.
export function dedupeBy(items, keyOf) {
  const seen = new Set()
  return items.filter((it) => {
    const k = keyOf(it)
    if (!k) return true
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
