import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from "react-plaid-link"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"

interface BankConnection {
  id: string
  institution_name: string | null
  status: string
  last_synced_at: string | null
}

interface BankAccount {
  id: string
  connection_id: string
  name: string | null
  mask: string | null
  subtype: string | null
  current_balance: number | null
  currency: string
}

const CAN_CONNECT_ROLES = ["owner", "admin"]

const STATUS_LABEL: Record<string, string> = {
  active: "Connected",
  login_required: "Sign in again",
  error: "Problem",
  disconnected: "Disconnected",
}

function money(value: number | null, currency: string) {
  if (value === null || value === undefined) return "-"
  return new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(Number(value))
}

// supabase.functions.invoke hides the server's message inside the error. Pull it out when we can.
async function readFunctionError(err: unknown, fallback: string) {
  try {
    const response = (err as { context?: Response }).context
    if (response) {
      const body = await response.json()
      if (body?.error) return String(body.error)
    }
  } catch {
    // fall through to the generic message
  }
  return fallback
}

export default function BankConnections() {
  const navigate = useNavigate()
  const acct = useAccount()

  const [connections, setConnections] = useState<BankConnection[]>([])
  const [accounts, setAccounts] = useState<BankAccount[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [linkToken, setLinkToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const businessId = acct.businessId
  const canConnect = CAN_CONNECT_ROLES.includes(acct.role)

  const loadList = useCallback(async () => {
    if (!businessId) return
    const [connRes, accRes] = await Promise.all([
      supabase
        .from("bank_connections")
        .select("id, institution_name, status, last_synced_at")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false }),
      supabase
        .from("bank_accounts")
        .select("id, connection_id, name, mask, subtype, current_balance, currency")
        .eq("business_id", businessId)
        .order("name", { ascending: true }),
    ])
    if (connRes.error || accRes.error) {
      setError("Could not load your bank connections.")
    } else {
      setConnections((connRes.data || []) as BankConnection[])
      setAccounts((accRes.data || []) as BankAccount[])
    }
    setLoadingList(false)
  }, [businessId])

  useEffect(() => {
    if (acct.loading) return
    loadList()
  }, [acct.loading, loadList])

  const onSuccess = useCallback(
    async (publicToken: string | null, metadata: PlaidLinkOnSuccessMetadata) => {
      if (!businessId || !publicToken) return
      setBusy(true)
      setError(null)
      const { error: fnError } = await supabase.functions.invoke("plaid-exchange", {
        body: {
          business_id: businessId,
          public_token: publicToken,
          institution: metadata.institution
            ? { name: metadata.institution.name, institution_id: metadata.institution.institution_id }
            : null,
        },
      })
      if (fnError) {
        setError(await readFunctionError(fnError, "The bank connected but we could not save it. Please try again."))
      } else {
        // First pull of transactions. If the bank is not ready yet, "Sync now" on the
        // Transactions screen picks it up a minute later.
        await supabase.functions.invoke("plaid-sync", { body: { business_id: businessId } })
        await loadList()
      }
      setLinkToken(null)
      setBusy(false)
    },
    [businessId, loadList]
  )

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess,
    onExit: () => {
      setLinkToken(null)
      setBusy(false)
    },
  })

  // Open Plaid's window as soon as it has the link token and is ready.
  useEffect(() => {
    if (linkToken && ready) open()
  }, [linkToken, ready, open])

  async function startConnect() {
    if (!businessId) return
    setBusy(true)
    setError(null)
    const { data, error: fnError } = await supabase.functions.invoke("plaid-link-token", {
      body: { business_id: businessId },
    })
    if (fnError || !data?.link_token) {
      setError(await readFunctionError(fnError, "Could not start the bank connection. Please try again."))
      setBusy(false)
      return
    }
    setLinkToken(data.link_token as string)
  }

  return (
    <div className="px-6 py-6 md:p-0">
      <div className="max-w-4xl">
        <button type="button" onClick={() => navigate("/accounting")} aria-label="Back" className="md:hidden w-10 h-10 -ml-2 mb-2 flex items-center justify-center">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-[26px] mb-1">Banking</h1>
            <p className="text-[14px] text-gray-500">The accounts you have connected. We only read transactions. We cannot move money.</p>
          </div>
          <div className="flex gap-3 shrink-0">
            {connections.length > 0 && (
              <button
                type="button"
                onClick={() => navigate("/banking/transactions")}
                className="h-11 px-5 rounded-full border border-[#cfcfcf] bg-white text-[14px] font-semibold"
              >
                View transactions
              </button>
            )}
            {canConnect && (
              <button
                type="button"
                onClick={startConnect}
                disabled={busy || acct.loading || !businessId}
                className="h-11 px-5 rounded-full bg-brand-blue text-white text-[14px] font-semibold disabled:opacity-50"
              >
                {busy ? "Working..." : connections.length === 0 ? "Connect a bank" : "Connect another bank"}
              </button>
            )}
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-red-600 mb-4">{error}</p>}
        {!canConnect && !acct.loading && (
          <p className="text-xs text-gray-500 mb-4">Only the business owner can connect a bank.</p>
        )}

        {loadingList ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : connections.length === 0 ? (
          <div className="rounded-2xl border border-[#e2e2e2] bg-white py-16 px-6 text-center">
            <h2 className="text-xl mb-2">Connect your bank</h2>
            <p className="text-gray-500 text-sm max-w-md mx-auto">
              Link a business account so Tractbook can see deposits and match them to your invoices.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {connections.map((c) => {
              const accts = accounts.filter((a) => a.connection_id === c.id)
              return (
                <div key={c.id} className="rounded-2xl border border-[#e2e2e2] bg-white overflow-hidden">
                  <div className="px-5 py-4 flex items-center justify-between">
                    <span className="text-[16px] font-semibold">{c.institution_name || "Bank"}</span>
                    <span className={`text-xs font-semibold ${c.status === "active" ? "text-[#2e7053]" : "text-red-600"}`}>
                      {STATUS_LABEL[c.status] || c.status}
                    </span>
                  </div>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-[#f7f7f7] text-left text-xs font-semibold text-[#545454]">
                        <th className="px-5 py-2.5">Account</th>
                        <th className="px-5 py-2.5">Type</th>
                        <th className="px-5 py-2.5 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accts.map((a) => (
                        <tr key={a.id} className="border-t border-[#e2e2e2]">
                          <td className="px-5 py-3">
                            <div className="font-medium">{a.name || "Account"}</div>
                            {a.mask && <div className="text-xs text-gray-500">ending {a.mask}</div>}
                          </td>
                          <td className="px-5 py-3 text-[#545454]">{a.subtype || "-"}</td>
                          <td className="px-5 py-3 text-right font-semibold">{money(a.current_balance, a.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
