import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// Pulls new, changed and removed bank transactions from Plaid into bank_transactions.
// Called from the app ("Sync now") after a bank is connected, and safe to call repeatedly:
// it resumes from the saved cursor, so each call only brings what is new.
// Secrets needed: PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const PLAID_CLIENT_ID = Deno.env.get("PLAID_CLIENT_ID")!
const PLAID_SECRET = Deno.env.get("PLAID_SECRET")!
const PLAID_ENV = Deno.env.get("PLAID_ENV") || "sandbox"
const PLAID_BASE = PLAID_ENV === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com"

const ALLOWED_ROLES = ["owner", "admin"]
const MAX_PAGES = 20 // safety stop: 20 pages x 500 = 10,000 transactions per call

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

    const { business_id, connection_id } = await req.json()
    if (!business_id) return json({ error: "business_id is required" }, 400)

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const { data: member } = await supabaseAdmin
      .from("business_members")
      .select("role")
      .eq("business_id", business_id)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle()
    if (!member || !ALLOWED_ROLES.includes(member.role)) {
      return json({ error: "Only the business owner can sync the bank." }, 403)
    }

    // Which connections to sync: one if asked, otherwise every active one for this business.
    let connQuery = supabaseAdmin
      .from("bank_connections")
      .select("id")
      .eq("business_id", business_id)
      .eq("provider", "plaid") // manual (statement import) connections have no Plaid login to sync
      .eq("status", "active")
    if (connection_id) connQuery = connQuery.eq("id", connection_id)
    const { data: connections, error: connError } = await connQuery
    console.log("plaid-sync connections found:", (connections || []).length, connError?.message ?? "")
    if (connError) return json({ error: "Could not load bank connections." }, 500)
    if (!connections || connections.length === 0) {
      return json({ synced: false, reason: "Nothing to sync. Statement imports are added with Import a statement, and Plaid banks sync here." })
    }

    let added = 0
    let modified = 0
    let removed = 0
    let notReady = false

    for (const conn of connections || []) {
      const { data: secret, error: secretError } = await supabaseAdmin
        .from("bank_connection_secrets")
        .select("access_token, sync_cursor")
        .eq("connection_id", conn.id)
        .maybeSingle()
      console.log("plaid-sync secret row present:", !!secret, secretError?.message ?? "")
      if (!secret) {
        return json({ synced: false, reason: `Could not read the saved bank login. ${secretError?.message ?? ""}`.trim() })
      }

      // Map Plaid's account ids to our own account rows.
      const { data: accountRows } = await supabaseAdmin
        .from("bank_accounts")
        .select("id, plaid_account_id")
        .eq("connection_id", conn.id)
      const accountIdByPlaid = new Map<string, string>()
      for (const a of accountRows || []) accountIdByPlaid.set(a.plaid_account_id, a.id)

      console.log("plaid-sync accounts mapped:", accountIdByPlaid.size)
      let cursor: string | null = secret.sync_cursor
      let hasMore = true
      let pages = 0

      while (hasMore && pages < MAX_PAGES) {
        pages++
        const res = await plaid("/transactions/sync", {
          access_token: secret.access_token,
          ...(cursor ? { cursor } : {}),
          count: 500,
        })

        if (!res.ok) {
          const code = res.data?.error_code
          console.log("Plaid transactions/sync failed:", JSON.stringify(res.data))
          if (code === "PRODUCT_NOT_READY") {
            notReady = true
            break
          }
          if (code === "ITEM_LOGIN_REQUIRED") {
            await supabaseAdmin
              .from("bank_connections")
              .update({ status: "login_required", last_error: code, updated_at: new Date().toISOString() })
              .eq("id", conn.id)
            break
          }
          await supabaseAdmin
            .from("bank_connections")
            .update({ last_error: code || "sync_failed", updated_at: new Date().toISOString() })
            .eq("id", conn.id)
          return json({ error: "The bank sync did not finish. Please try again." }, 502)
        }

        const d = res.data
        console.log(
          "Plaid sync page:",
          JSON.stringify({
            added: (d.added || []).length,
            modified: (d.modified || []).length,
            removed: (d.removed || []).length,
            has_more: d.has_more,
            had_cursor: !!cursor,
            status: d.transactions_update_status ?? null,
          })
        )
        const toRow = (t: any) => ({
          business_id,
          bank_account_id: accountIdByPlaid.get(t.account_id),
          plaid_transaction_id: t.transaction_id,
          posted_date: t.date,
          authorized_date: t.authorized_date ?? null,
          // Plaid: money out is positive. We store money in as positive, so flip it.
          amount: Math.round(-Number(t.amount) * 100) / 100,
          currency: t.iso_currency_code || "CAD",
          name: t.name ?? null,
          merchant_name: t.merchant_name ?? null,
          payment_channel: t.payment_channel ?? null,
          pending: !!t.pending,
          raw: t,
          updated_at: new Date().toISOString(),
        })

        const upserts = [...(d.added || []), ...(d.modified || [])]
          .map(toRow)
          .filter((r) => r.bank_account_id) // skip an account we do not know about

        if (upserts.length > 0) {
          // Do not touch match_status here, so a re-sync never undoes a person's review.
          const { error: upError } = await supabaseAdmin
            .from("bank_transactions")
            .upsert(upserts, { onConflict: "plaid_transaction_id" })
          if (upError) {
            console.log("Could not save bank_transactions:", upError.message)
            return json({ error: "Could not save the transactions." }, 500)
          }
        }

        const removedIds = (d.removed || []).map((r: any) => r.transaction_id)
        if (removedIds.length > 0) {
          await supabaseAdmin
            .from("bank_transactions")
            .delete()
            .eq("business_id", business_id)
            .in("plaid_transaction_id", removedIds)
            .neq("match_status", "matched") // never delete a transaction already tied to an invoice
        }

        added += (d.added || []).length
        modified += (d.modified || []).length
        removed += removedIds.length
        cursor = d.next_cursor
        hasMore = !!d.has_more

        // Save the cursor after every page so a timeout never repeats work.
        await supabaseAdmin
          .from("bank_connection_secrets")
          .update({ sync_cursor: cursor, updated_at: new Date().toISOString() })
          .eq("connection_id", conn.id)
      }

      // Refresh balances.
      const bal = await plaid("/accounts/get", { access_token: secret.access_token })
      if (bal.ok) {
        for (const a of bal.data.accounts || []) {
          await supabaseAdmin
            .from("bank_accounts")
            .update({
              current_balance: a.balances?.current ?? null,
              available_balance: a.balances?.available ?? null,
              updated_at: new Date().toISOString(),
            })
            .eq("plaid_account_id", a.account_id)
        }
      }

      if (!notReady) {
        await supabaseAdmin
          .from("bank_connections")
          .update({ last_synced_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
          .eq("id", conn.id)
      }
    }

    return json({ synced: !notReady, not_ready: notReady, added, modified, removed })
  } catch (err) {
    console.log("plaid-sync error:", String(err))
    return json({ error: "Unexpected error" }, 500)
  }
})
