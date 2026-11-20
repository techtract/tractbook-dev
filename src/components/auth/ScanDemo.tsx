import { useLayoutEffect, useRef, useState } from "react"

/**
 * The opening-page illustration: a phone scans a receipt, then the results
 * (Net income, Cash flow, Balance and the sorted receipt) pop out.
 * Pure CSS animation on a fixed 720x800 stage that scales to fit. Decorative only.
 * With "reduce motion" switched on it shows the finished picture, still.
 */
const W = 720
const H = 800

function useScale(ref: React.RefObject<HTMLDivElement | null>) {
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setScale(el.clientWidth / W)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return scale
}

function Plus({ left, top }: { left: number; top: number }) {
  return (
    <svg width="34" height="34" viewBox="0 0 30 30" style={{ position: "absolute", left, top }}>
      <path d="M15 2v26M2 15h26" stroke="#fff" strokeWidth="3.5" />
    </svg>
  )
}
function Ring({ left, top }: { left: number; top: number }) {
  return <span style={{ position: "absolute", left, top, width: 16, height: 16, borderRadius: "50%", border: "2px solid #52b846" }} />
}
function Dot({ left, top }: { left: number; top: number }) {
  return <span style={{ position: "absolute", left, top, width: 20, height: 20, borderRadius: "50%", background: "#0d3ad0" }} />
}

const LINES = [62, 45, 70, 38, 58, 66, 50]
const BARS: [number, string][] = [
  [30, "#0d44da"], [44, "#52b846"], [36, "#0d44da"], [58, "#52b846"], [50, "#0d44da"], [78, "#52b846"], [96, "#52b846"],
]
const OFFSET = "12px 12px 0 #7e9cf0"

