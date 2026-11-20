import { useNavigate } from "react-router-dom"
import { Wordmark } from "../../components/ui/Wordmark"
import ScanDemo from "../../components/auth/ScanDemo"

const POINTS = [
  "AR agent follows up on unpaid invoices and matches the payments",
  "AP agent reads your bills and receipts and sorts them for you",
  "Cash flow, balance and net income, always up to date",
]

function Tick() {
  return (
    <svg width="26" height="26" viewBox="0 0 20 20" fill="none" aria-hidden="true" className="shrink-0">
      <circle cx="10" cy="10" r="10" fill="rgba(255,255,255,0.16)" />
      <path d="M5.5 10.5l3 3 6-6.5" stroke="#52b846" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Black base, soft green at the top right, shady blue and green in the lower half. */
const BACKGROUND = [
  "radial-gradient(900px 520px at 88% 6%, rgba(82,184,70,0.26), transparent 65%)",
  "radial-gradient(1100px 760px at 6% 108%, rgba(13,68,218,0.55), transparent 62%)",
  "radial-gradient(900px 640px at 104% 100%, rgba(46,112,83,0.6), transparent 62%)",
  "radial-gradient(800px 600px at 55% 72%, rgba(0,45,248,0.22), transparent 70%)",
  "#000000",
].join(", ")

export default function Welcome() {
  const navigate = useNavigate()

  return (
    <div className="relative min-h-screen overflow-hidden bg-black text-white" style={{ background: BACKGROUND }}>
      <div className="mx-auto flex min-h-screen w-full max-w-[1728px] flex-col px-6 py-8 md:px-12 xl:px-[120px] xl:py-[52px]">
        <header>
          <a href="/" aria-label="Tractbook" className="inline-block">
            <Wordmark variant="light" className="block h-9 w-auto md:h-11" />
          </a>
        </header>

        <main className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-6 lg:py-6">
          <section className="order-1 max-w-[800px]">
            <h1 className="text-balance text-[40px] font-semibold leading-[1.06] tracking-[-0.03em] md:text-[60px] xl:text-[78px]">
              AR/AP is messy and your books should not be
            </h1>
            <p className="mt-6 max-w-[690px] text-lg leading-[1.45] text-white/90 md:text-[22px] xl:text-[26px]">
              Your AR and AP agents take on the chasing, matching and sorting, so the mess stops landing on you.
            </p>

            <div className="mt-9 flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:gap-8">
              <button
                type="button"
                onClick={() => navigate("/sign-up")}
                className="rounded-md bg-[#002df8] px-10 py-[18px] text-lg font-semibold text-white shadow-lg shadow-black/40 hover:brightness-110 md:text-[20px]"
              >
                Get started
              </button>
              <button
                type="button"
                onClick={() => navigate("/book-a-demo")}
                className="flex items-center gap-2.5 text-lg font-semibold text-white underline decoration-2 underline-offset-[6px] hover:text-white/80 md:text-[20px]"
              >
                See how Tractbook works
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 10h14M11 4l6 6-6 6" />
                </svg>
              </button>
            </div>

            <ul className="mt-10 space-y-4">
              {POINTS.map((p) => (
                <li key={p} className="flex items-center gap-3.5 text-base text-white/90 md:text-[19px]">
                  <Tick />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="order-2 w-full">
            <ScanDemo />
          </section>
        </main>

        <footer className="pb-2 text-[12px] text-white/70">
          <a href="/terms" className="underline">Terms of Use</a>
          <span className="mx-2">·</span>
          <a href="/privacy" className="underline">Privacy Policy</a>
        </footer>
      </div>
    </div>
  )
}
