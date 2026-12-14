import { useEffect, useState, useRef } from "react"
import { useNavigate, useParams, useLocation } from "react-router-dom"
import { supabase } from "../../lib/supabase"

interface Customer {
  id: string
  name: string
}

interface LineItem {
  id: string
  itemName: string
  description: string
  quantity: string
  unitPrice: string
  taxOption: string
  customTaxRate: string
  sourceExpenseId?: string
}

const TERMS_DAYS: Record<string, number> = {
  "Net 7": 7,
  "Net 15": 15,
  "Net 30": 30,
  "Net 60": 60,
}

const CANADA_TAX_RATES: Record<string, { label: string; rate: number }> = {
  Ontario: { label: "HST 13%", rate: 13 },
  "British Columbia": { label: "GST 5% + PST 7%", rate: 12 },
  Alberta: { label: "GST 5%", rate: 5 },
  Saskatchewan: { label: "GST 5% + PST 6%", rate: 11 },
  Manitoba: { label: "GST 5% + PST 7%", rate: 12 },
  Quebec: { label: "GST 5% + QST 9.975%", rate: 14.975 },
  "Nova Scotia": { label: "HST 15%", rate: 15 },
  "New Brunswick": { label: "HST 15%", rate: 15 },
  "Newfoundland and Labrador": { label: "HST 15%", rate: 15 },
  "Prince Edward Island": { label: "HST 15%", rate: 15 },
  "Northwest Territories": { label: "GST 5%", rate: 5 },
  Yukon: { label: "GST 5%", rate: 5 },
  Nunavut: { label: "GST 5%", rate: 5 },
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10)
}

