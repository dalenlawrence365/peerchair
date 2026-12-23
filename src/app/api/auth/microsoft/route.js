import { microsoftAccount } from "@/lib/microsoft-auth"
export const dynamic = "force-dynamic"

// GET /api/auth/microsoft?account=cfo-circle
// Sends Dalen to Microsoft to sign in. With no account it reconnects the primary.

export async function GET(request) {
  const account = microsoftAccount(new URL(request.url).searchParams.get("account"))
  if (!account) return Response.json({ error: "Unknown Microsoft account" }, { status: 400 })

  const { tenantId, clientId } = account.credentials()
  const redirect = process.env.AZURE_REDIRECT_URI || "https://www.peerchair.com/api/auth/microsoft/callback"
  const nonce = crypto.randomUUID()

  const url = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize?` + new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirect,
    scope: [...account.scopes, "offline_access", "openid", "profile"].join(" "),
    response_mode: "query",
    prompt: "consent",
    login_hint: account.email,
    state: `${account.id}.${nonce}`,
  })

  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      "Set-Cookie": `ms_oauth_nonce=${nonce}; Path=/api/auth/microsoft; HttpOnly; Secure; SameSite=Lax; Max-Age=900`,
    },
  })
}
