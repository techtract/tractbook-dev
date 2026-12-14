import { useReadOnly } from "../../hooks/useReadOnly"
import AppHeader from "../../components/AppHeader"
import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import BottomNav from "../../components/BottomNav"
import { PAGE_SIZE, Pager, ROW, TABLE_WRAP, TD, TH, paginate } from "../../components/ui/TableBits"

interface Customer {
  id: string
  name: string
  email: string | null
  phone: string | null
}

const SEARCH_FROM = 5

export default function CustomersList() {
  const navigate = useNavigate()
  const readOnly = useReadOnly()
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  useEffect(() => {
    loadCustomers()
  }, [])

  async function loadCustomers() {
    setLoading(true)
    setError(null)

    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) {
      setError("You must be signed in to view customers.")
      setLoading(false)
      return
    }

    const { data: membership } = await supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle()

    if (!membership) {
      setError("No business found for this account.")
      setLoading(false)
      return
    }

    const { data, error: fetchError } = await supabase
      .from("customers")
      .select("id, name, email, phone")
      .eq("business_id", membership.business_id)
      .order("name")

    if (fetchError) {
      setError(fetchError.message)
      setLoading(false)
      return
    }

    setCustomers(data || [])
    setLoading(false)
  }

  const filtered = customers.filter((c) =>
    c.name.toLowerCase().includes(search.toLowerCase())
  )
  // Nothing to search yet: point a new user at the one thing to do
  const noCustomersYet = !loading && !error && customers.length === 0
  // A short list needs no search box
  const showSearch = customers.length > SEARCH_FROM

  return (
    <div className="h-screen glass-screen flex flex-col max-w-sm tb-wide mx-auto overflow-hidden">
      <div className="flex-1 overflow-y-auto px-6 pt-6 pb-28">
      <AppHeader />

      {/* Phones only: from tablet width up the left menu has these links */}
      <div className="flex gap-1 mb-4 border-b border-gray-200 md:hidden">
        <button
          onClick={() => navigate("/estimates")}
          className="flex-1 text-center py-2 text-sm font-semibold text-gray-500"
        >
          Estimates
        </button>
        <button
          onClick={() => navigate("/invoices")}
          className="flex-1 text-center py-2 text-sm font-semibold text-gray-500"
        >
          Invoices
        </button>
        <button className="flex-1 text-center py-2 text-sm font-semibold text-blue-700 border-b-2 border-blue-700">
          Customers
        </button>
        <button
          onClick={() => navigate("/business")}
          className="flex-1 text-center py-2 text-sm font-semibold text-gray-500"
        >
          Business
        </button>
      </div>

      {!noCustomersYet && (
        <>
        <div className="md:flex md:items-center md:justify-between md:gap-4 md:mb-5">
        <div className="mb-4 md:mb-0">
          <h1 className="text-[22px] font-bold md:text-[28px]">Let's work with your customers</h1>
          <p className="text-sm text-body">Send an estimate or invoice, and get paid.</p>
        </div>

        {!readOnly && <div className="flex gap-2 mb-5 md:mb-0">
          <button
            onClick={() => navigate("/coming-soon/import-customers")}
            className="flex-1 btn-glass btn-glass-secondary min-h-11 md:flex-none md:px-6 md:bg-white md:border-gray-200"
          >
            Import CSV
          </button>
          <button
            onClick={() => navigate("/customers/new")}
            className="flex-1 btn-glass btn-glass-primary min-h-11 md:flex-none md:px-6"
          >
            + Add customer
          </button>
        </div>}
        </div>
        {showSearch && (
          <input
            type="text"
            aria-label="Search customers"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0) }}
            placeholder="Search customers..."
            className="w-full md:max-w-md border border-gray-300 rounded-lg px-4 py-2.5 text-sm outline-none focus:border-blue-600 mb-4"
          />
        )}
        </>
      )}

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      {loading ? (
        <p className="text-gray-500 text-sm">Loading customers...</p>
      ) : noCustomersYet ? (
        <div className="mx-auto max-w-md py-16 text-center">
          <p className="mb-2 text-lg font-bold text-ink">Add your first customer</p>
          <p className="mb-5 text-sm text-body">You need a customer before you can create an estimate or invoice.</p>
          <button onClick={() => navigate("/customers/new")} className="btn-glass btn-glass-primary min-h-11 px-8">
            + Add your first customer
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-gray-500 text-sm">No customers match your search.</p>
        </div>
      ) : (
        <>
        <div className={TABLE_WRAP}>
          <table className="w-full">
            <thead>
              <tr>
                <th className={TH}>Name</th>
                <th className={TH}>Email</th>
                <th className={TH}>Phone</th>
                <th className={`${TH} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {paginate(filtered, page, PAGE_SIZE).map((c) => (
                <tr key={c.id} onClick={() => navigate(`/customers/${c.id}`)} className={ROW}>
                  <td className={`${TD} font-semibold`}>{c.name}</td>
                  <td className={`${TD} text-gray-600`}>{c.email || "-"}</td>
                  <td className={`${TD} text-gray-600 whitespace-nowrap`}>{c.phone || "-"}</td>
                  <td className={`${TD} text-right`}><span className="text-[13px] font-semibold text-blue-700">View / Edit</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
        <div className="space-y-2 md:hidden">
          {filtered.map((c) => (
            <div
              key={c.id}
              onClick={() => navigate(`/customers/${c.id}`)}
              className="border border-gray-200 rounded-lg px-4 py-3 flex flex-col cursor-pointer hover:border-blue-300"
            >
              <span className="font-semibold text-gray-900 text-sm">{c.name}</span>
              {c.email && <span className="text-gray-500 text-xs">{c.email}</span>}
            </div>
          ))}
        </div>
        </>
      )}
      </div>
      <BottomNav active="sales" />
    </div>
  )
}