function computeDueDate(invoiceDate: string, terms: string): string {
  if (!invoiceDate) return ""
  const days = TERMS_DAYS[terms]
  if (days === undefined) return invoiceDate
  const d = new Date(invoiceDate + "T00:00:00")
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

function newLineItem(prefill?: { itemName?: string; unitPrice?: string; sourceExpenseId?: string }): LineItem {
  return {
    id: Math.random().toString(36).slice(2),
    itemName: prefill?.itemName || "",
    description: "",
    quantity: "1",
    unitPrice: prefill?.unitPrice || "0",
    taxOption: "none",
    customTaxRate: "0",
    sourceExpenseId: prefill?.sourceExpenseId,
  }
}

export async function generateNextInvoiceNumber(businessId: string): Promise<string> {
  const { data } = await supabase
    .from("invoices")
    .select("invoice_number")
    .eq("business_id", businessId)

  const nums = (data || [])
    .map((r: any) => {
      const match = String(r.invoice_number || "").match(/(\d+)\s*$/)
      return match ? parseInt(match[1], 10) : 0
    })
    .filter((n: number) => !isNaN(n))

  const maxNum = nums.length > 0 ? Math.max(...nums) : 0
  const next = maxNum + 1
  return `INV-${String(next).padStart(4, "0")}`
}

export default function CreateInvoice() {
  const savingRef = useRef(false)
  const { id } = useParams<{ id: string }>()
  const isEditing = !!id
  const navigate = useNavigate()
  const location = useLocation()
  const prefill = (location.state as { prefillItemName?: string; prefillAmount?: number; prefillCurrency?: string; sourceExpenseId?: string }) || {}

  const [businessId, setBusinessId] = useState<string | null>(null)
  const [businessName, setBusinessName] = useState<string>("")
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [businessCountry, setBusinessCountry] = useState<string>("US")
  const [businessProvince, setBusinessProvince] = useState<string | null>(null)
  const [invoiceNumber, setInvoiceNumber] = useState("INV-0001")
  const [summary, setSummary] = useState("")

  const [customers, setCustomers] = useState<Customer[]>([])
  const [customerSearch, setCustomerSearch] = useState("")
  const [showCustomerPicker, setShowCustomerPicker] = useState(false)
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)

  const [invoiceDate, setInvoiceDate] = useState(todayStr())
  const [terms, setTerms] = useState("Net 15")
  const [dueDate, setDueDate] = useState(computeDueDate(todayStr(), "Net 15"))

  const [currency, setCurrency] = useState(prefill.prefillCurrency || "USD")
  const [items, setItems] = useState<LineItem[]>([newLineItem(prefill.sourceExpenseId ? { itemName: prefill.prefillItemName, unitPrice: prefill.prefillAmount?.toString(), sourceExpenseId: prefill.sourceExpenseId } : undefined)])
  const [notes, setNotes] = useState("")

  const [loadingExisting, setLoadingExisting] = useState(isEditing)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadCustomersAndBusiness()
  }, [])

  useEffect(() => {
    if (isEditing) {
      loadExistingInvoice()
    }
  }, [id])

  // The total as last saved, so a price change can be recorded
  const [savedPrice, setSavedPrice] = useState<{ total: number; fromEstimate: boolean } | null>(null)
  const [priceReason, setPriceReason] = useState("")

  async function loadCustomersAndBusiness() {
    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) return

    const { data: membership } = await supabase
      .from("business_members")
      .select("business_id")
      .eq("user_id", userData.user.id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle()

    if (!membership) return
    setBusinessId(membership.business_id)

    if (!isEditing) {
      const nextNumber = await generateNextInvoiceNumber(membership.business_id)
      setInvoiceNumber(nextNumber)
    }

    const { data: business } = await supabase
      .from("businesses")
      .select("name, region, country, logo_url")
      .eq("id", membership.business_id)
      .maybeSingle()

    if (business) {
      setBusinessName(business.name || "")
      setLogoUrl(business.logo_url || null)
      setBusinessCountry(business.country || "US")
      setBusinessProvince(business.region || null)
      if (business.country === "CA" && !isEditing && !prefill.prefillCurrency) {
        setCurrency("CAD")
      }
    }

    const { data } = await supabase
      .from("customers")
      .select("id, name")
      .eq("business_id", membership.business_id)
      .order("name")

    setCustomers(data || [])
  }

  async function loadExistingInvoice() {
    if (!id) return
    setLoadingExisting(true)
    setError(null)

    const { data: inv, error: fetchError } = await supabase
      .from("invoices")
      .select("*, customers(id, name)")
      .eq("id", id)
      .maybeSingle()

    if (fetchError || !inv) {
      setError(fetchError?.message || "Could not load this invoice for editing. It may not exist, or you may not have access to it.")
      setLoadingExisting(false)
      return
    }

    if (inv.status !== "draft") {
      setError("Only draft invoices can be edited. Void this invoice and create a new one instead.")
      setLoadingExisting(false)
      return
    }

    setSavedPrice({ total: Number(inv.total), fromEstimate: !!inv.converted_from_estimate_id })
    setInvoiceNumber(inv.invoice_number)
    setSummary(inv.summary || "")
    setInvoiceDate(inv.invoice_date)
    setTerms(inv.payment_terms || "Net 15")
    setDueDate(inv.due_date || "")
    setCurrency(inv.currency || "USD")
    setNotes(inv.notes || "")

    const customerData = Array.isArray(inv.customers) ? inv.customers[0] : inv.customers
    if (customerData) {
      setSelectedCustomer({ id: customerData.id, name: customerData.name })
    }

    const { data: lineItemRows, error: itemsFetchError } = await supabase
      .from("invoice_line_items")
      .select("*")
      .eq("invoice_id", id)
      .order("sort_order")

    if (itemsFetchError) {
      setError(itemsFetchError.message)
    } else if (lineItemRows && lineItemRows.length > 0) {
      const mapped: LineItem[] = lineItemRows.map((row: any) => ({
        id: Math.random().toString(36).slice(2),
        itemName: row.item_name,
        description: row.description || "",
        quantity: String(row.quantity),
        unitPrice: String(row.unit_price),
        taxOption: row.tax_rate > 0 ? "custom" : "none",
        customTaxRate: String(row.tax_rate),
        sourceExpenseId: row.source_expense_id || undefined,
      }))
      setItems(mapped)
    }

    setLoadingExisting(false)
  }

  function handleTermsChange(value: string) {
    setTerms(value)
    setDueDate(computeDueDate(invoiceDate, value))
  }

  function handleDateChange(value: string) {
    setInvoiceDate(value)
    setDueDate(computeDueDate(value, terms))
  }

  function updateItem(itemId: string, field: keyof LineItem, value: string) {
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, [field]: value } : it))
    )
  }

  function removeItem(itemId: string) {
    setItems((prev) => prev.filter((it) => it.id !== itemId))
  }

  function addItem() {
    setItems((prev) => [...prev, newLineItem()])
  }

  function effectiveTaxRate(it: LineItem): number {
    if (it.taxOption === "none") return 0
    if (it.taxOption === "custom") return parseFloat(it.customTaxRate) || 0
    if (
      businessCountry === "CA" &&
      businessProvince &&
      CANADA_TAX_RATES[businessProvince] &&
      it.taxOption === "province"
    ) {
      return CANADA_TAX_RATES[businessProvince].rate
    }
    return 0
  }

  function lineSubtotal(it: LineItem): number {
    return (parseFloat(it.quantity) || 0) * (parseFloat(it.unitPrice) || 0)
  }

  function lineTax(it: LineItem): number {
    return lineSubtotal(it) * (effectiveTaxRate(it) / 100)
  }

  const subtotal = items.reduce((sum, it) => sum + lineSubtotal(it), 0)
  const taxTotal = items.reduce((sum, it) => sum + lineTax(it), 0)
  const total = subtotal + taxTotal

  const priceChanged = !!savedPrice && Math.abs(total - savedPrice.total) >= 0.005
  const needsReason = priceChanged && !!savedPrice?.fromEstimate

  const canSubmit =
    (!needsReason || priceReason.trim().length > 0) &&
    !!businessId &&
    !!selectedCustomer &&
    items.some((it) => it.itemName.trim().length > 0) &&
    !saving

  async function handleSaveDraft() {
    if (!canSubmit || !businessId || !selectedCustomer) return
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)

    if (isEditing && id) {
      const { data: updated, error: updateError } = await supabase
        .from("invoices")
        .update({
          customer_id: selectedCustomer.id,
          invoice_number: invoiceNumber,
          summary: summary.trim() || null,
          invoice_date: invoiceDate,
          payment_terms: terms,
          due_date: dueDate || null,
          currency,
          subtotal,
          tax_total: taxTotal,
          total,
          notes: notes.trim() || null,
        })
        .eq("id", id)
        .select("id")

      if (updateError || !updated || updated.length === 0) {
        setError(updateError?.message || "Your changes were not saved. Please try again.")
        savingRef.current = false
        setSaving(false)
        return
      }

      const { error: clearError } = await supabase.from("invoice_line_items").delete().eq("invoice_id", id)
      if (clearError) {
        setError(clearError.message)
        savingRef.current = false
        setSaving(false)
        return
      }

      const validItems = items.filter((it) => it.itemName.trim().length > 0)
      const rows = validItems.map((it, index) => ({
        invoice_id: id,
        item_name: it.itemName.trim(),
        description: it.description.trim() || null,
        quantity: parseFloat(it.quantity) || 0,
        unit_price: parseFloat(it.unitPrice) || 0,
        tax_rate: effectiveTaxRate(it),
        line_total: lineSubtotal(it) + lineTax(it),
        sort_order: index,
        source_expense_id: it.sourceExpenseId || null,
      }))

      if (rows.length > 0) {
        const { error: rowsError } = await supabase.from("invoice_line_items").insert(rows)
        if (rowsError) {
          setError(`The items were not saved: ${rowsError.message}. Press Save changes again.`)
          savingRef.current = false
          setSaving(false)
          return
        }
      }

      if (priceChanged && savedPrice) {
        const { data: userData } = await supabase.auth.getUser()
        const reason = priceReason.trim()
        const { error: logError } = await supabase.from("invoice_activity").insert({
          invoice_id: id,
          user_name: userData.user?.email || "Someone",
          action: "Price changed",
          detail: `$${savedPrice.total.toFixed(2)} to $${total.toFixed(2)}${reason ? `. Reason: ${reason}` : ""}`,
        })
        if (logError) {
          setError("Saved, but the price change could not be recorded. Press Save changes again.")
          savingRef.current = false
          setSaving(false)
          return
        }
      }

      savingRef.current = false
      setSaving(false)
      navigate(`/invoices/${id}`)
      return
    }

    const { data: invoice, error: invoiceError } = await supabase
      .from("invoices")
      .insert({
        business_id: businessId,
        customer_id: selectedCustomer.id,
        invoice_number: invoiceNumber,
        summary: summary.trim() || null,
        status: "draft",
        invoice_date: invoiceDate,
        payment_terms: terms,
        due_date: dueDate || null,
        currency,
        subtotal,
        tax_total: taxTotal,
        total,
        notes: notes.trim() || null,
      })
      .select()
      .single()

    if (invoiceError || !invoice) {
      setError(invoiceError?.message || "Failed to save invoice.")
      savingRef.current = false
      setSaving(false)
      return
    }

    const validItems = items.filter((it) => it.itemName.trim().length > 0)
    const rows = validItems.map((it, index) => ({
      invoice_id: invoice.id,
      item_name: it.itemName.trim(),
      description: it.description.trim() || null,
      quantity: parseFloat(it.quantity) || 0,
      unit_price: parseFloat(it.unitPrice) || 0,
      tax_rate: effectiveTaxRate(it),
      line_total: lineSubtotal(it) + lineTax(it),
      sort_order: index,
      source_expense_id: it.sourceExpenseId || null,
    }))

    const { error: itemsError } = await supabase
      .from("invoice_line_items")
      .insert(rows)

    savingRef.current = false
    setSaving(false)

    if (itemsError) {
      setError(itemsError.message)
      return
    }

    navigate(`/invoices/${invoice.id}`)
  }

  const filteredCustomers = customerSearch.trim().length === 0
    ? []
    : customers.filter((c) =>
        c.name.toLowerCase().includes(customerSearch.toLowerCase())
      )

  const provincePreset =
    businessCountry === "CA" && businessProvince ? CANADA_TAX_RATES[businessProvince] : null
  const countryLabel = businessCountry === "CA" ? "Canada" : "United States"
  const locationLabel = businessProvince ? `${businessProvince}, ${countryLabel}` : countryLabel

  if (loadingExisting) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-gray-500 text-sm">Loading invoice...</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col px-6 py-6 max-w-sm mx-auto overflow-x-hidden">
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={() => (isEditing ? navigate(`/invoices/${id}`) : navigate(-1))}
          className="text-2xl text-gray-500"
        >
          &times;
        </button>
        <h1 className="text-lg font-bold">{isEditing ? "Edit Invoice" : "Create Invoice"}</h1>
        <div className="w-6" />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 text-xs text-red-700 mb-4">
          {error}
        </div>
      )}

      {logoUrl && (
        <div className="border border-gray-200 rounded-xl p-3 mb-1">
          <img src={logoUrl} alt="Business logo" className="h-12 max-w-[60%] object-contain" />
        </div>
      )}

      <div className="mb-5">
        <p className="text-sm font-semibold text-gray-900">
          {businessName || "Your business"}
        </p>
        <p className="text-xs text-gray-500">{locationLabel}</p>
        <p className="text-xs text-gray-400">Your logo and business details are changed under Business.</p>
      </div>

      <div className="border border-gray-200 rounded-xl p-4 mb-4">
        <div className="flex items-center justify-between mb-2">
          <span className="bg-gray-100 text-gray-600 text-xs font-semibold px-2 py-0.5 rounded">
            Draft
          </span>
        </div>
        <label className="block text-xs font-medium text-gray-500 mb-1">Invoice number</label>
        <input
          type="text"
          value={invoiceNumber}
          onChange={(e) => setInvoiceNumber(e.target.value)}
          className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm outline-none focus:border-blue-600 mb-3 min-w-0"
        />
        <label className="block text-xs font-medium text-gray-500 mb-1">
          Summary <span className="text-gray-400">(optional)</span>
        </label>
        <input
          type="text"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Project name, description, or details"
          className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm outline-none focus:border-blue-600 min-w-0"
        />
      </div>

      <div className="mb-4">
        <label className="block text-xs font-medium text-gray-500 mb-1">Customer</label>
        {selectedCustomer && !showCustomerPicker ? (
          <button
            onClick={() => setShowCustomerPicker(true)}
            className="w-full flex items-center justify-between border border-gray-300 rounded-lg px-4 py-2.5 text-sm"
          >
            <span className="font-medium text-gray-900">{selectedCustomer.name}</span>
            <span className="text-blue-700 text-xs font-semibold">Change</span>
          </button>
        ) : (
          <div className="border border-gray-300 rounded-lg p-3">
            <input
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Search customers..."
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-blue-600 mb-2 min-w-0"
            />
            <div className="max-h-40 overflow-y-auto space-y-1">
              {filteredCustomers.length === 0 && (
                <p className="text-xs text-gray-400 px-1 py-2">No customers found.</p>
              )}
              {filteredCustomers.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setSelectedCustomer(c)
                    setShowCustomerPicker(false)
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-50 text-sm"
                >
                  {c.name}
                </button>
              ))}
            </div>
            <button onClick={() => navigate("/customers/new")} className="text-blue-700 text-xs font-semibold mt-2">
              + Add new customer
            </button>
          </div>
        )}
      </div>

      <div className="flex gap-2 mb-4">
        <div className="flex-1 min-w-0">
          <label className="block text-xs font-medium text-gray-500 mb-1">Invoice date</label>
          <input
            type="date"
            value={invoiceDate}
            onChange={(e) => handleDateChange(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-blue-600 min-w-0"
          />
        </div>
        <div className="flex-1 min-w-0">
          <label className="block text-xs font-medium text-gray-500 mb-1">Terms</label>
          <select
            value={terms}
            onChange={(e) => handleTermsChange(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-blue-600 min-w-0"
          >
            <option>Net 7</option>
            <option>Net 15</option>
            <option>Net 30</option>
            <option>Net 60</option>
            <option>Custom</option>
          </select>
        </div>
      </div>

      <div className="mb-1">
        <label className="block text-xs font-medium text-gray-500 mb-1">Payment due</label>
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-blue-600 min-w-0"
        />
      </div>
      <p className="text-xs text-gray-400 mb-5">Auto-set from Terms — you can override</p>

      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-500">ITEMS</p>
      </div>

      {items.map((it) => (
        <div key={it.id} className="border border-gray-200 rounded-xl p-3 mb-3">
          <div className="flex items-center gap-2 mb-2">
            <input
              type="text"
              value={it.itemName}
              onChange={(e) => updateItem(it.id, "itemName", e.target.value)}
              placeholder="Item name"
              className="flex-1 min-w-0 border-b border-gray-200 px-1 py-1 text-sm outline-none focus:border-blue-600"
            />
            <button onClick={() => removeItem(it.id)} className="text-gray-400 text-lg shrink-0 px-1">
              &times;
            </button>
          </div>
          <input
            type="text"
            value={it.description}
            onChange={(e) => updateItem(it.id, "description", e.target.value)}
            placeholder="Description (optional)"
            className="w-full min-w-0 border-b border-gray-100 px-1 py-1 text-xs text-gray-500 outline-none focus:border-blue-600 mb-2"
          />
          <div className="flex gap-2 mb-2">
            <div className="flex-1 min-w-0">
              <label className="block text-[10px] text-gray-500 mb-0.5">Qty</label>
              <input
                type="number"
                value={it.quantity}
                onChange={(e) => updateItem(it.id, "quantity", e.target.value)}
                className="w-full min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-blue-600"
              />
            </div>
            <div className="flex-1 min-w-0">
              <label className="block text-[10px] text-gray-500 mb-0.5">Price</label>
              <input
                type="number"
                value={it.unitPrice}
                onChange={(e) => updateItem(it.id, "unitPrice", e.target.value)}
                className="w-full min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-blue-600"
              />
            </div>
            <div className="flex-1 min-w-0 text-right">
              <label className="block text-[10px] text-gray-500 mb-0.5">Amount</label>
              <p className="text-sm font-semibold pt-1.5">
                ${(lineSubtotal(it) + lineTax(it)).toFixed(2)}
              </p>
            </div>
          </div>
          <label className="block text-[10px] text-gray-500 mb-0.5">Tax</label>
          <select
            value={it.taxOption}
            onChange={(e) => updateItem(it.id, "taxOption", e.target.value)}
            className="w-full min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-blue-600 mb-1"
          >
            <option value="none">No tax</option>
            {provincePreset && (
              <option value="province">{provincePreset.label} ({businessProvince})</option>
            )}
            <option value="custom">Custom %</option>
          </select>
          {it.taxOption === "custom" && (
            <input
              type="number"
              value={it.customTaxRate}
              onChange={(e) => updateItem(it.id, "customTaxRate", e.target.value)}
              placeholder="Custom tax rate %"
              className="w-full min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-blue-600"
            />
          )}
        </div>
      ))}

      <button onClick={addItem} className="text-blue-700 text-sm font-semibold mb-5">
        + Add item
      </button>

      <div className="border-t border-gray-200 pt-4 mb-5">
        <div className="flex justify-between text-sm text-gray-700 mb-2">
          <span>Subtotal</span>
          <span>${subtotal.toFixed(2)}</span>
        </div>
        <div className="flex justify-between text-sm text-gray-700 mb-2">
          <span>Tax</span>
          <span>${taxTotal.toFixed(2)}</span>
        </div>
        <div className="flex justify-between items-center mb-2">
          <span className="text-sm text-gray-700">Currency</span>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="border border-gray-300 rounded-lg px-2 py-1 text-xs outline-none focus:border-blue-600"
          >
            <option value="USD">USD</option>
            <option value="CAD">CAD</option>
          </select>
        </div>
        <div className="flex justify-between text-base font-bold border-t border-gray-200 pt-3">
          <span>Total</span>
          <span>${total.toFixed(2)} {currency}</span>
        </div>
      </div>

      {needsReason && savedPrice && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
          <p className="text-xs text-amber-800 mb-2">
            This invoice came from an estimate at <b>${savedPrice.total.toFixed(2)}</b>. Say why the price is changing. It is recorded with your name.
          </p>
          <input
            type="text"
            aria-label="Reason for the price change"
            value={priceReason}
            onChange={(e) => setPriceReason(e.target.value)}
            placeholder="Reason for the price change"
            className="w-full min-w-0 border border-amber-200 rounded-lg px-3 py-2 text-sm bg-white outline-none"
          />
        </div>
      )}

      <label className="block text-xs font-medium text-gray-500 mb-1">
        Notes &amp; terms <span className="text-gray-400">(optional)</span>
      </label>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Add notes, payment terms, or instructions..."
        className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm outline-none focus:border-blue-600 h-20 mb-4 min-w-0"
        style={{ resize: "none", WebkitAppearance: "none" }}
      />

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      <button
        onClick={handleSaveDraft}
        disabled={!canSubmit}
        className="w-full mb-8 btn-glass btn-glass-primary"
      >
        {saving ? "Saving..." : isEditing ? "Save changes" : "Save draft"}
      </button>
    </div>
  )
}






