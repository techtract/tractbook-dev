import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import Stripe from "https://esm.sh/stripe@14.25.0?target=deno"
import { beforeStop } from "../_shared/text.ts"

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
})

const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET")!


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
  const signature = req.headers.get("Stripe-Signature")
  const rawBody = await req.text()

  let event
  try {
    event = await stripe.webhooks.constructEventAsync(
      rawBody,
      signature!,
      webhookSecret,
      undefined,
      Stripe.createSubtleCryptoProvider()
    )
  } catch (err) {
    console.log("Signature verification failed:", String(err))
    return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 400 })
  }

  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  )

  // Idempotency: if we've already processed this exact event, stop here
  const { data: existing } = await supabaseAdmin
    .from("stripe_webhook_events")
    .select("id")
    .eq("stripe_event_id", event.id)
    .maybeSingle()

  if (existing) {
    return new Response(JSON.stringify({ received: true, note: "already processed" }), { status: 200 })
  }

  // Record the event only AFTER it has been handled successfully. If settlement fails we
  // return 500 without recording, so Stripe's retry is processed again instead of being
  // skipped as "already processed" (which would silently lose the payment).
  const recordEvent = async () => {
    const { error } = await supabaseAdmin.from("stripe_webhook_events").insert({
      stripe_event_id: event.id,
      event_type: event.type,
      raw_payload: event,
    })
    // 23505 = unique violation: a concurrent delivery already recorded it, which is fine
    if (error && error.code !== "23505") {
      console.log("Could not record webhook event:", error.message)
    }
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as any
    const invoiceId = session.metadata?.invoice_id

    if (!invoiceId) {
      console.log("checkout.session.completed with no invoice_id in metadata:", session.id)
      await recordEvent()
      return new Response(JSON.stringify({ received: true, note: "no invoice_id" }), { status: 200 })
    }

    // Only settle when Stripe says the money has actually been collected
    if (session.payment_status !== "paid") {
      console.log("checkout.session.completed but not paid yet:", session.id, session.payment_status)
      await recordEvent()
      return new Response(JSON.stringify({ received: true, note: "not paid" }), { status: 200 })
    }

    const amount = (session.amount_total || 0) / 100
    const currency = (session.currency || "usd").toUpperCase()
    const paymentIntentId = session.payment_intent as string

    let grossAmount = amount
    let netAmount = amount
    let stripeFee = 0

    try {
      const paymentIntent = await stripe.paymentIntents.retrieve(
        paymentIntentId,
        { expand: ["latest_charge.balance_transaction"] },
        { stripeAccount: event.account }
      )
      const charge = (paymentIntent as any).latest_charge
      const balanceTxn = charge?.balance_transaction
      if (balanceTxn) {
        grossAmount = balanceTxn.amount / 100
        stripeFee = balanceTxn.fee / 100
        netAmount = balanceTxn.net / 100
      }
    } catch (err) {
      console.log("Could not fetch balance transaction, using session amount as fallback:", String(err))
    }

    const { error: settleError } = await supabaseAdmin.rpc("settle_invoice_payment", {
      p_invoice_id: invoiceId,
      p_amount: amount,
      p_currency: currency,
      p_stripe_payment_intent_id: paymentIntentId,
      p_stripe_checkout_session_id: session.id,
      p_gross_amount: grossAmount,
      p_net_amount: netAmount,
      p_stripe_fee: stripeFee,
    })

    if (settleError) {
      console.log("settle_invoice_payment failed:", settleError.message)
      return new Response(JSON.stringify({ error: settleError.message }), { status: 500 })
    }

    await sendReceipt(supabaseAdmin, invoiceId, paymentIntentId, amount, currency)
  }

  await recordEvent()
  return new Response(JSON.stringify({ received: true }), { status: 200 })
})
