import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// Step 2 of connecting a bank: after the person finishes Plaid's window, the app sends us a
// one-time public_token. We swap it for a long-lived access token, store it where only the
// backend can read it, and save the bank's accounts.
// Secrets needed: PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const PLAID_CLIENT_ID = Deno.env.get("PLAID_CLIENT_ID")!
const PLAID_SECRET = Deno.env.get("PLAID_SECRET")!
const PLAID_ENV = Deno.env.get("PLAID_ENV") || "sandbox"
const PLAID_BASE = PLAID_ENV === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com"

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

async function plaid(path: string, payload: Record<string, unknown>) {
  const res = await fetch(`${PLAID_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: PLAID_CLIENT_ID, secret: PLAID_SECRET, ...payload }),
  })
  const data = await res.json()
  return { ok: res.ok, data }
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

    const { business_id, public_token, institution } = await req.json()
    if (!business_id || !public_token) {
      return json({ error: "business_id and public_token are required" }, 400)
    }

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

    // 1. Swap the one-time token for the long-lived access token.
    const exchange = await plaid("/item/public_token/exchange", { public_token })
    if (!exchange.ok) {
      console.log("Plaid exchange failed:", JSON.stringify(exchange.data))
      return json({ error: "Could not finish connecting the bank. Please try again." }, 502)
    }
    const accessToken = exchange.data.access_token as string
    const itemId = exchange.data.item_id as string

    // 2. Fetch the accounts at this bank.
    const accountsRes = await plaid("/accounts/get", { access_token: accessToken })
    if (!accountsRes.ok) {
      console.log("Plaid accounts/get failed:", JSON.stringify(accountsRes.data))
      return json({ error: "Connected, but could not read the accounts. Please try again." }, 502)
    }
    const accounts = (accountsRes.data.accounts || []) as any[]

    // 3. Save the connection. Re-linking the same bank updates the same row.
    const { data: connection, error: connError } = await supabaseAdmin
      .from("bank_connections")
      .upsert(
        {
          business_id,
          created_by: user.id,
          plaid_item_id: itemId,
          institution_id: institution?.institution_id ?? null,
          institution_name: institution?.name ?? null,
          status: "active",
          last_error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "plaid_item_id" }
      )
      .select("id")
      .single()
    if (connError || !connection) {
      console.log("Could not save bank_connections:", connError?.message)
      return json({ error: "Could not save the bank connection." }, 500)
    }

    // 4. Store the token where only the backend can read it. A fresh token means the
    //    transaction sync starts from the beginning again (cursor cleared).
    const { error: secretError } = await supabaseAdmin
      .from("bank_connection_secrets")
      .upsert(
        {
          connection_id: connection.id,
          access_token: accessToken,
          sync_cursor: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "connection_id" }
      )
    if (secretError) {
      console.log("Could not save bank_connection_secrets:", secretError.message)
      return json({ error: "Could not save the bank connection." }, 500)
    }

    // 5. Save the accounts.
    if (accounts.length > 0) {
      const rows = accounts.map((a) => ({
        business_id,
        connection_id: connection.id,
        plaid_account_id: a.account_id,
        name: a.name ?? a.official_name ?? null,
        mask: a.mask ?? null,
        type: a.type ?? null,
        subtype: a.subtype ?? null,
        currency: a.balances?.iso_currency_code || "CAD",
        current_balance: a.balances?.current ?? null,
        available_balance: a.balances?.available ?? null,
        updated_at: new Date().toISOString(),
      }))
      const { error: accError } = await supabaseAdmin
        .from("bank_accounts")
        .upsert(rows, { onConflict: "plaid_account_id" })
      if (accError) {
        console.log("Could not save bank_accounts:", accError.message)
        return json({ error: "Connected, but could not save the accounts." }, 500)
      }
    }

    return json({
      connected: true,
      connection_id: connection.id,
      institution_name: institution?.name ?? null,
      accounts: accounts.length,
    })
  } catch (err) {
    console.log("plaid-exchange error:", String(err))
    return json({ error: "Unexpected error" }, 500)
  }
})
