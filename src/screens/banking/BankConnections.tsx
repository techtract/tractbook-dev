import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from "react-plaid-link"
import { supabase } from "../../lib/supabase"
import { useAccount } from "../../hooks/useAccount"

interface BankConnection {
  id: string
  provider: string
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
  const [selected, setSelected] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)

  const businessId = acct.businessId
  const selectedConn = connections.find((c) => c.id === selected) || null
  const canConnect = CAN_CONNECT_ROLES.includes(acct.role)

  const loadList = useCallback(async () => {
    if (!businessId) return
    const [connRes, accRes] = await Promise.all([
      supabase
        .from("bank_connections")
        .select("id, provider, institution_name, status, last_synced_at")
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

  async function removeConnection(id: string) {
    setRemoveBusy(true)
    setError(null)
    const { error: rpcError } = await supabase.rpc("remove_bank_connection", { p_connection_id: id })
    if (rpcError) {
      setError(rpcError.message)
    } else {
      setSelected(null)
      setRemoving(null)
      await loadList()
    }
    setRemoveBusy(false)
  }

  return (
    <div className="px-6 py-6 md:p-0">
      <div className="max-w-6xl">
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
                onClick={() => navigate("/banking/imports")}
                className="h-11 px-5 rounded-full border border-[#cfcfcf] bg-white text-[14px] font-semibold"
              >
                Import history
              </button>
            )}
            {canConnect && (
              <button
                type="button"
                onClick={() => navigate("/banking/import")}
                className="h-11 px-5 rounded-full border border-[#cfcfcf] bg-white text-[14px] font-semibold"
              >
                Import a statement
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
          <div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 mb-6">
              {connections.map((c) => {
                const accts = accounts.filter((a) => a.connection_id === c.id)
                const open = selected === c.id
                const ok = c.status === "active"
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelected(open ? null : c.id)}
                    aria-pressed={open}
                    className={`text-left rounded-2xl border bg-white p-5 border-t-4 transition-shadow hover:shadow-md ${
                      open ? "border-brand-blue border-t-brand-blue shadow-md" : ok ? "border-gray-200 border-t-brand-success" : "border-gray-200 border-t-[#bb433e]"
                    }`}
                  >
                    <div className="flex items-center gap-3 mb-4">
                      <span className="w-11 h-11 rounded-xl bg-brand-blue/10 text-brand-blue text-[18px] font-bold flex items-center justify-center">
                        {(c.institution_name || "B").charAt(0).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[16px] font-semibold truncate">{c.institution_name || "Bank"}</div>
                        <div className={`text-xs font-semibold ${ok ? "text-[#2e7053]" : "text-red-600"}`}>{STATUS_LABEL[c.status] || c.status}</div>
                      </div>
                    </div>
                    <div className="flex justify-between text-[13px] text-gray-600">
                      <span>{accts.length} account{accts.length === 1 ? "" : "s"}</span>
                      <span>{c.provider === "manual" ? "Statement import" : c.last_synced_at ? `Synced ${new Date(c.last_synced_at).toLocaleDateString("en-CA")}` : "Not synced yet"}</span>
                    </div>
                    <div className="mt-3 text-[13px] font-semibold text-brand-blue">{open ? "Hide accounts" : "View accounts"}</div>
                  </button>
                )
              })}
            </div>

            {selectedConn && (
              <div className="rounded-2xl border border-[#e2e2e2] bg-white overflow-hidden">
                <div className="px-5 py-4 border-b border-[#e2e2e2] flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[16px] font-semibold">{selectedConn.institution_name || "Bank"} accounts</span>
                  {canConnect && (removing === selectedConn.id ? (
                    <span className="flex flex-wrap items-center gap-3 text-[13px]">
                      <span className="text-gray-700">
                        Remove this bank and its transactions from Tractbook? Posted entries in your books are not touched.
                      </span>
                      <button
                        type="button"
                        onClick={() => removeConnection(selectedConn.id)}
                        disabled={removeBusy}
                        className="h-9 px-4 rounded-full bg-[#BB433E] text-white font-semibold disabled:opacity-50"
                      >
                        {removeBusy ? "Removing..." : "Yes, remove"}
                      </button>
                      <button type="button" onClick={() => setRemoving(null)} disabled={removeBusy} className="h-9 px-3 font-semibold text-gray-600">Cancel</button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRemoving(selectedConn.id)}
                      className="h-9 px-4 rounded-full border border-[#BB433E] text-[#BB433E] text-[13px] font-semibold"
                    >
                      Remove this bank
                    </button>
                  ))}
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
                    {accounts.filter((a) => a.connection_id === selectedConn.id).map((a) => (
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
            )}
          </div>
        )}
      </div>
    </div>
  )
}
