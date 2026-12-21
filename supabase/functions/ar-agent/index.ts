import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { beforeStop } from "../_shared/text.ts"

// The AR agent. Two jobs:
//   scan: find unpaid invoices that need a reminder, and bank deposits that look like an invoice payment.
//         It only writes SUGGESTIONS (ar_reminders / ar_matches).
//   send: email ONE reminder that a person has approved.
// The rules below mirror src/lib/ar.ts. Change both together.

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!
const APP_BASE_URL = "https://start.tractbook.com"
const UPCOMING_DAYS = 3
const COOLDOWN_DAYS = 7

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } })
const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const cents = (n: unknown) => Math.round(Number(n || 0) * 100)
const money = (n: number) => `$${(n / 100).toFixed(2)}`

type Stage = "upcoming" | "gentle" | "firm" | "final"

function daysUntil(dateStr: string | null): number | null {
  if (!dateStr) return null
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number)
  if (!y || !m || !d) return null
  const now = new Date()
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400000)
}

function stageFor(days: number): Stage | null {
  if (days > UPCOMING_DAYS) return null
  if (days >= 0) return "upcoming"
  const late = -days
  if (late < 7) return "gentle"
  if (late < 30) return "firm"
  return "final"
}

function reminderText(o: { stage: Stage; customer: string; business: string; number: string; balance: string; dueDate: string; daysLate: number }) {
  const { stage, customer, business, number, balance, dueDate, daysLate } = o
  const hi = `Hi ${customer || "there"},`
  const sign = `Thank you,\n${business}`
  const facts = `Invoice ${number} for ${balance} (due ${dueDate})`
  switch (stage) {
    case "upcoming":
      return { subject: `Friendly reminder: invoice ${number} is due soon`, body: `${hi}\n\nA quick heads-up that ${facts} is coming due. You can view and pay it from the link below.\n\n${sign}` }
    case "gentle":
      return { subject: `Invoice ${number} is now past due`, body: `${hi}\n\n${facts} is now ${daysLate} day${daysLate === 1 ? "" : "s"} past due. If you have already paid, thank you, please ignore this. If not, you can pay from the link below.\n\n${sign}` }
    case "firm":
      return { subject: `Overdue: invoice ${number} (${daysLate} days)`, body: `${hi}\n\n${facts} is ${daysLate} days overdue and we have not yet received payment. Please pay it as soon as you can, or reply to let us know when to expect it.\n\n${sign}` }
    default:
      return { subject: `Final notice: invoice ${number} is ${daysLate} days overdue`, body: `${hi}\n\n${facts} is ${daysLate} days overdue. Please pay now, or reply today so we can agree on a plan. We would like to resolve this without further steps.\n\n${sign}` }
  }
}

const words = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["inc", "ltd", "llc", "corp", "the", "and"].includes(w))

