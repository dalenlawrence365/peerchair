// Signed session cookie for PeerChair's single user.
// Works in the Edge runtime (middleware) and in Node route handlers: Web Crypto only.
//
// Signing in is email + password, checked by Supabase Auth (src/app/api/auth/login/route.js).
// Cookie value = "v2." + base64url(JSON {exp, sub}) + "." + base64url(HMAC-SHA256(payload)).
// The HMAC key is derived from SESSION_SECRET if set, otherwise from the Supabase service role key;
// changing whichever is in use signs everyone out.
// FAIL-CLOSED: with neither set, no session can be created or verified.
// The old shared password (APP_PASSWORD) and its cookies were removed on 2026-12-29.

export const SESSION_COOKIE = "pc_session"
export const SESSION_DAYS = 30

// The one Supabase Auth account allowed into PeerChair (Dalen). Other apps share this Supabase
// project's user list, so a correct password alone is NOT enough: the id must match as well.
export const OWNER_USER_ID = "fbe38b3d-ae56-4435-9f66-e5e00b231621"

const enc = new TextEncoder()

function toB64url(bytes) {
  let s = ""
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}
function fromB64url(str) {
  const b = str.replace(/-/g, "+").replace(/_/g, "/")
  return atob(b + "=".repeat((4 - (b.length % 4)) % 4))
}

// Constant-time string compare.
export function safeEqual(a, b) {
  a = String(a); b = String(b)
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

// Never fall back to the anon key here: it is public.
async function sign(data) {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) return null
  const key = await crypto.subtle.importKey(
    "raw", enc.encode("peerchair-session-v2:" + secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  )
  return toB64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))))
}

export function sessionCookie(token) {
  return SESSION_COOKIE + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + (SESSION_DAYS * 86400)
}

export async function createUserSession(userId) {
  if (userId !== OWNER_USER_ID) return null
  const payload = toB64url(enc.encode(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 86400000, sub: userId })))
  const sig = await sign(payload)
  return sig ? "v2." + payload + "." + sig : null
}

export async function verifySession(token) {
  if (!token || typeof token !== "string") return false
  const parts = token.split(".")
  if (parts.length !== 3 || parts[0] !== "v2") return false
  const expected = await sign(parts[1])
  if (!expected || !safeEqual(parts[2], expected)) return false
  try {
    const { exp, sub } = JSON.parse(fromB64url(parts[1]))
    return sub === OWNER_USER_ID && typeof exp === "number" && exp > Date.now()
  } catch (e) { return false }
}
