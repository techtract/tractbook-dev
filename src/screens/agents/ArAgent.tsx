import { Fragment, useCallback, useEffect, useState } from "react"
import { supabase } from "../../lib/supabase"
import { StatusPill, TH, TD } from "../../components/ui/TableBits"
import { formatMoney, toCents } from "../../lib/ledger"
import { TIER_LABEL, tierFor } from "../../lib/klara"

interface Reminder {
  id: string
  stage: "upcoming" | "gentle" | "firm" | "final"
  subject: string
  body: string
  invoices: { invoice_number: string; total: number; due_date: string | null; customers: { name: string | null; email: string | null } | null } | null
}

interface Match {
  id: string
  confidence: number
  reason: string
  invoices: { invoice_number: string; total: number; customers: { name: string | null } | null } | null
  bank_transactions: { posted_date: string; name: string | null; merchant_name: string | null; amount: number } | null
}

const STAGE_LABEL = { upcoming: "Due soon", gentle: "Past due", firm: "Overdue", final: "Final notice" } as const
const STAGE_TONE = { upcoming: "neutral", gentle: "warn", firm: "danger", final: "danger" } as const
const TIER_TONE = { high: "success", medium: "warn", low: "danger" } as const

export function useAr(businessId: string | null, canEdit: boolean) {
  const [enabled, setEnabled] = useState(false)
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [matches, setMatches] = useState<Match[]>([])
  const [sentCount, setSentCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!businessId) return
    const [s, r, m, c] = await Promise.all([
      supabase.from("agent_settings").select("enabled").eq("business_id", businessId).eq("agent_key", "ar").maybeSingle(),
      supabase.from("ar_reminders")
        .select("id, stage, subject, body, invoices(invoice_number, total, due_date, customers(name, email))")
        .eq("business_id", businessId).eq("status", "pending").order("created_at", { ascending: false }).limit(200),
      supabase.from("ar_matches")
        .select("id, confidence, reason, invoices(invoice_number, total, customers(name)), bank_transactions(posted_date, name, merchant_name, amount)")
        .eq("business_id", businessId).eq("status", "pending").order("confidence", { ascending: false }).limit(200),
      supabase.from("ar_reminders").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "sent"),
    ])
    if (r.error || m.error) setError("Could not load the AR agent. Run the AR SQL file first.")
    else {
      setError(null)
      setEnabled(!!s.data?.enabled)
      setReminders((r.data || []) as unknown as Reminder[])
      setMatches(((m.data || []) as unknown as Match[]).map((x) => ({ ...x, confidence: Number(x.confidence) })))
      setSentCount(c.count || 0)
    }
    setLoading(false)
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function rpc(name: string, args: Record<string, unknown>) {
    const { error: e } = await supabase.rpc(name, args)
    if (e) {
      setError(e.message)
      return false
    }
    setError(null)
    return true
  }

  async function toggle() {
    if (!businessId || !canEdit) return
    setBusy(true)
    if (await rpc("set_agent_enabled", { p_business_id: businessId, p_agent: "ar", p_enabled: !enabled })) setEnabled(!enabled)
    setBusy(false)
  }

  async function scan() {
    if (!businessId) return
    setBusy(true)
    setNote(null)
    const { data, error: e } = await supabase.functions.invoke("ar-agent", { body: { action: "scan", business_id: businessId } })
    if (e || data?.error) {
      let msg = data?.error || e?.message || "Could not run the AR agent."
      const ctx = (e as unknown as { context?: Response } | null)?.context
      if (ctx && typeof ctx.json === "function") msg = (await ctx.json().catch(() => null))?.error || msg
      setError(msg)
    } else {
      setError(null)
      const bits = [`${data.open_invoices} unpaid invoice${data.open_invoices === 1 ? "" : "s"}`, `${data.reminders} new reminder${data.reminders === 1 ? "" : "s"}`, `${data.matches} payment match${data.matches === 1 ? "" : "es"}`]
      setNote(`Checked ${bits.join(", ")}.${data.no_email ? ` ${data.no_email} skipped because the customer has no email.` : ""}`)
      await load()
    }
    setBusy(false)
  }

  async function send(id: string) {
    setBusy(true)
    const { data, error: e } = await supabase.functions.invoke("ar-agent", { body: { action: "send", reminder_id: id } })
    if (e || data?.error) {
      let msg = data?.error || e?.message || "Could not send."
      const ctx = (e as unknown as { context?: Response } | null)?.context
      if (ctx && typeof ctx.json === "function") msg = (await ctx.json().catch(() => null))?.error || msg
      setError(msg)
    } else {
      setError(null)
      setNote(`Reminder sent to ${data.to}.`)
    }
    await load()
    setBusy(false)
  }

  async function act(name: string, id: string, arg: string) {
    setBusy(true)
    if (await rpc(name, { [arg]: id })) await load()
    setBusy(false)
  }

  return { enabled, reminders, matches, sentCount, loading, busy, error, note, toggle, scan, send, act }
}