function matchConfidence(o: { depositCents: number; balanceCents: number; depositText: string; customerName: string; invoiceNumber: string }) {
  const { depositCents, balanceCents, depositText, customerName, invoiceNumber } = o
  if (depositCents <= 0 || balanceCents <= 0 || depositCents > balanceCents) return null
  const text = depositText.toLowerCase()
  const exact = depositCents === balanceCents
  const numberHit = !!invoiceNumber && text.replace(/\s/g, "").includes(invoiceNumber.toLowerCase().replace(/\s/g, ""))
  const nameWords = words(customerName)
  const dep = new Set(words(depositText))
  const nameHit = nameWords.length > 0 && nameWords.filter((w) => dep.has(w)).length >= Math.min(2, nameWords.length)
  if (exact && numberHit) return { confidence: 0.99, reason: "Exact amount and the invoice number is in the deposit" }
  if (exact && nameHit) return { confidence: 0.96, reason: "Exact amount and the customer's name is in the deposit" }
  if (numberHit) return { confidence: 0.8, reason: "Invoice number is in the deposit, amount is a part payment" }
  if (exact) return { confidence: 0.6, reason: "Exact amount, but nothing in the deposit names the customer" }
  if (nameHit) return { confidence: 0.55, reason: "Customer's name is in the deposit, amount is a part payment" }
  return null
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  try {
    const { action, business_id, reminder_id } = await req.json()
    const authHeader = req.headers.get("Authorization")
    if (!authHeader) return json({ error: "Missing authorization" }, 401)

    const url = Deno.env.get("SUPABASE_URL")!
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } })
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const { data: userData } = await userClient.auth.getUser()
    const user = userData?.user
    if (!user) return json({ error: "Invalid or expired session" }, 401)

    // ---------- SEND one approved reminder ----------
    if (action === "send") {
      if (!reminder_id) return json({ error: "reminder_id is required" }, 400)
      const { data: r } = await db.from("ar_reminders").select("*").eq("id", reminder_id).maybeSingle()
      if (!r) return json({ error: "Reminder not found" }, 404)
      const { data: allowed } = await userClient.rpc("can_work_books", { p_business_id: r.business_id })
      if (allowed !== true) return json({ error: "Only the business owner or an accountant can send reminders." }, 403)
      if (r.status !== "pending") return json({ error: "This reminder was already handled." }, 400)

      const { data: inv } = await db.from("invoices").select("*, customers(name, email)").eq("id", r.invoice_id).maybeSingle()
      if (!inv) return json({ error: "Invoice not found" }, 404)
      if (inv.status === "paid" || inv.status === "void") {
        await db.from("ar_reminders").update({ status: "skipped", decided_by: user.id, decided_at: new Date().toISOString() }).eq("id", r.id)
        return json({ error: "This invoice is no longer unpaid, so the reminder was dropped." }, 400)
      }
      const customer = Array.isArray(inv.customers) ? inv.customers[0] : inv.customers
      if (!customer?.email) return json({ error: "This customer has no email address." }, 400)
      const { data: biz } = await db.from("businesses").select("name").eq("id", r.business_id).maybeSingle()
      const businessName = biz?.name || "Your supplier"

      const viewUrl = `${APP_BASE_URL}/view/invoice/${inv.share_token}`
      const bodyHtml = esc(r.body).replace(/\n/g, "<br>")
      const html = `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;color:#111">
          <p style="line-height:1.55">${bodyHtml}</p>
          <p><a href="${viewUrl}" style="display:inline-block;background:#0d44da;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600">View invoice</a></p>
          <p style="font-size:12px;color:#6b7280">Reply to this email to reach ${esc(beforeStop(businessName))}.</p>
          <p style="font-size:12px;color:#9ca3af">Sent with Tractbook</p>
        </div>`

      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${businessName.replace(/[<>"]/g, "")} via Tractbook <noreply@mail.tractbook.com>`,
          to: customer.email,
          reply_to: user.email,
          subject: r.subject,
          html,
        }),
      })
      if (!res.ok) {
        const t = await res.text()
        let reason = ""
        try { reason = JSON.parse(t)?.message || "" } catch (_) { reason = t.slice(0, 200) }
        return json({ error: `The email could not be sent${reason ? `: ${reason}` : "."}` }, 502)
      }
      const now = new Date().toISOString()
      await db.from("ar_reminders").update({ status: "sent", sent_at: now, decided_by: user.id, decided_at: now }).eq("id", r.id)
      await db.from("invoice_activity").insert({
        invoice_id: inv.id, user_name: user.email, action: "Reminder sent", detail: `${r.subject} (emailed to ${customer.email})`,
      })
      return json({ sent: true, to: customer.email })
    }

    // ---------- SCAN ----------
    if (action !== "scan" || !business_id) return json({ error: "action (scan or send) and business_id are required" }, 400)
    const { data: allowed } = await userClient.rpc("can_work_books", { p_business_id: business_id })
    if (allowed !== true) return json({ error: "Only the business owner or an accountant can run the AR agent." }, 403)
    const { data: on } = await db.from("agent_settings").select("enabled").eq("business_id", business_id).eq("agent_key", "ar").maybeSingle()
    if (!on?.enabled) return json({ error: "The AR agent is switched off. Turn it on first." }, 400)

    const { data: biz } = await db.from("businesses").select("name").eq("id", business_id).maybeSingle()
    const businessName = biz?.name || "Your supplier"

    const { data: invoices, error: invErr } = await db
      .from("invoices")
      .select("id, invoice_number, total, due_date, status, customers(name, email)")
      .eq("business_id", business_id).eq("status", "sent")
    if (invErr) return json({ error: `Could not read invoices: ${invErr.message}` }, 500)

    const ids = (invoices || []).map((i) => i.id)
    const paidBy: Record<string, number> = {}
    if (ids.length) {
      const { data: pays } = await db.from("payments").select("invoice_id, amount").in("invoice_id", ids)
      for (const p of pays || []) paidBy[p.invoice_id] = (paidBy[p.invoice_id] || 0) + cents(p.amount)
    }
    const open = (invoices || [])
      .map((i) => ({ ...i, customer: Array.isArray(i.customers) ? i.customers[0] : i.customers, balance: cents(i.total) - (paidBy[i.id] || 0) }))
      .filter((i) => i.balance > 0)

    // ---- reminders ----
    const since = new Date(Date.now() - COOLDOWN_DAYS * 86400000).toISOString()
    const { data: recent } = await db.from("ar_reminders").select("invoice_id, status, created_at, sent_at")
      .eq("business_id", business_id).in("status", ["pending", "sent", "skipped"]).gte("created_at", since)
    const cooling = new Set((recent || []).map((r) => r.invoice_id))

    let reminders = 0
    let noEmail = 0
    for (const inv of open) {
      const days = daysUntil(inv.due_date)
      if (days === null || cooling.has(inv.id)) continue
      const stage = stageFor(days)
      if (!stage) continue
      if (!inv.customer?.email) { noEmail++; continue }
      const text = reminderText({
        stage, customer: inv.customer.name || "", business: businessName, number: inv.invoice_number,
        balance: money(inv.balance), dueDate: String(inv.due_date).slice(0, 10), daysLate: Math.max(0, -days),
      })
      const { error } = await db.from("ar_reminders").insert({ business_id, invoice_id: inv.id, stage, subject: text.subject, body: text.body })
      if (!error) reminders++
    }

    // ---- matches ----
    const from = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10)
    const { data: deposits } = await db.from("bank_transactions")
      .select("id, amount, posted_date, name, merchant_name, match_status")
      .eq("business_id", business_id).gt("amount", 0).in("match_status", ["unmatched", "suggested"]).gte("posted_date", from)
      .order("posted_date", { ascending: false }).limit(300)
    const { data: seen } = await db.from("ar_matches").select("bank_transaction_id").eq("business_id", business_id)
    const done = new Set((seen || []).map((m) => m.bank_transaction_id))
    const taken = new Set<string>()
    let matches = 0
    for (const d of deposits || []) {
      if (done.has(d.id)) continue
      let best: { invoice_id: string; confidence: number; reason: string } | null = null
      for (const inv of open) {
        if (taken.has(inv.id)) continue
        const m = matchConfidence({
          depositCents: cents(d.amount), balanceCents: inv.balance,
          depositText: `${d.merchant_name || ""} ${d.name || ""}`, customerName: inv.customer?.name || "", invoiceNumber: inv.invoice_number || "",
        })
        if (m && (!best || m.confidence > best.confidence)) best = { invoice_id: inv.id, ...m }
      }
      if (!best) continue
      const { error } = await db.from("ar_matches").insert({
        business_id, invoice_id: best.invoice_id, bank_transaction_id: d.id, confidence: best.confidence, reason: best.reason,
      })
      if (!error) { matches++; taken.add(best.invoice_id) }
    }

    return json({ open_invoices: open.length, reminders, matches, no_email: noEmail })
  } catch (err) {
    console.log("ar-agent error:", String(err))
    return json({ error: "Unexpected error" }, 500)
  }
})
