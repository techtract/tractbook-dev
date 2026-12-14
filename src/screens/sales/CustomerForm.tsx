import { useState } from "react"
import { filledTabs, type CustomerValues } from "../../lib/customerForm"

const COUNTRY_CODES = ["+1", "+91", "+44", "+61"]
const TITLES = ["Mr.", "Ms.", "Mx.", "Dr."]
const BOX = "w-full min-w-0 border border-gray-300 rounded-lg px-4 py-2.5 text-sm bg-white outline-none focus:border-blue-600"
const PAIR = "grid gap-3 sm:grid-cols-2"

type Tab = "contact" | "billing" | "shipping"
const TABS: { id: Tab; label: string }[] = [
  { id: "contact", label: "Contact & notes" },
  { id: "billing", label: "Billing & currency" },
  { id: "shipping", label: "Shipping" },
]

interface Props {
  values: CustomerValues
  onChange: (change: Partial<CustomerValues>) => void
}

export default function CustomerForm({ values: v, onChange }: Props) {
  const [tab, setTab] = useState<Tab>("contact")
  const filled = filledTabs(v)

  const input = (key: keyof CustomerValues, label: string, type = "text") => (
    <input
      type={type}
      aria-label={label}
      placeholder={label}
      value={v[key] as string}
      onChange={(e) => onChange({ [key]: e.target.value })}
      className={BOX}
    />
  )

  const phone = (codeKey: "phoneCountryCode" | "mobileCountryCode", key: "phone" | "mobileNumber", label: string) => (
    <div className="flex gap-2 min-w-0">
      <select
        aria-label={`${label} country code`}
        value={v[codeKey]}
        onChange={(e) => onChange({ [codeKey]: e.target.value })}
        className={`${BOX} !w-20 shrink-0 !px-2`}
      >
        {COUNTRY_CODES.map((c) => <option key={c}>{c}</option>)}
      </select>
      {input(key, label, "tel")}
    </div>
  )

  const address = (kind: "billing" | "shipping") => (
    <>
      {input(`${kind}Street1`, "Street address")}
      {input(`${kind}Street2`, "Apt, suite (optional)")}
      <div className="grid gap-3 sm:grid-cols-3">
        {input(`${kind}City`, "City")}
        {input(`${kind}Province`, "Province / State")}
        {input(`${kind}Postal`, "Postal code")}
      </div>
    </>
  )

  return (
    <div className="mb-6">
      <div role="tablist" className="flex border-b border-gray-200 mb-4">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 min-h-11 flex items-center justify-center gap-2 text-sm font-semibold border-b-2 -mb-px ${
              tab === t.id ? "text-blue-700 border-blue-700" : "text-gray-500 border-transparent"
            }`}
          >
            {t.label}
            {filled[t.id] && <span role="img" aria-label="has details" className="w-2 h-2 shrink-0 rounded-full bg-green-700" />}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="space-y-3 md:min-h-[24rem]">
        {tab === "contact" && (
          <>
            <div className="grid gap-3 sm:grid-cols-[7rem_1fr_1fr]">
              <select aria-label="Title" value={v.title} onChange={(e) => onChange({ title: e.target.value })} className={BOX}>
                <option value="">Title</option>
                {TITLES.map((t) => <option key={t}>{t}</option>)}
              </select>
              {input("firstName", "First name")}
              {input("lastName", "Last name")}
            </div>
            <div className={PAIR}>
              {input("companyName", "Company name")}
              {input("email", "Email address", "email")}
            </div>
            <div className={PAIR}>
              {phone("phoneCountryCode", "phone", "Phone number")}
              {phone("mobileCountryCode", "mobileNumber", "Mobile number")}
            </div>
            <div className={PAIR}>
              {input("fax", "Fax", "tel")}
              {input("website", "Website")}
            </div>
            {input("chequeName", "Name to print on cheques")}
            <textarea
              aria-label="Notes"
              placeholder="Notes"
              value={v.notes}
              onChange={(e) => onChange({ notes: e.target.value })}
              className={`${BOX} h-20 resize-none`}
            />
          </>
        )}

        {tab === "billing" && (
          <>
            <select aria-label="Currency" value={v.currency} onChange={(e) => onChange({ currency: e.target.value })} className={BOX}>
              <option value="CAD">CAD ($) - Canadian dollar</option>
              <option value="USD">USD ($) - U.S. dollar</option>
            </select>
            {address("billing")}
          </>
        )}

        {tab === "shipping" && (
          <>
            <label className="flex items-center gap-2 min-h-11 text-sm text-gray-600 cursor-pointer">
              <input
                type="checkbox"
                checked={v.shippingSameAsBilling}
                onChange={(e) => onChange({ shippingSameAsBilling: e.target.checked })}
              />
              Same as billing address
            </label>
            {!v.shippingSameAsBilling && address("shipping")}
          </>
        )}
      </div>
    </div>
  )
}
