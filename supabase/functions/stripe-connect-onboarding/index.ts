import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { canTakeCards } from "../_shared/cardPayments.ts"
import Stripe from "https://esm.sh/stripe@14.25.0?target=deno"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
})

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get("Authorization")
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    const supabaseUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    )

    const { data: userData } = await supabaseUser.auth.getUser()
    if (!userData.user) {
      return new Response(JSON.stringify({ error: "Invalid session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    const { data: membership } = await supabaseUser
      .from("business_members")
      .select("business_id, role")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle()

    if (!membership) {
      return new Response(JSON.stringify({ error: "No active business found for this account" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    // The account decides where the business's money goes, so only the owner or an admin may touch it
    if (!["owner", "admin"].includes(String(membership.role))) {
      return new Response(JSON.stringify({ error: "Only the business owner can set up payments." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    const businessId = membership.business_id
    const { action } = await req.json().catch(() => ({ action: undefined }))

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    )

    const { data: business } = await supabaseAdmin
      .from("businesses")
      .select("id, name, stripe_account_id, country")
      .eq("id", businessId)
      .maybeSingle()

    if (!business) {
      return new Response(JSON.stringify({ error: "Business not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    let accountId = business.stripe_account_id

    // Without card_payments, Stripe refuses every charge on the business's account
    const cardPayments = { merchant: { capabilities: { card_payments: { requested: true } } } }
    const stripeV2 = (path: string, body: unknown) =>
      fetch(`https://api.stripe.com/v2/core/accounts${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")!}`,
          "Content-Type": "application/json",
          "Stripe-Version": "2026-08-26.preview",
        },
        body: JSON.stringify(body),
      })

    // "status" only looks: it never creates an account or a link
    if (action === "status") {
      let ready: boolean | null = null
      if (accountId) {
        try {
          const account = await stripe.accounts.retrieve(accountId)
          ready = account.capabilities?.card_payments === "active"
          await supabaseAdmin.from("businesses").update({ stripe_charges_enabled: ready }).eq("id", businessId)
        } catch (err) {
          console.log("Could not read the Stripe account:", String(err))
        }
      }
      return new Response(JSON.stringify({ connected: !!accountId, ready }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    if (!accountId) {
      const v2Res = await stripeV2("", {
        contact_email: userData.user.email || undefined,
        display_name: business.name,
        dashboard: "express",
        identity: {
          country: (business.country || "CA").toLowerCase(),
        },
        defaults: {
          responsibilities: {
            losses_collector: "stripe",
            fees_collector: "stripe",
          },
        },
        configuration: cardPayments,
      })

      const v2Body = await v2Res.json()

      if (!v2Res.ok) {
        return new Response(
          JSON.stringify({ error: "Stripe v2 account creation failed", stripeError: v2Body }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        )
      }

      accountId = v2Body.id

      await supabaseAdmin
        .from("businesses")
        .update({ stripe_account_id: accountId })
        .eq("id", businessId)
    } else if (!await canTakeCards(accountId)) {
      // Accounts created before card payments were requested still need it
      const updateRes = await stripeV2(`/${accountId}`, {
        display_name: business.name,
        configuration: cardPayments,
      })
      if (!updateRes.ok) {
        return new Response(
          JSON.stringify({ error: "Stripe couldn't turn on card payments", stripeError: await updateRes.json() }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        )
      }
    }

    const origin = req.headers.get("origin") || "https://start.tractbook.com"

    const accountLink = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${origin}/payments?stripe=refresh`,
      return_url: `${origin}/payments?stripe=complete`,
      type: "account_onboarding",
    })

    return new Response(JSON.stringify({ url: accountLink.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    })
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    })
  }
})








