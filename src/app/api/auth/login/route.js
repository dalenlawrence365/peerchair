export const dynamic = "force-dynamic"
import { OWNER_USER_ID, createSession, createUserSession, safeEqual, sessionCookie } from "@/lib/session"

// POST /api/auth/login -> sets the signed, HttpOnly session cookie.
//   { email, password }  the login: checked by Supabase Auth, and only OWNER_USER_ID gets in.
//   { password }         the old shared password (APP_PASSWORD). Temporary: remove once Dalen has
//                        confirmed the email login works, together with the link on the login page.

const pause = () => new Promise(function (r) { setTimeout(r, 800) })   // slow down guessing

function signedIn(token) {
  if (!token) return Response.json({ error: "login_not_configured" }, { status: 503 })
  const res = Response.json({ ok: true })
  res.headers.append("Set-Cookie", sessionCookie(token))
  return res
}

async function emailLogin(email, password) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !apikey) return Response.json({ error: "login_not_configured" }, { status: 503 })

  let r, data
  try {
    r = await fetch(url + "/auth/v1/token?grant_type=password", {
      method: "POST", cache: "no-store",
      headers: { apikey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(10000),
    })
    data = await r.json().catch(function () { return {} })
  } catch (e) {
    console.error("[login] could not reach Supabase Auth:", e.message)
    return Response.json({ error: "unavailable" }, { status: 502 })
  }

  if (r.status === 429) return Response.json({ error: "too_many_attempts" }, { status: 429 })
  if (!r.ok && data.error_code !== "invalid_credentials") {
    console.error("[login] Supabase Auth answered", r.status, data.error_code || "")
    return Response.json({ error: "unavailable" }, { status: 502 })
  }

  // PeerChair keeps its own cookie, so close the Supabase session just opened. scope=local closes
  // only this one: the same account is used by another app, which must stay signed in.
  if (data.access_token) {
    await fetch(url + "/auth/v1/logout?scope=local", {
      method: "POST", cache: "no-store",
      headers: { apikey, Authorization: "Bearer " + data.access_token },
      signal: AbortSignal.timeout(5000),
    }).catch(function () {})
  }

  if (!r.ok || !data.user || data.user.id !== OWNER_USER_ID) {
    await pause()
    return Response.json({ error: "incorrect" }, { status: 401 })
  }
  console.log("[login] signed in with email")
  return signedIn(await createUserSession(data.user.id))
}

export async function POST(request) {
  let body
  try { body = await request.json() } catch (e) { body = null }
  if (!body || typeof body !== "object") return Response.json({ error: "bad_request" }, { status: 400 })

  const password = String(body.password || "")
  if (body.email !== undefined) {
    const email = String(body.email || "").trim()
    if (!email || !password) return Response.json({ error: "incorrect" }, { status: 401 })
    return emailLogin(email, password)
  }

  const expected = process.env.APP_PASSWORD
  if (!expected) return Response.json({ error: "login_not_configured" }, { status: 503 })
  if (!safeEqual(password, expected)) {
    await pause()
    return Response.json({ error: "incorrect" }, { status: 401 })
  }
  return signedIn(await createSession())
}
