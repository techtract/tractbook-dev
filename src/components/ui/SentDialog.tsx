// The "it worked" pop-up shown after an estimate or invoice is emailed or marked as sent.
// Pure CSS animation (a drawn tick and a little confetti), no extra packages.

const CONFETTI = [
  { left: "12%", delay: "0s", color: "#002df8" },
  { left: "24%", delay: "0.08s", color: "#52b846" },
  { left: "36%", delay: "0.16s", color: "#e5a000" },
  { left: "48%", delay: "0.04s", color: "#002df8" },
  { left: "60%", delay: "0.12s", color: "#52b846" },
  { left: "72%", delay: "0.2s", color: "#e5a000" },
  { left: "84%", delay: "0.06s", color: "#002df8" },
  { left: "30%", delay: "0.24s", color: "#52b846" },
  { left: "66%", delay: "0.28s", color: "#002df8" },
]

export default function SentDialog({
  title,
  message,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
}: {
  title: string
  message: string
  primaryLabel: string
  onPrimary: () => void
  secondaryLabel?: string
  onSecondary?: () => void
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <style>{`
        @keyframes tb-pop { 0% { transform: scale(.6); opacity: 0 } 60% { transform: scale(1.06); opacity: 1 } 100% { transform: scale(1) } }
        @keyframes tb-draw { to { stroke-dashoffset: 0 } }
        @keyframes tb-fall { 0% { transform: translateY(-6px) rotate(0); opacity: 0 } 15% { opacity: 1 } 100% { transform: translateY(120px) rotate(220deg); opacity: 0 } }
        .tb-sent-card { animation: tb-pop .35s ease-out both }
        .tb-sent-tick { stroke-dasharray: 36; stroke-dashoffset: 36; animation: tb-draw .45s .25s ease-out forwards }
        .tb-confetti { animation: tb-fall 1.4s ease-in both }
        @media (prefers-reduced-motion: reduce) {
          .tb-sent-card, .tb-confetti { animation: none }
          .tb-sent-tick { animation: none; stroke-dashoffset: 0 }
          .tb-confetti { display: none }
        }
      `}</style>
      <div className="tb-sent-card relative w-full max-w-xs overflow-hidden rounded-2xl bg-white px-6 py-7 text-center shadow-xl">
        {CONFETTI.map((c, i) => (
          <span
            key={i}
            className="tb-confetti absolute top-3 h-2 w-2 rounded-sm"
            style={{ left: c.left, backgroundColor: c.color, animationDelay: c.delay }}
          />
        ))}
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-50">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#52b846" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path className="tb-sent-tick" d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
        <h2 className="mb-1 text-lg font-bold text-gray-900">{title}</h2>
        <p className="mb-5 text-sm text-gray-600">{message}</p>
        <button type="button" onClick={onPrimary} className="btn-glass btn-glass-primary w-full">
          {primaryLabel}
        </button>
        {secondaryLabel && onSecondary && (
          <button type="button" onClick={onSecondary} className="mt-2 w-full text-xs font-semibold text-gray-500">
            {secondaryLabel}
          </button>
        )}
      </div>
    </div>
  )
}
