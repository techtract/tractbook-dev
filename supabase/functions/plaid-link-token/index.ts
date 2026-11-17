import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// Step 1 of connecting a bank: ask Plaid for a short-lived link token.
// The app uses that token to open Plaid's bank-picker window.
// Secrets needed (Supabase > Edge Functions > Secrets):
//   PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV ("sandbox" or "production")
//   PLAID_WEBHOOK_URL (optional, add it when the webhook function exists)

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const PLAID_CLIENT_ID = Deno.env.get("PLAID_CLIENT_ID")!
const PLAID_SECRET = Deno.env.get("PLAID_SECRET")!
const PLAID_ENV = Deno.env.get("PLAID_ENV") || "sandbox"
const PLAID_WEBHOOK_URL = Deno.env.get("PLAID_WEBHOOK_URL")
const PLAID_BASE = PLAID_ENV === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com"

// Only these roles may connect a bank account.
const ALLOWED_ROLES = ["owner", "admin"]

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })

  try {
    const authHeader = req.headers.get("Authorization")
    if (!authHeader) return json({ error: "Missing Authorization header" }, 401)

    const supabaseUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: userData, error: userError } = await supabaseUser.auth.getUser()
    if (userError || !userData?.user) return json({ error: "Invalid or expired session" }, 401)
    const user = userData.user

    const { business_id } = await req.json()
    if (!business_id) return json({ error: "business_id is required" }, 400)

    // The signed-in user must be an active owner/admin of this business.
    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    const { data: member } = await supabaseAdmin
      .from("business_members")
      .select("role")
      .eq("business_id", business_id)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle()
    if (!member || !ALLOWED_ROLES.includes(member.role)) {
      return json({ error: "Only the business owner can connect a bank." }, 403)
    }

    const body: Record<string, unknown> = {
      client_id: PLAID_CLIENT_ID,
      secret: PLAID_SECRET,
      client_name: "Tractbook",
      language: "en",
      country_codes: ["CA", "US"],
      products: ["transactions"],
      // Plaid sees an opaque id, never the person's email or name.
      user: { client_user_id: `${business_id}:${user.id}` },
    }
    if (PLAID_WEBHOOK_URL) body.webhook = PLAID_WEBHOOK_URL

    const plaidResponse = await fetch(`${PLAID_BASE}/link/token/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const plaidData = await plaidResponse.json()

    if (!plaidResponse.ok) {
      console.log("Plaid link/token/create failed:", JSON.stringify(plaidData))
      return json({ error: "Could not start the bank connection. Please try again." }, 502)
    }

    return json({ link_token: plaidData.link_token, expiration: plaidData.expiration })
  } catch (err) {
    console.log("plaid-link-token error:", String(err))
    return json({ error: "Unexpected error" }, 500)
  }
})
