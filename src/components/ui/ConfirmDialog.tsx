import { useEffect, useRef, type ReactNode } from "react"

// Asks before something that cannot be undone. Escape or Cancel closes it without doing anything.
// Optionally asks for a reason, or for a word to be typed (for example DELETE) before the button turns on.

interface Props {
  open: boolean
  title: string
  children?: ReactNode
  confirmLabel: string
  tone?: "danger" | "primary"
  busy?: boolean
  /** For a message the person only needs to read. Shows one button. */
  hideCancel?: boolean
  /** Shows a reason box. The confirm button stays off until it has text. */
  reason?: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }
  /** The person must type this word exactly. */
  requireText?: { word: string; value: string; onChange: (v: string) => void }
  onConfirm: () => void
  onCancel: () => void
}

export default function ConfirmDialog({ open, title, children, confirmLabel, tone = "primary", busy, hideCancel, reason, requireText, onConfirm, onCancel }: Props) {
  const first = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const cancelNow = useRef(onCancel)
  const busyNow = useRef(busy)
  cancelNow.current = onCancel
  busyNow.current = busy

  // Focus the first box once, when the popup opens. It must not run again on every keystroke.
  useEffect(() => {
    if (!open) return
    ;(first.current || cancelRef.current)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyNow.current) cancelNow.current()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  if (!open) return null

  const ready = (!reason || reason.value.trim() !== "") && (!requireText || requireText.value === requireText.word)
  const confirmClass = tone === "danger" ? "bg-[#bb433e]" : "bg-brand-blue"
  const input = "h-11 w-full rounded-xl border border-gray-300 px-3 text-[14px] bg-white"

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="w-full max-w-[460px] rounded-3xl bg-white p-7 shadow-[0_16px_48px_rgba(17,24,39,0.2)]">
        <h2 id="confirm-title" className="mb-2 text-[20px] font-bold text-gray-900">{title}</h2>
        <div className="text-[14px] leading-6 text-gray-600">{children}</div>
        {reason && (
          <div className="mt-4">
            <label htmlFor="confirm-reason" className="mb-1 block text-[13px] font-semibold text-gray-700">{reason.label}</label>
            <input id="confirm-reason" ref={first} value={reason.value} onChange={(e) => reason.onChange(e.target.value)} placeholder={reason.placeholder} className={input} />
          </div>
        )}
        {requireText && (
          <div className="mt-4">
            <label htmlFor="confirm-word" className="mb-1 block text-[13px] font-semibold text-gray-700">Type {requireText.word} to confirm</label>
            <input id="confirm-word" ref={reason ? undefined : first} value={requireText.value} onChange={(e) => requireText.onChange(e.target.value)} placeholder={requireText.word} autoComplete="off" className={input} />
          </div>
        )}
        <div className="mt-6 flex justify-end gap-3">
          {!hideCancel && <button ref={cancelRef} type="button" disabled={busy} onClick={onCancel} className="h-11 rounded-full border border-gray-300 bg-white px-6 text-[14px] font-semibold disabled:opacity-50">Cancel</button>}
          <button type="button" disabled={busy || !ready} onClick={onConfirm} className={`h-11 rounded-full px-6 text-[14px] font-semibold text-white disabled:opacity-40 ${confirmClass}`}>
            {busy ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