export type ArState = ReturnType<typeof useAr>

export function ArCard({ ar, canEdit, selected, onSelect }: { ar: ArState; canEdit: boolean; selected: boolean; onSelect: () => void }) {
  return (
    <div onClick={onSelect} className={`cursor-pointer rounded-2xl bg-white p-5 flex flex-col gap-3 min-h-[150px] ${selected ? "border-2 border-brand-blue" : "border border-gray-200"}`}>
      <div className="flex items-center justify-between">
        <span className="text-[16px] font-semibold">AR agent</span>
        <StatusPill tone={ar.enabled ? "success" : "neutral"}>{ar.enabled ? "On" : "Off"}</StatusPill>
      </div>
      <p className="text-[13px] text-gray-500">Follows up on unpaid invoices and matches payments when they arrive.</p>
      <div className="mt-auto flex items-center justify-between text-[13px]">
        <span className="text-gray-600">{ar.reminders.length + ar.matches.length} waiting · {ar.sentCount} sent</span>
        {canEdit && (
          <button type="button" onClick={(e) => { e.stopPropagation(); ar.toggle() }} disabled={ar.busy || ar.loading} className="font-semibold text-brand-blue disabled:opacity-50">
            {ar.enabled ? "Turn off" : "Turn on"}
          </button>
        )}
      </div>
    </div>
  )
}

