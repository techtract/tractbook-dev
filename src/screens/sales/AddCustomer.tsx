import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { supabase } from "../../lib/supabase"
import { EMPTY_CUSTOMER, suggestedName, toRow, type CustomerValues } from "../../lib/customerForm"
import CustomerForm from "./CustomerForm"

export default function AddCustomer() {
  const navigate = useNavigate()
  const [typedName, setTypedName] = useState<string | null>(null)
  const [values, setValues] = useState<CustomerValues>(EMPTY_CUSTOMER)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Filled from the contact details until the user types a name
  const name = typedName ?? suggestedName(values)
  const canSubmit = name.trim().length > 0 && !saving

  async function handleSave() {
    if (!canSubmit) return
    setSaving(true)
    setError(null)

    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) {
      setError("You must be signed in to add a customer.")
      setSaving(false)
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
      setSaving(false)
      return
    }

    const { error: insertError } = await supabase.from("customers").insert({
      business_id: membership.business_id,
      ...toRow(name, values),
      created_by: userData.user.id,
    })

    setSaving(false)

    if (insertError) {
      setError(insertError.message)
      return
    }

    navigate("/customers")
  }

  return (
    <div className="min-h-screen flex flex-col px-6 py-6 max-w-sm mx-auto overflow-x-hidden">
      <div className="flex items-center justify-between mb-6">
        <button onClick={() => navigate(-1)} aria-label="Close" className="text-2xl text-gray-500">
          &times;
        </button>
        <h1 className="text-lg font-bold">Add customer</h1>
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
      <p className="text-right text-xs text-gray-400 mb-2">{name.length}/150</p>
      {typedName === null && name && (
        <p className="text-xs text-gray-400 mb-4">
          Auto-filled from the details below — tap to edit directly.
        </p>
      )}
      {(typedName !== null || !name) && <div className="mb-4" />}

      <CustomerForm values={values} onChange={(change) => setValues((prev) => ({ ...prev, ...change }))} />

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      <button
        onClick={handleSave}
        disabled={!canSubmit}
        className="w-full btn-glass btn-glass-primary"
      >
        {saving ? "Saving..." : "Save"}
      </button>
    </div>
  )
}
