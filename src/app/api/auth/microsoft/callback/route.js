export const dynamic = "force-dynamic"

// GET /api/auth/microsoft/callback
// Exchanges the OAuth code for tokens, saves them for the account the sign-in was
// started for, and says plainly whether it worked.

import { adminClient } from "@/lib/supabaseServer"
import { microsoftAccount } from "@/lib/microsoft-auth"

const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function page(ok, title, detail) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>
<div style="font-family:sans-serif;max-width:560px;margin:80px auto;padding:0 20px">
<h1 style="font-size:24px;color:${ok ? "#1e7e34" : "#c0392b"}">${esc(title)}</h1>
<p style="font-size:16px;line-height:1.5;overflow-wrap:anywhere">${esc(detail)}</p>
<p><a href="/">Back to PeerChair</a></p></div>`,
    {
      status: ok ? 200 : 400,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": "ms_oauth_nonce=; Path=/api/auth/microsoft; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
      },
    }
  )
}

function signedInAs(jwt) {
  try {
    const c = JSON.parse(Buffer.from(String(jwt).split(".")[1], "base64url").toString("utf8"))
    return String(c.preferred_username || c.upn || c.unique_name || "").toLowerCase()
  } catch (e) { return "" }
}

export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const [accountId, nonce] = (searchParams.get("state") || "").split(".")
  const cookie = (request.headers.get("cookie") || "").match(/(?:^|;\s*)ms_oauth_nonce=([^;]+)/)
  const account = accountId ? microsoftAccount(accountId) : null
  if (!account || !nonce || !cookie || cookie[1] !== nonce) {
    return page(false, "Microsoft was not connected", "This sign-in link expired or was opened in a different browser. Please start again from PeerChair.")
  }

  const failed = `${account.label} was not connected`
  if (searchParams.get("error")) {
    return page(false, failed, searchParams.get("error_description") || searchParams.get("error"))
  }
  const code = searchParams.get("code")
  if (!code) return page(false, failed, "Microsoft did not send back a sign-in code.")

  const { tenantId, clientId, clientSecret } = account.credentials()
  const tokenRes = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: process.env.AZURE_REDIRECT_URI || "https://www.peerchair.com/api/auth/microsoft/callback",
      grant_type: "authorization_code",
      scope: [...account.scopes, "offline_access", "openid", "profile"].join(" "),
    }),
  })
  const tokens = await tokenRes.json().catch(() => ({}))
  if (!tokenRes.ok || !tokens.access_token || !tokens.refresh_token) {
    console.error("Token exchange failed:", tokens.error, tokens.error_description)
    return page(false, failed, tokens.error_description || "Microsoft did not return a complete sign-in.")
  }

  // Signing in with a different organization's account would file the wrong
  // person's mail, so nothing is saved.
  const who = signedInAs(tokens.id_token) || signedInAs(tokens.access_token)
  if (who && who.split("@")[1] !== account.email.split("@")[1]) {
    return page(false, failed, `You signed in as ${who}, but this connection is for ${account.email}. Nothing was changed.`)
  }

  const { error: saveErr } = await adminClient().from("microsoft_tokens").upsert({
    id:            account.id,
    access_token:  tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at:    new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(),
    scope:         tokens.scope,
    updated_at:    new Date().toISOString(),
  }, { onConflict: "id" })
  if (saveErr) return page(false, failed, "Microsoft accepted the sign-in, but PeerChair could not save it: " + saveErr.message)

  return page(true, `${account.label} is connected`, `PeerChair is now reading ${who || account.email}.`)
}
