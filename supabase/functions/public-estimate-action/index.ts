import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { beforeStop } from "../_shared/text.ts"

// Public (no login) estimate response: the customer accepts (typed name) or declines.
// Deploy with --no-verify-jwt. The random share token is the only key, same as public-document.
// Needs the columns from supabase/sql/2026-11-19-estimate-responses.sql.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const APP_BASE_URL = "https://start.tractbook.com"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } })

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

// Tell the business owner (and, on accept, the customer). Never blocks or fails the response.
async function notify(db: any, est: any, customer: any, action: "accept" | "decline", who: string, reason: string) {
  try {
    const key = Deno.env.get("RESEND_API_KEY")
    if (!key) return
    const { data: biz } = await db.from("businesses").select("name").eq("id", est.business_id).maybeSingle()
    const businessName = biz?.name || "Your supplier"
    const money = `$${Number(est.total).toFixed(2)} ${est.currency || ""}`.trim()

    let ownerEmail: string | null = null
    try {
      const { data: m } = await db.from("business_members").select("user_id").eq("business_id", est.business_id).eq("role", "owner").eq("status", "active").limit(1).maybeSingle()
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

    const wrap = (inner: string) => `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;color:#111">${inner}</div>`

    if (ownerEmail) {
      const verb = action === "accept" ? "accepted" : "declined"
      const extra = action === "accept"
        ? `<p>Accepted online by <strong>${esc(who)}</strong>.</p><p>You can now convert it to an invoice.</p>`
        : `<p>${reason ? `Reason: ${esc(reason)}` : "No reason was given."}</p>`
      await send(ownerEmail, `${customer?.name || "A customer"} ${verb} estimate ${est.estimate_number}`, wrap(`
        <p>${esc(customer?.name || "A customer")} ${verb} estimate <strong>${esc(est.estimate_number)}</strong> (${esc(money)}).</p>
        ${extra}
        <p><a href="${APP_BASE_URL}/estimates/${est.id}">Open the estimate in Tractbook</a></p>`))
    }

    if (action === "accept" && customer?.email) {
      await send(customer.email, `You accepted estimate ${est.estimate_number} from ${businessName}`, wrap(`
        <p>Hi ${esc(customer.name || "there")},</p>
        <p>Thank you. You accepted estimate <strong>${esc(est.estimate_number)}</strong> (${esc(money)}) from ${esc(beforeStop(businessName))}.</p>
        <p style="font-size:12px;color:#6b7280">Reply to this email to reach ${esc(beforeStop(businessName))}.</p>
        <p style="font-size:12px;color:#9ca3af">Sent with Tractbook</p>`))
    }
  } catch (e) {
    console.log("notify error:", String(e))
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  try {
    const { token, action, name, reason } = await req.json()
    if (!UUID.test(String(token || ""))) return json({ error: "Not found" }, 404)
    if (action !== "accept" && action !== "decline") return json({ error: "Unknown action" }, 400)

    const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const { data: est } = await db
      .from("estimates")
      .select("id, business_id, estimate_number, total, currency, status, due_date, customers(name, email)")
      .eq("share_token", token)
      .maybeSingle()
    if (!est || est.status === "draft") return json({ error: "Not found" }, 404)
    const customer = Array.isArray(est.customers) ? est.customers[0] : est.customers

    // Already turned into an invoice (status, or an invoice that points back at it).
    const { data: conv } = await db.from("invoices").select("id").eq("converted_from_estimate_id", est.id).limit(1)
    if (est.status === "converted" || (conv && conv.length)) {
      return json({ error: "This estimate has already been turned into an invoice." }, 400)
    }

    // Answering twice is harmless; changing your mind is a conversation with the business.
    if (est.status === "accepted") {
      return action === "accept"
        ? json({ ok: true, status: "accepted" })
        : json({ error: "You already accepted this estimate. Please contact the business to change it." }, 400)
    }
    if (est.status === "declined") {
      return action === "decline"
        ? json({ ok: true, status: "declined" })
        : json({ error: "You declined this estimate. Please contact the business if you changed your mind." }, 400)
    }

    // Valid-until has passed (the whole of that day still counts).
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" })
    if (est.due_date && String(est.due_date).slice(0, 10) < today) {
      return json({ error: `This estimate expired on ${String(est.due_date).slice(0, 10)}. Please contact the business.` }, 400)
    }

    const cleanName = String(name || "").trim().slice(0, 120)
    const cleanReason = String(reason || "").trim().slice(0, 500)
    if (action === "accept" && cleanName.length < 2) return json({ error: "Please type your full name to accept." }, 400)

    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null
    const now = new Date().toISOString()
    const patch = action === "accept"
      ? { status: "accepted", accepted_at: now, accepted_by_name: cleanName, accepted_ip: ip }
      : { status: "declined", declined_at: now, decline_reason: cleanReason || null }

    // Only moves an estimate that is still open, so two quick clicks can't both win.
    const { data: upd, error: updErr } = await db
      .from("estimates")
      .update(patch)
      .eq("id", est.id)
      .not("status", "in", "(draft,accepted,declined,converted)")
      .select("id")
    if (updErr) {
      console.log("public-estimate-action update failed:", updErr.message)
      return json({ error: "Could not save your response. Please try again, or contact the business." }, 500)
    }
    if (!upd || upd.length === 0) return json({ error: "This estimate was already answered." }, 409)

    await db.from("estimate_activity").insert({
      estimate_id: est.id,
      user_name: action === "accept" ? `${cleanName} (customer)` : "Customer",
      action: action === "accept" ? "Accepted" : "Declined",
      detail: action === "accept"
        ? `Accepted online by ${cleanName}${ip ? ` (IP ${ip})` : ""}`
        : cleanReason ? `Declined online: ${cleanReason}` : "Declined online",
    })

    await notify(db, est, customer, action, cleanName, cleanReason)
    return json({ ok: true, status: action === "accept" ? "accepted" : "declined" })
  } catch (err) {
    console.log("public-estimate-action error:", String(err))
    return json({ error: "Could not save your response. Please try again." }, 500)
  }
})
