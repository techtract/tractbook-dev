import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import Stripe from "https://esm.sh/stripe@14.25.0?target=deno"

// Opens Stripe's customer page, where the owner updates the card, sees receipts or cancels.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
})

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } })

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })

  try {
    const authHeader = req.headers.get("Authorization")
    if (!authHeader) return reply({ error: "Please sign in again." }, 401)

    const supabaseUser = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    )
    const { data: userData } = await supabaseUser.auth.getUser()
    if (!userData.user) return reply({ error: "Please sign in again." }, 401)

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)

    const { data: membership } = await db
      .from("business_members")
      .select("business_id, role")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle()
    if (!membership || !["owner", "admin"].includes(String(membership.role))) {
      return reply({ error: "Only the business owner can manage the subscription." }, 403)
    }

    const { data: sub } = await db
      .from("business_subscriptions")
      .select("stripe_customer_id, stripe_subscription_id")
      .eq("business_id", membership.business_id)
      .maybeSingle()
    if (!sub?.stripe_customer_id) return reply({ error: "There is no subscription to manage yet." }, 400)

    const origin = req.headers.get("origin") || "https://start.tractbook.com"
    // "Cancel subscription" opens straight on Stripe's cancel step and brings the owner back after it
    const { action } = await req.json().catch(() => ({ action: undefined }))
    const cancel = action === "cancel" && sub.stripe_subscription_id

    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripe_customer_id,
      return_url: `${origin}/billing`,
      ...(cancel && {
        flow_data: {
          type: "subscription_cancel",
          subscription_cancel: { subscription: sub.stripe_subscription_id },
          after_completion: { type: "redirect", redirect: { return_url: `${origin}/billing?cancelled=1` } },
        },
      }),
    })

    return reply({ url: session.url })
  } catch (err) {
    console.log("billing-portal failed:", String(err))
    return reply({ error: "We couldn't open your billing page. Please try again." }, 500)
  }
})
