// The add and edit customer screens share these values and rules.
export const EMPTY_CUSTOMER = {
  title: "", firstName: "", lastName: "", companyName: "", email: "",
  phoneCountryCode: "+1", phone: "", mobileCountryCode: "+1", mobileNumber: "",
  fax: "", website: "", chequeName: "", notes: "",
  currency: "CAD",
  billingStreet1: "", billingStreet2: "", billingCity: "", billingProvince: "", billingPostal: "",
  shippingSameAsBilling: true,
  shippingStreet1: "", shippingStreet2: "", shippingCity: "", shippingProvince: "", shippingPostal: "",
}

export type CustomerValues = typeof EMPTY_CUSTOMER

/** The name to fill in from the contact details, while the user hasn't typed one. */
export function suggestedName(v: Pick<CustomerValues, "title" | "firstName" | "lastName" | "companyName">) {
  const person = [v.firstName, v.lastName].map((s) => s.trim()).filter(Boolean).join(" ")
  if (person) return [v.title, person].filter(Boolean).join(" ")
  return v.companyName.trim()
}

function address(street1: string, street2: string, city: string, province: string, postal: string) {
  if (![street1, street2, city, province, postal].some((s) => s.trim())) return null
  return { street1, street2, city, province, postal_code: postal }
}

/** Which tabs have something filled in (shown as a dot). */
export function filledTabs(v: CustomerValues) {
  return {
    contact: [v.title, v.firstName, v.lastName, v.companyName, v.email, v.phone, v.mobileNumber, v.fax, v.website, v.chequeName, v.notes].some((s) => s.trim()),
    billing: !!address(v.billingStreet1, v.billingStreet2, v.billingCity, v.billingProvince, v.billingPostal),
    shipping: !v.shippingSameAsBilling,
  }
}

export function toRow(name: string, v: CustomerValues) {
  return {
    name: name.trim(),
    title: v.title || null,
    first_name: v.firstName.trim() || null,
    last_name: v.lastName.trim() || null,
    company_name: v.companyName.trim() || null,
    email: v.email.trim() || null,
    phone_country_code: v.phoneCountryCode,
    phone: v.phone.trim() || null,
    mobile_country_code: v.mobileCountryCode,
    mobile_number: v.mobileNumber.trim() || null,
    fax: v.fax.trim() || null,
    website: v.website.trim() || null,
    cheque_name: v.chequeName.trim() || null,
    notes: v.notes.trim() || null,
    currency: v.currency,
    billing_address: address(v.billingStreet1, v.billingStreet2, v.billingCity, v.billingProvince, v.billingPostal),
    shipping_address: v.shippingSameAsBilling
      ? null
      : address(v.shippingStreet1, v.shippingStreet2, v.shippingCity, v.shippingProvince, v.shippingPostal),
    shipping_same_as_billing: v.shippingSameAsBilling,
  }
}

export function fromRow(row: Record<string, any>): CustomerValues {
  const b = row.billing_address || {}
  const s = row.shipping_address || {}
  return {
    title: row.title || "",
    firstName: row.first_name || "",
    lastName: row.last_name || "",
    companyName: row.company_name || "",
    email: row.email || "",
    phoneCountryCode: row.phone_country_code || "+1",
    phone: row.phone || "",
    mobileCountryCode: row.mobile_country_code || "+1",
    mobileNumber: row.mobile_number || "",
    fax: row.fax || "",
    website: row.website || "",
    chequeName: row.cheque_name || "",
    notes: row.notes || "",
    currency: row.currency || "CAD",
    billingStreet1: b.street1 || "",
    billingStreet2: b.street2 || "",
    billingCity: b.city || "",
    billingProvince: b.province || "",
    billingPostal: b.postal_code || "",
    shippingSameAsBilling: row.shipping_same_as_billing !== false,
    shippingStreet1: s.street1 || "",
    shippingStreet2: s.street2 || "",
    shippingCity: s.city || "",
    shippingProvince: s.province || "",
    shippingPostal: s.postal_code || "",
  }
}
