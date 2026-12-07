import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"

// Small messages that tell the person what just happened and what to do next.
// They appear top right and close by themselves after 6 seconds (errors stay until closed).

export type ToastTone = "success" | "warning" | "error"

export interface ToastInput {
  title: string
  body?: string
  tone?: ToastTone
  /** A link to the next step, for example { label: "Go to Transactions", to: "/banking/transactions" } */
  action?: { label: string; to: string }
}

interface ToastItem extends ToastInput {
  id: number
}

type Push = (t: ToastInput) => void

const ToastContext = createContext<Push | null>(null)

const TONE: Record<ToastTone, { border: string; icon: string }> = {
  success: { border: "border-l-[#3DAE49]", icon: "#3DAE49" },
  warning: { border: "border-l-[#E0A400]", icon: "#B07B00" },
  error: { border: "border-l-[#bb433e]", icon: "#bb433e" },
}

function Icon({ tone }: { tone: ToastTone }) {
  const c = TONE[tone].icon
  if (tone === "success") {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 mt-0.5">
        <circle cx="12" cy="12" r="11" fill={c} />
        <path d="M7 12.5l3.5 3.5L17 9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 mt-0.5">
      <path d="M12 3l10 18H2L12 3z" />
      <path d="M12 10v5M12 18h.01" />
    </svg>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const navigate = useNavigate()

  const remove = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), [])

  const push = useCallback<Push>(
    (t) => {
      const id = nextId.current++
      setItems((list) => [...list.slice(-3), { ...t, id }])
      if (t.tone !== "error") window.setTimeout(() => remove(id), 6000)
    },
    [remove]
  )

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="fixed top-20 right-4 z-[70] flex w-[min(400px,calc(100vw-2rem))] flex-col gap-3" aria-live="polite">
        {items.map((t) => {
          const tone = t.tone || "success"
          return (
            <div key={t.id} role={tone === "error" ? "alert" : "status"} className={`flex gap-3 rounded-2xl border border-gray-200 border-l-[6px] ${TONE[tone].border} bg-white p-4 shadow-[0_8px_24px_rgba(17,24,39,0.14)]`}>
              <Icon tone={tone} />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-bold text-gray-900">{t.title}</div>
                {t.body && <div className="mt-1 text-[13px] leading-5 text-gray-600">{t.body}</div>}
                {t.action && (
                  <button type="button" onClick={() => { navigate(t.action!.to); remove(t.id) }} className="mt-2 text-[13px] font-semibold text-brand-blue">
                    {t.action.label}
                  </button>
                )}
              </div>
              <button type="button" onClick={() => remove(t.id)} aria-label="Close message" className="h-6 w-6 shrink-0 text-gray-400 hover:text-gray-700">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

/** Shows a message. Outside a ToastProvider (some tests) it does nothing, so screens never crash. */
export function useToast(): Push {
  const push = useContext(ToastContext)
  return useMemo(() => push || (() => {}), [push])
}
