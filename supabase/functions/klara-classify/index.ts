import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// Klara the bookkeeper: suggests an account for each unmatched bank transaction.
// She only writes suggestions. A person approves each one, which creates a DRAFT journal entry.
//
// The constants and the two small functions below mirror src/lib/klara.ts. Change both together.
const AI_MAX_CONFIDENCE = 0.89
const HISTORY_MIN_APPROVALS = 2
const HISTORY_CONFIDENCE = 0.96
const BATCH_LIMIT = 40

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } })
}

function normalizeMerchant(name: string | null | undefined): string {
  return (name || "")
    .toLowerCase()
    .replace(/[0-9]+/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 3)
    .join(" ")
}

function aiConfidence(claimed: number, moneyIn: boolean, type: string): number {
  let c = Number.isFinite(claimed) ? Math.min(Math.max(claimed, 0), AI_MAX_CONFIDENCE) : 0
  const wrongWay = moneyIn ? type === "expense" || type === "cogs" : type === "income"
  if (wrongWay) c = Math.min(c, 0.6)
  return Math.round(c * 1000) / 1000
}

function historyAccount(counts: Record<string, number> | undefined): string | null {
  if (!counts) return null
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return null
  const [top, topCount] = entries[0]
  const rest = entries.slice(1).reduce((s, [, n]) => s + n, 0)
  return topCount >= HISTORY_MIN_APPROVALS && topCount > rest ? top : null
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })

  try {
    const { business_id } = await req.json()
    if (!business_id) return json({ error: "business_id is required" }, 400)

    const authHeader = req.headers.get("Authorization")
    if (!authHeader) return json({ error: "Missing authorization" }, 401)

    // 1. Who is asking? Use their own token, and let the database decide if they may change the books.
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: allowed, error: allowErr } = await userClient.rpc("can_work_books", { p_business_id: business_id })
    if (allowErr || allowed !== true) return json({ error: "Only the business owner or an accountant can run Klara." }, 403)

    // 2. From here on, work with the service role (suggestions are written by the backend only).
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)

    const { data: enabled } = await db
      .from("agent_settings").select("enabled").eq("business_id", business_id).eq("agent_key", "bookkeeper").maybeSingle()
    if (!enabled?.enabled) return json({ error: "Klara is switched off. Turn her on first." }, 400)

    const { data: accounts } = await db
      .from("chart_of_accounts").select("id, code, name, description, account_type")
      .eq("business_id", business_id).eq("is_active", true).order("code")
    if (!accounts || accounts.length === 0) return json({ error: "Set up your chart of accounts first." }, 400)
    const byCode = new Map(accounts.map((a) => [a.code, a]))
    const byId = new Map(accounts.map((a) => [a.id, a]))
    const fallbackIn = byCode.get("4990") || null
    const fallbackOut = byCode.get("6990") || null

    // 3. Transactions that have no suggestion yet.
    const { data: existing } = await db.from("transaction_suggestions").select("bank_transaction_id").eq("business_id", business_id)
    const done = new Set((existing || []).map((r) => r.bank_transaction_id))
    const { data: candidates } = await db
      .from("bank_transactions")
      .select("id, name, merchant_name, amount, posted_date, bank_account_id")
      .eq("business_id", business_id).eq("match_status", "unmatched").eq("pending", false)
      .order("posted_date", { ascending: false }).limit(300)
    const txns = (candidates || []).filter((t) => !done.has(t.id)).slice(0, BATCH_LIMIT)
    if (txns.length === 0) return json({ created: 0, from_history: 0, from_ai: 0, message: "Nothing new to review." })

    // Context for Klara: which account each transaction sits on, and what the business does.
    const bankIds = [...new Set(txns.map((t) => t.bank_account_id))]
    const { data: bankRows } = await db.from("bank_accounts").select("id, name, type, subtype").in("id", bankIds)
    const bankById = new Map((bankRows || []).map((b) => [b.id, b]))
    const { data: biz } = await db.from("businesses").select("industry").eq("id", business_id).maybeSingle()

    // 4. What this business has already approved, per merchant.
    const { data: approved } = await db
      .from("transaction_suggestions")
      .select("account_id, bank_transactions(name, merchant_name)")
      .eq("business_id", business_id).eq("status", "approved").not("account_id", "is", null)
      .order("decided_at", { ascending: false }).limit(1000)
    const history = new Map<string, Record<string, number>>()
    for (const row of (approved || []) as any[]) {
      const key = normalizeMerchant(row.bank_transactions?.merchant_name || row.bank_transactions?.name)
      if (!key || !row.account_id) continue
      const counts = history.get(key) || {}
      counts[row.account_id] = (counts[row.account_id] || 0) + 1
      history.set(key, counts)
    }

    const rows: any[] = []
    const needAi: typeof txns = []
    for (const t of txns) {
      const acct = historyAccount(history.get(normalizeMerchant(t.merchant_name || t.name)))
      if (acct && byId.has(acct)) {
        rows.push({
          business_id, bank_transaction_id: t.id, account_id: acct, confidence: HISTORY_CONFIDENCE, source: "history",
          reason: `You have approved this merchant for ${byId.get(acct)!.name} ${HISTORY_MIN_APPROVALS} or more times.`,
        })
      } else {
        needAi.push(t)
      }
    }

    // 5. Ask Claude about the rest, in one batch.
    if (needAi.length > 0) {
      const chart = accounts.map((a) => `${a.code} | ${a.name} | ${a.account_type}${a.description ? " | " + a.description : ""}`).join("\n")
      const list = needAi
        .map((t, i) => {
          const b = bankById.get(t.bank_account_id)
          const where = b ? `${b.name || "account"} (${b.subtype || b.type || "bank"})` : "bank account"
          return `${i} | ${t.merchant_name || t.name || "unknown"} | ${Number(t.amount) > 0 ? "money in" : "money out"} | ${Math.abs(Number(t.amount)).toFixed(2)} | on: ${where}`
        })
        .join("\n")
      const prompt = `You are a bookkeeper for a small Canadian business${biz?.industry ? " in the " + biz.industry + " industry" : ""}. For each bank transaction, choose the single best account from the chart of accounts.

Chart of accounts (code | name | type | description):
${chart}

Transactions (index | merchant | direction | amount | the account it appears on):
${list}

Rules:
- Use ONLY account codes from the chart above.
- Money out is usually an Expense or Cost of goods sold. Money in from a named customer or payment processor is Income.
- An e-transfer received from an individual, with no invoice number in the description, is most often money an owner put into the business, not revenue. Choose Due to Shareholder with low confidence. Customer revenue is recorded from invoices, so never guess a revenue account for an unexplained e-transfer.
- A transfer to or from another account by number (for example "TFR-TO 1234567" or "TFR-FR 1234567"), or an outgoing e-transfer to an individual, is usually money moving to or from an owner's other account. Choose Due to Shareholder with low confidence. "TFR-TO C/C" is a credit card payment, and "TFR-FR C/C" is a cash advance from the card: both are Credit Card Payable.
- An outgoing payment to an accountant or tax preparer (words like TAX, TAXS, accountant) is Professional Fees, if the chart has it, otherwise Uncategorized Expense. It is not Income Tax Payable unless it is a payment to the CRA.
- If you cannot tell, use the Uncategorized account and give a low confidence.
- Payments to a credit card or loan, and moves between the business's own accounts, are not expenses. Choose the matching balance sheet account (for example Credit Card Payable, Loans Payable, Savings Account or Chequing Account).
- confidence is a number from 0 to 1 for how sure you are. Calibrate it: a well-known merchant with an obvious category (Uber, Starbucks, Google, Shopify) is 0.80 to 0.89. A plausible but ambiguous merchant is 0.50 to 0.79. A guess, or a merchant you do not recognise, is below 0.50.
- reason is one short sentence a bookkeeper would write.

Respond with ONLY a JSON array, nothing else, in this exact format:
[{"i": 0, "code": "6020", "confidence": 0.8, "reason": "Software subscription"}]`

      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model: "claude-sonnet-5", max_tokens: 8000, messages: [{ role: "user", content: prompt }] }),
      })
      const data = await res.json().catch(() => null)
      // If the AI step fails, say so and save nothing. Never fill the queue with empty guesses.
      if (!res.ok || data?.error || !data?.content) {
        const why = data?.error?.message || `status ${res.status}`
        return json({ error: `Klara's AI step failed: ${why}` }, 502)
      }
      // The reply can hold several blocks (thinking, text). Use every text block.
      const blocks: { type?: string; text?: string }[] = Array.isArray(data.content) ? data.content : []
      const raw: string = blocks.filter((b) => b?.type === "text").map((b) => b.text || "").join("\n")
      const start = raw.indexOf("[")
      const end = raw.lastIndexOf("]")
      let parsed: { i: number; code: string; confidence: number; reason?: string }[] = []
      try {
        parsed = start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) : []
      } catch {
        parsed = []
      }
      if (!Array.isArray(parsed) || parsed.length === 0) {
        const seen = blocks.map((b) => b?.type || "?").join(",") || "none"
        return json({ error: `Klara's answer could not be read (stop: ${data.stop_reason || "?"}, blocks: ${seen}): ${raw.slice(0, 160)}` }, 502)
      }
      const answers = new Map(parsed.map((p) => [p.i, p]))

      needAi.forEach((t, i) => {
        const moneyIn = Number(t.amount) > 0
        const a = answers.get(i)
        const picked = a ? byCode.get(String(a.code)) : null
        if (picked) {
          rows.push({
            business_id, bank_transaction_id: t.id, account_id: picked.id,
            confidence: aiConfidence(Number(a!.confidence), moneyIn, picked.account_type), source: "ai",
            reason: (a!.reason || "Suggested by Klara").slice(0, 200),
          })
        } else {
          const fb = moneyIn ? fallbackIn : fallbackOut
          rows.push({
            business_id, bank_transaction_id: t.id, account_id: fb ? fb.id : null, confidence: 0.3, source: "ai",
            reason: "Klara could not tell what this is. Please choose the account.",
          })
        }
      })
    }

    const { error: insErr } = await db
      .from("transaction_suggestions").upsert(rows, { onConflict: "bank_transaction_id", ignoreDuplicates: true })
    if (insErr) return json({ error: insErr.message }, 500)

    await db.from("bank_transactions").update({ match_status: "suggested" }).in("id", rows.map((r) => r.bank_transaction_id))

    const fromHistory = rows.filter((r) => r.source === "history").length
    return json({ created: rows.length, from_history: fromHistory, from_ai: rows.length - fromHistory })
  } catch (err) {
    return json({ error: String(err) }, 500)
  }
})
