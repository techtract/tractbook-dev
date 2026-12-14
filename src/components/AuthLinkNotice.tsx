import { useState } from "react"
import { arrivedWith } from "../lib/authLink"

const TEXT = {
  verified: "Your email is verified. You can sign in now.",
  expired: "That link has expired or was already used. If your email is verified, just sign in.",
}

export default function AuthLinkNotice() {
  const [open, setOpen] = useState(!!arrivedWith)
  if (!open || !arrivedWith) return null
  return (
    <div role="status" className="fixed inset-x-3 top-3 z-50 mx-auto max-w-md flex items-start gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-900 shadow-lg">
      <span className="flex-1">{TEXT[arrivedWith]}</span>
      <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="text-lg leading-none text-gray-500">
        &times;
      </button>
    </div>
  )
}
