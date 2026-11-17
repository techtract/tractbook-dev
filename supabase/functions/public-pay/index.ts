import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import Stripe from "https://esm.sh/stripe@14.25.0?target=deno"

// Public (no login) "Pay now": a customer opens the invoice link and pays the balance by card.
// Deploy with --no-verify-jwt. The random share token is the only key, same as public-document.
// Direct charge on the business's own connected Stripe account. The webhook records the payment.

const APP_BASE_URL = "https://start.tractbook.com"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } })

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
})

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  try {
    const { token } = await req.json()
    if (!UUID.test(String(token || ""))) return json({ error: "Not found" }, 404)

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const { data: inv } = await db
      .from("invoices")
      .select("id, business_id, invoice_number, total, currency, status")
      .eq("share_token", token).maybeSingle()
    if (!inv || inv.status === "draft") return json({ error: "Not found" }, 404)
    if (inv.status === "void") return json({ error: "This invoice was cancelled." }, 400)
    if (inv.status === "paid") return json({ error: "This invoice is already paid. Thank you!" }, 400)

    const { data: pays } = await db.from("payments").select("amount").eq("invoice_id", inv.id)
    const paid = (pays || []).reduce((s, p) => s + Math.round(Number(p.amount || 0) * 100), 0)
    const balance = Math.round(Number(inv.total) * 100) - paid
    if (balance <= 0) return json({ error: "Nothing is owed on this invoice." }, 400)

    const { data: biz } = await db.from("businesses").select("name, stripe_account_id").eq("id", inv.business_id).maybeSingle()
    if (!biz?.stripe_account_id) return json({ error: "Online payment is not available for this business yet." }, 400)

    const back = `${APP_BASE_URL}/view/invoice/${token}`
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [{
          price_data: {
            currency: (inv.currency || "CAD").toLowerCase(),
            product_data: { name: `Invoice ${inv.invoice_number}${biz.name ? ` from ${biz.name}` : ""}` },
            unit_amount: balance,
          },
          quantity: 1,
        }],
        metadata: { invoice_id: inv.id },
        success_url: `${back}?paid=1`,
        cancel_url: back,
      },
      { stripeAccount: biz.stripe_account_id },
    )
    await db.from("invoices").update({ stripe_checkout_session_id: session.id }).eq("id", inv.id)
    return json({ url: session.url })
  } catch (err) {
    console.log("public-pay error:", String(err))
    return json({ error: "Could not start the payment. Please try again, or contact the business." }, 500)
  }
})
