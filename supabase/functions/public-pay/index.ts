import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { beforeStop } from "../_shared/text.ts"
import { canTakeCards } from "../_shared/cardPayments.ts"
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

// Customers pay in the invoice currency (CAD), not a converted local currency with a conversion fee.
// If this Stripe API version rejects the flag, retry without it so payments never break.
async function createCheckoutSession(params: any, stripeAccount: string, businessName: string) {
  // The heading on Stripe's page should name the business being paid. This needs a newer API
  // version, so if Stripe refuses it, carry on without it.
  if (businessName) {
    try {
      return await stripe.checkout.sessions.create(
        { ...params, adaptive_pricing: { enabled: false }, branding_settings: { display_name: businessName } },
        { stripeAccount, apiVersion: "2025-09-30.clover" } as any,
      )
    } catch (e) {
      console.log("checkout with business name failed; using the standard page:", String(e))
    }
  }
  try {
    return await stripe.checkout.sessions.create({ ...params, adaptive_pricing: { enabled: false } }, { stripeAccount })
  } catch (e) {
    if (String(e).includes("adaptive_pricing")) {
      console.log("adaptive_pricing not accepted by this API version; retrying without it")
      return await stripe.checkout.sessions.create(params, { stripeAccount })
    }
    throw e
  }
}

