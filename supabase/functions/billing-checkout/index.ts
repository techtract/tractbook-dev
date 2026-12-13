import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import Stripe from "https://esm.sh/stripe@14.25.0?target=deno"

// Starts Stripe Checkout for the Tractbook subscription (a business paying NxtWave).
// This is separate from Stripe Connect, where a business collects from its own customers.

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

const DAY = 86400000

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })

  try {
    const priceId = Deno.env.get("STRIPE_PRICE_BUSINESS")
    if (!priceId) return reply({ error: "Payments are not set up yet." }, 500)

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
    const businessId = membership.business_id

    const { data: sub } = await db
      .from("business_subscriptions")
      .select("trial_ends_at, is_early_customer, stripe_customer_id")
      .eq("business_id", businessId)
      .maybeSingle()
    if (!sub) return reply({ error: "We couldn't find a plan for this business." }, 404)
    if (sub.is_early_customer) return reply({ error: "Your business has free early access. There is nothing to pay." }, 400)

    let customerId = sub.stripe_customer_id as string | null
    if (!customerId) {
      const { data: business } = await db.from("businesses").select("name").eq("id", businessId).maybeSingle()
      const customer = await stripe.customers.create(
        { email: userData.user.email || undefined, name: business?.name || undefined, metadata: { business_id: businessId } },
        { idempotencyKey: `tb-customer-${businessId}` },
      )
      customerId = customer.id
      const { error } = await db.from("business_subscriptions").update({ stripe_customer_id: customerId }).eq("business_id", businessId)
      if (error) throw new Error(error.message)
    } else {
      // Ask Stripe itself, so nobody is charged twice if our copy is a few seconds behind
      const existing = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 })
      if (existing.data.some((s) => ["trialing", "active", "past_due", "unpaid"].includes(s.status))) {
        return reply({ error: "You already have a subscription. Use Manage on Plan & billing." }, 400)
      }
    }

    // Keep whatever is left of the free trial: the first charge comes when it ends.
    // Stripe only accepts an exact end date that is at least 48 hours away.
    const left = new Date(sub.trial_ends_at).getTime() - Date.now()
    const trial = left > 49 * 3600000
      ? { trial_end: Math.floor(new Date(sub.trial_ends_at).getTime() / 1000) }
      : left > 0
        ? { trial_period_days: Math.ceil(left / DAY) }
        : {}

    const origin = req.headers.get("origin") || "https://start.tractbook.com"
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId!,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: { ...trial, metadata: { business_id: businessId } },
      success_url: `${origin}/billing?checkout=success`,
      cancel_url: `${origin}/dashboard`,
    })

    return reply({ url: session.url })
  } catch (err) {
    console.log("billing-checkout failed:", String(err))
    return reply({ error: "We couldn't open the payment page. Please try again." }, 500)
  }
})