export default function ScanDemo({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const s = useScale(ref)

  return (
    <div ref={ref} aria-hidden="true" className={`tb-sd relative mx-auto w-full select-none ${className}`} style={{ height: H * s, maxWidth: W }}>
      <style>{`
        .tb-sd { --cycle: 9s; }
        .tb-sd .sd-line  { animation: tb-sd-line var(--cycle) ease-in-out infinite; }
        .tb-sd .sd-tint  { animation: tb-sd-tint var(--cycle) ease-in-out infinite; }
        .tb-sd .sd-scan  { animation: tb-sd-scan var(--cycle) ease-in-out infinite; }
        .tb-sd .sd-done  { animation: tb-sd-done var(--cycle) ease-in-out infinite; }
        .tb-sd .sd-c1 { animation: tb-sd-c1 var(--cycle) cubic-bezier(.2,.9,.3,1.2) infinite; }
        .tb-sd .sd-c2 { animation: tb-sd-c2 var(--cycle) cubic-bezier(.2,.9,.3,1.2) infinite; }
        .tb-sd .sd-c3 { animation: tb-sd-c3 var(--cycle) cubic-bezier(.2,.9,.3,1.2) infinite; }
        .tb-sd .sd-c4 { animation: tb-sd-c4 var(--cycle) cubic-bezier(.2,.9,.3,1.2) infinite; }
        .tb-sd .sd-float { animation: tb-sd-float 5s ease-in-out infinite; }
        @keyframes tb-sd-line { 0%,6% { top: 0; opacity: 0 } 9% { opacity: 1 } 40% { top: 100%; opacity: 1 } 43%,100% { top: 100%; opacity: 0 } }
        @keyframes tb-sd-tint { 0%,6% { height: 0; opacity: 1 } 40% { height: 100%; opacity: 1 } 64% { height: 100%; opacity: 0 } 100% { height: 0; opacity: 0 } }
        @keyframes tb-sd-scan { 0%,41% { opacity: 1 } 43%,93% { opacity: 0 } 96%,100% { opacity: 1 } }
        @keyframes tb-sd-done { 0%,41% { opacity: 0 } 43%,93% { opacity: 1 } 96%,100% { opacity: 0 } }
        @keyframes tb-sd-c1 { 0%,42% { opacity: 0; transform: translateX(40px) scale(.9) } 49%,91% { opacity: 1; transform: none } 96%,100% { opacity: 0; transform: none } }
        @keyframes tb-sd-c2 { 0%,48% { opacity: 0; transform: translateX(-40px) scale(.9) } 55%,91% { opacity: 1; transform: none } 96%,100% { opacity: 0; transform: none } }
        @keyframes tb-sd-c3 { 0%,54% { opacity: 0; transform: translateY(40px) scale(.9) } 61%,91% { opacity: 1; transform: none } 96%,100% { opacity: 0; transform: none } }
        @keyframes tb-sd-c4 { 0%,60% { opacity: 0; transform: translateY(40px) rotate(5deg) scale(.9) } 67%,91% { opacity: 1; transform: rotate(5deg) } 96%,100% { opacity: 0; transform: rotate(5deg) } }
        @keyframes tb-sd-float { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-8px) } }
        @media (prefers-reduced-motion: reduce) {
          .tb-sd .sd-line, .tb-sd .sd-tint, .tb-sd .sd-scan, .tb-sd .sd-float { animation: none }
          .tb-sd .sd-line, .tb-sd .sd-tint, .tb-sd .sd-scan { opacity: 0 }
          .tb-sd .sd-done, .tb-sd .sd-c1, .tb-sd .sd-c2, .tb-sd .sd-c3 { animation: none; opacity: 1; transform: none }
          .tb-sd .sd-c4 { animation: none; opacity: 1; transform: rotate(5deg) }
        }
      `}</style>

      <div style={{ position: "absolute", left: 0, top: 0, width: W, height: H, transform: `scale(${s})`, transformOrigin: "top left", color: "#0b1330" }}>
        <Plus left={190} top={20} />
        <Plus left={540} top={150} />
        <Plus left={400} top={740} />
        <Ring left={96} top={70} />
        <Ring left={640} top={20} />
        <Ring left={660} top={700} />
        <Ring left={250} top={690} />
        <Dot left={690} top={330} />
        <Dot left={480} top={690} />

        {/* Balance */}
        <div className="sd-c3" style={{ position: "absolute", left: 30, top: 520, width: 270, background: "#fff", padding: "22px 24px", boxShadow: OFFSET, opacity: 0 }}>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#5b6275" }}>Balance</p>
          <p style={{ margin: "8px 0 0", fontSize: 34, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1 }}>$38,210.00</p>
          <p style={{ margin: "12px 0 0", fontSize: 14, color: "#5b6275" }}>Across all accounts</p>
          <p style={{ margin: "12px 0 0", display: "inline-block", background: "#e6f4e3", color: "#2e7053", fontSize: 13, fontWeight: 600, padding: "5px 12px", borderRadius: 999 }}>Up 12% this month</p>
        </div>

        {/* Net income */}
        <div className="sd-c1" style={{ position: "absolute", left: 0, top: 190, width: 262, background: "#fff", padding: "22px 24px", boxShadow: OFFSET, opacity: 0 }}>
          <p style={{ margin: 0, fontSize: 19, fontWeight: 700, paddingBottom: 10, borderBottom: "1px solid #e3e7f2" }}>Net income</p>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 14 }}><span style={{ fontSize: 15, color: "#5b6275" }}>Income</span><span style={{ fontSize: 16, fontWeight: 600, color: "#0d44da" }}>$58,000.00</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 10 }}><span style={{ fontSize: 15, color: "#5b6275" }}>Expense</span><span style={{ fontSize: 16, fontWeight: 600, color: "#0d44da" }}>$8,500.00</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 14, paddingTop: 14, borderTop: "1px solid #e3e7f2" }}><span style={{ fontSize: 15, fontWeight: 700 }}>Net income</span><span style={{ fontSize: 19, fontWeight: 700, color: "#0d44da" }}>$49,500.00</span></div>
        </div>

        {/* Phone */}
        <div className="sd-float" style={{ position: "absolute", left: 250, top: 110, width: 280, height: 560, boxSizing: "border-box", background: "#0d44da", border: "9px solid #7e9cf0", borderRadius: 38, padding: "20px 18px", boxShadow: "0 30px 60px rgba(0,0,0,.35)" }}>
          <div style={{ width: 90, height: 9, borderRadius: 5, background: "rgba(255,255,255,.6)", margin: "0 auto 18px" }} />
          <div style={{ position: "relative", height: 386, background: "#f6f8ff", borderRadius: 8, overflow: "hidden" }}>
            <div style={{ position: "absolute", left: 34, right: 34, top: 14, bottom: 14, background: "#fff", padding: "20px 16px", boxSizing: "border-box" }}>
              {LINES.map((w, i) => (
                <div key={i} style={{ display: "flex", gap: 14, marginBottom: 14 }}>
                  <span style={{ height: 7, borderRadius: 3, background: "#16205b", width: `${w}%` }} />
                  <span style={{ height: 7, borderRadius: 3, background: "#16205b", flex: 1 }} />
                </div>
              ))}
              <div style={{ height: 2, background: "#16205b", margin: "22px 0 16px" }} />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><span style={{ fontSize: 13, fontWeight: 700, color: "#16205b" }}>TOTAL</span><span style={{ fontSize: 19, fontWeight: 700, color: "#16205b" }}>$42.10</span></div>
              <div style={{ height: 9, borderRadius: 2, background: "#52b846", width: "44%", margin: "14px 0 0 auto" }} />
            </div>
            {/* the scan */}
            <div className="sd-tint" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 0, background: "linear-gradient(180deg, rgba(82,184,70,0), rgba(82,184,70,.3))" }} />
            <div style={{ position: "absolute", inset: 0 }}>
              <div className="sd-line" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 4, background: "#52b846", boxShadow: "0 0 16px 4px rgba(82,184,70,.85)", opacity: 0 }} />
            </div>
            <span style={{ position: "absolute", left: 14, top: 12, width: 30, height: 30, borderLeft: "4px solid #0d44da", borderTop: "4px solid #0d44da" }} />
            <span style={{ position: "absolute", right: 14, top: 12, width: 30, height: 30, borderRight: "4px solid #0d44da", borderTop: "4px solid #0d44da" }} />
            <span style={{ position: "absolute", left: 14, bottom: 12, width: 30, height: 30, borderLeft: "4px solid #0d44da", borderBottom: "4px solid #0d44da" }} />
            <span style={{ position: "absolute", right: 14, bottom: 12, width: 30, height: 30, borderRight: "4px solid #0d44da", borderBottom: "4px solid #0d44da" }} />
          </div>
          <div style={{ position: "relative", margin: "22px auto 0", width: 120, height: 40 }}>
            <div className="sd-scan" style={{ position: "absolute", inset: 0, background: "#52b846", color: "#fff", fontSize: 17, fontWeight: 700, letterSpacing: ".06em", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 10 }}>SCAN</div>
            <div className="sd-done" style={{ position: "absolute", inset: 0, background: "#fff", color: "#2e7053", fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 10, opacity: 0 }}>✓ DONE</div>
          </div>
        </div>

        {/* Cash flow */}
        <div className="sd-c2" style={{ position: "absolute", left: 512, top: 150, width: 208, background: "#fff", padding: "20px 18px 18px", boxShadow: OFFSET, opacity: 0 }}>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#5b6275" }}>Cash flow</p>
          <p style={{ margin: "8px 0 0", fontSize: 25, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1, color: "#2e7053" }}>+$6,240.00</p>
          <div style={{ marginTop: 18, height: 120, display: "flex", alignItems: "flex-end", gap: 9, borderBottom: "1px solid #e3e7f2" }}>
            {BARS.map(([h, c], i) => <span key={i} style={{ flex: 1, height: `${h}%`, background: c }} />)}
          </div>
          <p style={{ margin: "10px 0 0", fontSize: 13, color: "#5b6275" }}>Last 7 months</p>
        </div>
        <svg className="sd-c2" width="100" height="90" viewBox="0 0 120 110" fill="none" style={{ position: "absolute", left: 590, top: 425, opacity: 0 }}>
          <path d="M4 100 L50 80 L62 90 L108 20" stroke="#52b846" strokeWidth="7" strokeLinecap="square" />
          <path d="M90 12 L112 12 L112 34" stroke="#52b846" strokeWidth="7" strokeLinecap="square" />
        </svg>

        {/* Sorted receipt */}
        <div className="sd-c4" style={{ position: "absolute", left: 520, top: 530, width: 190, background: "#fff", padding: "20px 18px", boxShadow: "0 18px 36px rgba(0,0,0,.3)", transform: "rotate(5deg)", opacity: 0 }}>
          <p style={{ margin: 0, fontFamily: "Consolas, 'Cascadia Mono', monospace", fontSize: 13, fontWeight: 600, letterSpacing: ".12em", color: "#5b6275" }}>RECEIPT</p>
          <p style={{ margin: "8px 0 0", fontSize: 17, fontWeight: 700 }}>Staples</p>
          <div style={{ height: 6, borderRadius: 3, background: "#c9d0e4", width: "80%", marginTop: 12 }} />
          <div style={{ height: 6, borderRadius: 3, background: "#c9d0e4", width: "55%", marginTop: 9 }} />
          <p style={{ margin: "14px 0 0", fontFamily: "Consolas, 'Cascadia Mono', monospace", fontSize: 22, fontWeight: 600 }}>$42.10</p>
          <p style={{ margin: "10px 0 0", display: "inline-block", background: "#e6f4e3", color: "#2e7053", fontSize: 12, fontWeight: 600, padding: "4px 10px", borderRadius: 999 }}>Office supplies</p>
        </div>
      </div>
    </div>
  )
}
