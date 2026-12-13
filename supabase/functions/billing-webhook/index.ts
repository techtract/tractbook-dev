import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import Stripe from "https://esm.sh/stripe@14.25.0?target=deno"

// Stripe tells us here when a Tractbook subscription changes. It has its own signing secret,
// so the invoice payment webhook (stripe-webhook) is not affected.
// Deploy with --no-verify-jwt: Stripe does not send a Supabase sign-in, the signature is checked instead.

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
})

const webhookSecret = Deno.env.get("STRIPE_BILLING_WEBHOOK_SECRET")!

// Stripe's status to ours. "incomplete" (first payment not finished) changes nothing.
const STATUS: Record<string, string> = {
  trialing: "trialing",
  active: "active",
  past_due: "past_due",
  unpaid: "canceled",
  paused: "canceled",
  canceled: "canceled",
  incomplete_expired: "canceled",
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

Deno.serve(async (req) => {
  let event
  try {
    event = await stripe.webhooks.constructEventAsync(
      await req.text(),
      req.headers.get("Stripe-Signature")!,
      webhookSecret,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    )
  } catch (err) {
    console.log("Signature verification failed:", String(err))
    return reply({ error: "Invalid signature" }, 400)
  }

  if (!event.type.startsWith("customer.subscription.")) return reply({ received: true })

  try {
    // Read the latest state from Stripe, so late or repeated messages can't put an old status back
    const id = (event.data.object as { id: string }).id
    const sub = await stripe.subscriptions.retrieve(id)
    const businessId = sub.metadata?.business_id
    const status = STATUS[sub.status]
    if (!businessId || !status) return reply({ received: true, note: "nothing to change" })

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const { data: row, error: readError } = await db
      .from("business_subscriptions")
      .select("stripe_subscription_id")
      .eq("business_id", businessId)
      .maybeSingle()
    if (readError) throw new Error(readError.message)
    if (!row) return reply({ received: true, note: "unknown business" })

    // An old, cancelled subscription must not overwrite a newer one
    if (status === "canceled" && row.stripe_subscription_id && row.stripe_subscription_id !== sub.id) {
      return reply({ received: true, note: "older subscription" })
    }

    const { error } = await db
      .from("business_subscriptions")
      .update({
        status,
        stripe_subscription_id: sub.id,
        stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
        current_period_end: new Date(sub.current_period_end * 1000).toISOString(),
        cancel_at_period_end: sub.cancel_at_period_end || !!sub.cancel_at,
      })
      .eq("business_id", businessId)
    if (error) throw new Error(error.message)

    return reply({ received: true })
  } catch (err) {
    // A 500 makes Stripe send the message again later
    console.log("billing-webhook failed:", String(err))
    return reply({ error: "Could not save" }, 500)
  }
})
