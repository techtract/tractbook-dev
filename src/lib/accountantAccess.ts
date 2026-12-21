// What an accountant can open. They do the bookkeeping (import statements, journal entries,
// review and approve) and can use the agents, but they don't create or change sales
// documents, scan receipts, or touch billing and business settings.
// This hides the screens; the database rules are what truly protect the data.

const BLOCKED = [
  /^\/(customers|estimates|invoices)\/new$/,
  /\/edit$/,
  /\/send$/,
  /\/payment$/,
  /^\/business$/,
  /^\/ocr\/scan$/,
  /^\/ocr\/review$/,
  /^\/billing$/,
]

export function isBlockedForAccountant(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/"
  return BLOCKED.some((re) => re.test(path))
}