export function ArQueue({ ar, canEdit }: { ar: ArState; canEdit: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-[20px]">AR agent: waiting for you</h2>
          <p className="text-[13px] text-gray-500">Reminders go out only after you approve them. Payment matches are recorded on the invoice only after you approve them.</p>
        </div>
        {canEdit && (
          <button type="button" onClick={ar.scan} disabled={ar.busy || !ar.enabled} className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-40">
            {ar.busy ? "Working..." : "Check invoices"}
          </button>
        )}
      </div>

      {ar.error && <p role="alert" className="text-sm text-red-600 mb-3">{ar.error}</p>}
      {ar.note && <p className="text-sm text-brand-success-dark mb-3">{ar.note}</p>}
      {canEdit && !ar.enabled && !ar.loading && <p className="text-[13px] text-gray-500 mb-3">The AR agent is off. Turn it on, then press Check invoices.</p>}

      <h3 className="text-[15px] font-semibold mb-2">Payments to match ({ar.matches.length})</h3>
      {ar.matches.length === 0 ? (
        <p className="text-[13px] text-gray-500 mb-6">No bank deposits look like invoice payments right now.</p>
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto mb-6">
          <table className="w-full min-w-[780px]">
            <thead>
              <tr>
                <th className={`${TH} w-28`}>Date</th>
                <th className={TH}>Deposit</th>
                <th className={TH}>Invoice</th>
                <th className={`${TH} text-right w-32`}>Amount</th>
                <th className={`${TH} w-28`}>Match</th>
                <th className={`${TH} w-44`} />
              </tr>
            </thead>
            <tbody>
              {ar.matches.map((m) => {
                const tier = tierFor(m.confidence)
                return (
                  <tr key={m.id} className="border-t border-gray-200 align-top">
                    <td className={TD}>{m.bank_transactions?.posted_date}</td>
                    <td className={TD}>
                      <div className="font-medium">{m.bank_transactions?.merchant_name || m.bank_transactions?.name}</div>
                      <div className="text-[12px] text-gray-500">{m.reason}</div>
                    </td>
                    <td className={TD}>
                      <div className="font-medium">{m.invoices?.invoice_number}</div>
                      <div className="text-[12px] text-gray-500">{m.invoices?.customers?.name} · {formatMoney(toCents(m.invoices?.total))}</div>
                    </td>
                    <td className={`${TD} text-right font-semibold text-brand-success-dark`}>{formatMoney(toCents(m.bank_transactions?.amount))}</td>
                    <td className={TD}><StatusPill tone={TIER_TONE[tier]}>{TIER_LABEL[tier]}</StatusPill></td>
                    <td className={`${TD} text-right whitespace-nowrap`}>
                      {canEdit && (
                        <>
                          <button type="button" onClick={() => ar.act("approve_ar_match", m.id, "p_match_id")} disabled={ar.busy} className="h-9 px-4 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-40">Record payment</button>
                          <button type="button" onClick={() => ar.act("reject_ar_match", m.id, "p_match_id")} disabled={ar.busy} className="h-9 px-3 text-[13px] font-semibold text-gray-600 disabled:opacity-50">Not a match</button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="text-[15px] font-semibold mb-2">Reminders to send ({ar.reminders.length})</h3>
      {ar.reminders.length === 0 ? (
        <p className="text-[13px] text-gray-500">No reminders waiting. Invoices are reminded 3 days before the due date, then when past due, and at most once a week.</p>
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
          <table className="w-full min-w-[780px]">
            <thead>
              <tr>
                <th className={TH}>Invoice</th>
                <th className={TH}>Customer</th>
                <th className={`${TH} text-right w-32`}>Amount</th>
                <th className={`${TH} w-32`}>Stage</th>
                <th className={`${TH} w-52`} />
              </tr>
            </thead>
            <tbody>
              {ar.reminders.map((r) => (
                <Fragment key={r.id}>
                  <tr className="border-t border-gray-200 align-top">
                    <td className={TD}>
                      <div className="font-medium">{r.invoices?.invoice_number}</div>
                      <div className="text-[12px] text-gray-500">Due {r.invoices?.due_date}</div>
                    </td>
                    <td className={TD}>
                      <div>{r.invoices?.customers?.name}</div>
                      <div className="text-[12px] text-gray-500">{r.invoices?.customers?.email}</div>
                    </td>
                    <td className={`${TD} text-right font-semibold`}>{formatMoney(toCents(r.invoices?.total))}</td>
                    <td className={TD}><StatusPill tone={STAGE_TONE[r.stage]}>{STAGE_LABEL[r.stage]}</StatusPill></td>
                    <td className={`${TD} text-right whitespace-nowrap`}>
                      <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="h-9 px-3 text-[13px] font-semibold text-brand-blue">{open === r.id ? "Hide" : "Preview"}</button>
                      {canEdit && (
                        <>
                          <button type="button" onClick={() => ar.send(r.id)} disabled={ar.busy} className="h-9 px-4 rounded-full bg-brand-blue text-white text-[13px] font-semibold disabled:opacity-40">Send</button>
                          <button type="button" onClick={() => ar.act("skip_ar_reminder", r.id, "p_reminder_id")} disabled={ar.busy} className="h-9 px-3 text-[13px] font-semibold text-gray-600 disabled:opacity-50">Skip</button>
                        </>
                      )}
                    </td>
                  </tr>
                  {open === r.id && (
                    <tr className="bg-gray-50">
                      <td colSpan={5} className="px-4 py-3 text-[13px]">
                        <div className="font-semibold mb-1">{r.subject}</div>
                        <div className="whitespace-pre-line text-gray-700">{r.body}</div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