// ---- Receipt: email the customer, and tell the business owner. Safe to call twice (it checks the activity log). ----
async function sendReceipt(db: any, invoiceId: string, paymentIntentId: string, amount: number, currency: string) {
  try {
    const key = Deno.env.get("RESEND_API_KEY")
    if (!key) return
    const tag = String(paymentIntentId || "").slice(-12)
    const { data: done } = await db.from("invoice_activity").select("id").eq("invoice_id", invoiceId).eq("action", "Receipt emailed").like("detail", `%${tag}%`).limit(1)
    if (done && done.length) return

    const { data: inv } = await db.from("invoices").select("id, business_id, invoice_number, total, share_token, customers(name, email)").eq("id", invoiceId).maybeSingle()
    if (!inv) return
    const customer = Array.isArray(inv.customers) ? inv.customers[0] : inv.customers
    const { data: biz } = await db.from("businesses").select("name").eq("id", inv.business_id).maybeSingle()
    const businessName = biz?.name || "Your supplier"
    const { data: pays } = await db.from("payments").select("amount").eq("invoice_id", invoiceId)
    const paid = (pays || []).reduce((s: number, p: any) => s + Math.round(Number(p.amount || 0) * 100), 0)
    const left = Math.max(0, Math.round(Number(inv.total) * 100) - paid) / 100
    const money = `$${amount.toFixed(2)} ${currency}`
    const viewUrl = `https://start.tractbook.com/view/invoice/${inv.share_token}`
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

    // owner email (reply-to for the customer, and the notification target)
    let ownerEmail: string | null = null
    try {
      const { data: m } = await db.from("business_members").select("user_id").eq("business_id", inv.business_id).eq("role", "owner").eq("status", "active").limit(1).maybeSingle()
      if (m?.user_id) ownerEmail = (await db.auth.admin.getUserById(m.user_id))?.data?.user?.email || null
    } catch (_) { /* optional */ }

    const send = (to: string, subject: string, html: string) =>
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${businessName.replace(/[<>"]/g, "")} via Tractbook <noreply@mail.tractbook.com>`,
          to, subject, html, ...(ownerEmail ? { reply_to: ownerEmail } : {}),
        }),
      })

    if (customer?.email) {
      const r = await send(customer.email, `Receipt: payment received for invoice ${inv.invoice_number}`, `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;color:#111">
          <p>Hi ${esc(customer.name || "there")},</p>
          <p>Thank you! ${esc(businessName)} received your payment.</p>
          <div style="border:1px solid #e5e7eb;border-radius:12px;padding:16px;margin:16px 0">
            <p style="margin:0 0 4px">Invoice <strong>${esc(inv.invoice_number)}</strong></p>
            <p style="margin:0 0 4px">Amount paid: <strong>${esc(money)}</strong></p>
            <p style="margin:0">${left > 0 ? `Balance remaining: <strong>$${left.toFixed(2)}</strong>` : "This invoice is now <strong>paid in full</strong>."}</p>
          </div>
          <p><a href="${viewUrl}" style="display:inline-block;background:#0d44da;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600">View invoice</a></p>
          <p style="font-size:12px;color:#6b7280">Keep this email as your receipt. Reply to reach ${esc(beforeStop(businessName))}.</p>
          <p style="font-size:12px;color:#9ca3af">Sent with Tractbook</p>
        </div>`)
      if (r.ok) {
        await db.from("invoice_activity").insert({ invoice_id: invoiceId, user_name: "Tractbook", action: "Receipt emailed", detail: `Receipt sent to ${customer.email} (${tag})` })
      } else console.log("receipt email failed:", await r.text())
    }

    if (ownerEmail) {
      await send(ownerEmail, `Paid: ${customer?.name || "A customer"} paid invoice ${inv.invoice_number}`, `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;color:#111">
          <p>${esc(customer?.name || "A customer")} paid invoice <strong>${esc(inv.invoice_number)}</strong>: <strong>${esc(money)}</strong>.</p>
          <p>${left > 0 ? `Balance remaining: $${left.toFixed(2)}.` : "The invoice is now marked paid."}</p>
          <p><a href="https://start.tractbook.com/invoices/${inv.id}">Open the invoice in Tractbook</a></p>
        </div>`)
    }
  } catch (e) {
    console.log("sendReceipt error:", String(e))
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  try {
    const { token, confirm } = await req.json()
    if (!UUID.test(String(token || ""))) return json({ error: "Not found" }, 404)

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)

    // CONFIRM: the customer came back from Stripe. Ask Stripe (not the browser) whether it was paid,
    // and record it. Safe to repeat: the database ignores a payment it has already recorded.
    if (confirm) {
      const { data: c } = await db.from("invoices")
        .select("id, business_id, status, stripe_checkout_session_id").eq("share_token", token).maybeSingle()
      if (!c || !c.stripe_checkout_session_id) return json({ paid: false })
      if (c.status === "paid") return json({ paid: true })
      const { data: b } = await db.from("businesses").select("stripe_account_id").eq("id", c.business_id).maybeSingle()
      if (!b?.stripe_account_id) return json({ paid: false })

      const session = await stripe.checkout.sessions.retrieve(c.stripe_checkout_session_id, undefined, { stripeAccount: b.stripe_account_id })
      if (session.payment_status !== "paid") return json({ paid: false })

      const amount = (session.amount_total || 0) / 100
      let gross = amount, net = amount, fee = 0
      try {
        const pi = await stripe.paymentIntents.retrieve(
          session.payment_intent as string, { expand: ["latest_charge.balance_transaction"] }, { stripeAccount: b.stripe_account_id })
        const bt = (pi as any).latest_charge?.balance_transaction
        if (bt) { gross = bt.amount / 100; fee = bt.fee / 100; net = bt.net / 100 }
      } catch (e) { console.log("fee lookup failed:", String(e)) }

      const { error } = await db.rpc("settle_invoice_payment", {
        p_invoice_id: c.id,
        p_amount: amount,
        p_currency: (session.currency || "cad").toUpperCase(),
        p_stripe_payment_intent_id: session.payment_intent as string,
        p_stripe_checkout_session_id: session.id,
        p_gross_amount: gross,
        p_net_amount: net,
        p_stripe_fee: fee,
      })
      if (error) {
        console.log("confirm: settle_invoice_payment failed:", error.message)
        return json({ paid: false, error: "Recording failed", detail: error.message }, 500)
      }
      await sendReceipt(db, c.id, session.payment_intent as string, amount, (session.currency || "cad").toUpperCase())
      return json({ paid: true })
    }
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
    if (!await canTakeCards(biz?.stripe_account_id)) return json({ error: "Online payment is not available for this business yet." }, 400)

    const back = `${APP_BASE_URL}/view/invoice/${token}`
    const checkoutParams = {
        mode: "payment",
        line_items: [{
          price_data: {
            currency: (inv.currency || "CAD").toLowerCase(),
            product_data: { name: `Invoice ${inv.invoice_number}${biz!.name ? ` from ${biz!.name}` : ""}` },
            unit_amount: balance,
          },
          quantity: 1,
        }],
        metadata: { invoice_id: inv.id },
        success_url: `${back}?paid=1`,
        cancel_url: back,
    }
    const session = await createCheckoutSession(checkoutParams, biz!.stripe_account_id, biz!.name || "")
    await db.from("invoices").update({ stripe_checkout_session_id: session.id }).eq("id", inv.id)
    return json({ url: session.url })
  } catch (err) {
    console.log("public-pay error:", String(err))
    return json({ error: "Could not start the payment. Please try again, or contact the business." }, 500)
  }
})
