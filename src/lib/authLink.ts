// What the person arrived with after clicking a link in an email. Read once, when the app
// loads, because the sign-in library clears the address bar afterwards.
export function readAuthLink(hash: string): "verified" | "expired" | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""))
  if (params.get("error_code") === "otp_expired") return "expired"
  if (params.get("type") === "signup" && params.get("access_token")) return "verified"
  return null
}

export const arrivedWith = typeof window === "undefined" ? null : readAuthLink(window.location.hash)
