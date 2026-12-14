import { useEffect, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { EMPTY_CUSTOMER, fromRow, suggestedName, toRow, type CustomerValues } from "../../lib/customerForm"
import CustomerForm from "./CustomerForm"
import { useReadOnly } from "../../hooks/useReadOnly"

export default function CustomerDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const readOnly = useReadOnly()

  const [loading, setLoading] = useState(true)
  // null: the name follows the contact details; text: the name is kept as it is
  const [typedName, setTypedName] = useState<string | null>(null)
  const [values, setValues] = useState<CustomerValues>(EMPTY_CUSTOMER)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const name = typedName ?? suggestedName(values)
  const canSubmit = name.trim().length > 0 && !saving

  useEffect(() => {
    loadCustomer()
  }, [id])

  async function loadCustomer() {
    if (!id) return
    setLoading(true)
    setError(null)

    const { data, error: fetchError } = await supabase
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle()

    if (fetchError || !data) {
      setError(fetchError?.message || "Customer not found.")
      setLoading(false)
      return
    }

    const saved = fromRow(data)
    setValues(saved)
    // Opening a customer must never rename them
    setTypedName(data.name && data.name !== suggestedName(saved) ? data.name : null)

    setLoading(false)
  }

  async function handleSave() {
    if (!canSubmit || !id) return
    setSaving(true)
    setError(null)

    const { error: updateError } = await supabase.from("customers").update(toRow(name, values)).eq("id", id)

    setSaving(false)

    if (updateError) {
      setError(updateError.message)
      return
    }

    navigate("/customers")
  }

  async function handleDelete() {
    if (!id) return
    if (!confirm(`Delete ${name}? This cannot be undone.`)) return
    setDeleting(true)
    setError(null)

    const { error: deleteError } = await supabase.from("customers").delete().eq("id", id)
    setDeleting(false)

    if (deleteError) {
      if (deleteError.message.toLowerCase().includes("foreign key") || deleteError.code === "23503") {
        setError(
          `Can't delete ${name} — they have estimates or invoices linked. Remove those first, or we can add an "archive" option instead if you'd rather keep the history.`
        )
      } else {
        setError(deleteError.message)
      }
      return
    }

    navigate("/customers")
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-gray-500 text-sm">Loading customer...</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col px-6 py-6 max-w-sm mx-auto overflow-x-hidden">
      <div className="flex items-center justify-between mb-6">
        <button onClick={() => navigate("/customers")} aria-label="Close" className="text-2xl text-gray-500">
          &times;
        </button>
        <h1 className="text-lg font-bold">Customer details</h1>
        <span aria-hidden className="w-4" />
      </div>

      <label className="block text-sm font-medium mb-1">Customer</label>
      <input
        type="text"
        value={name}
        onChange={(e) => setTypedName(e.target.value)}
        placeholder="Person or company name"
        maxLength={150}
        className="w-full border border-gray-300 rounded-lg px-4 py-3 outline-none focus:border-blue-600 mb-1"
      />
      <p className="text-right text-xs text-gray-400 mb-6">{name.length}/150</p>

      <CustomerForm values={values} onChange={(change) => setValues((prev) => ({ ...prev, ...change }))} />

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      {!readOnly && <>
        <button
          onClick={handleSave}
          disabled={!canSubmit}
          className="w-full mb-3 btn-glass btn-glass-primary"
        >
          {saving ? "Saving..." : "Save"}
        </button>

        <button
          onClick={handleDelete}
          disabled={deleting}
          className="w-full text-red-600 text-sm font-semibold py-2"
        >
          {deleting ? "Deleting..." : "Delete customer"}
        </button>
      </>}
    </div>
  )
}





