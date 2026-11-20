import { useState } from "react"
import { Wordmark } from "../../components/ui/Wordmark"
import { supabase } from "../../lib/supabase"

const EXPENSE_RANGES = [
  "Under $5,000",
  "$5,000 to $20,000",
  "$20,000 to $50,000",
  "$50,000 to $100,000",
  "Over $100,000",
]

const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const inputClass =
  "h-[46px] w-full rounded-lg border border-[#d9d9d9] bg-white px-4 text-[15px] text-[#1a1a1a] outline-none placeholder:text-[#a3a3a3] focus:border-[#002df8] focus:ring-2 focus:ring-[#002df8]/20"

function Photo({ src, className }: { src: string; className: string }) {
  return (
    <div className="rounded-xl p-[2px]" style={{ background: "linear-gradient(135deg, #52b846, #1f6fe0)" }}>
      <img src={src} alt="" className={`block w-full rounded-[10px] object-cover ${className}`} />
    </div>
  )
}

export default function BookDemo() {
  const [name, setName] = useState("")
  const [company, setCompany] = useState("")
  const [jobTitle, setJobTitle] = useState("")
  const [email, setEmail] = useState("")
  const [expenses, setExpenses] = useState("")
  const [agreed, setAgreed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const canSubmit =
    name.trim() && company.trim() && jobTitle.trim() && EMAIL_OK.test(email.trim()) && expenses && agreed && !loading

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setLoading(true)
    setError(null)
    const { error: insertError } = await supabase.from("demo_requests").insert({
      name: name.trim(),
      company: company.trim(),
      job_title: jobTitle.trim(),
      email: email.trim().toLowerCase(),
      monthly_expenses: expenses,
      agreed: true,
    })
    setLoading(false)
    if (insertError) {
      setError("We could not send your request. Please try again in a moment.")
      return
    }
    setDone(true)
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* form side */}
      <div className="flex flex-col items-center justify-center bg-[#f4f4f4] px-6 py-12">
        <a href="/" aria-label="Tractbook" className="mb-10 inline-block">
          <Wordmark className="block h-10 w-auto" />
        </a>

        <div className="w-full max-w-[494px] rounded-2xl bg-white p-8 text-[#1a1a1a] shadow-[0_8px_30px_rgba(0,0,0,0.08)]">
          {done ? (
            <div className="py-6 text-center">
              <h1 className="text-[26px] font-semibold">Thank you, {name.trim().split(" ")[0]}</h1>
              <p className="mt-3 text-[15px] leading-relaxed text-[#555]">
                We have your request and will get in touch at <span className="font-semibold text-[#1a1a1a]">{email.trim()}</span>.
              </p>
              <a href="/" className="mt-8 inline-block rounded-md bg-[#2c2c2c] px-8 py-3 text-[15px] font-semibold text-white">
                Back to Tractbook
              </a>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <h1 className="mb-5 text-center text-[26px] font-medium">Get your Free Trial</h1>

              <div className="space-y-5">
                <div>
                  <label htmlFor="bd-name" className="mb-1.5 block text-[15px]">Name*</label>
                  <input id="bd-name" className={inputClass} placeholder="Write here" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="bd-company" className="mb-1.5 block text-[15px]">Company name*</label>
                    <input id="bd-company" className={inputClass} placeholder="Write here" autoComplete="organization" value={company} onChange={(e) => setCompany(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="bd-title" className="mb-1.5 block text-[15px]">Your Position*</label>
                    <input id="bd-title" className={inputClass} placeholder="Write here" autoComplete="organization-title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
                  </div>
                </div>

                <div>
                  <label htmlFor="bd-email" className="mb-1.5 block text-[15px]">Professional email*</label>
                  <input id="bd-email" type="email" className={inputClass} placeholder="Write here" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>

                <div>
                  <label htmlFor="bd-exp" className="mb-1.5 block text-[15px]">Monthly operational expenses*</label>
                  <div className="relative">
                    <select
                      id="bd-exp"
                      value={expenses}
                      onChange={(e) => setExpenses(e.target.value)}
                      className={`${inputClass} appearance-none pr-10 ${expenses ? "" : "text-[#a3a3a3]"}`}
                    >
                      <option value="">Please select</option>
                      {EXPENSE_RANGES.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                    <svg className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#1a1a1a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2.5 5l4.5 4.5L11.5 5" />
                    </svg>
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-3 text-[14.5px] leading-snug">
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#002df8]" />
                  <span>
                    I agree to the Tractbook <a href="/privacy" target="_blank" rel="noreferrer" className="underline">Privacy Policy</a> and{" "}
                    <a href="/terms" target="_blank" rel="noreferrer" className="underline">Data Usage</a>.
                  </span>
                </label>

                {error && <p className="text-[14px] text-red-600">{error}</p>}

                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="h-11 w-full rounded-md bg-[#2c2c2c] text-[15px] font-medium text-white hover:bg-black disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? "Sending..." : "Book now"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* picture side */}
      <div
        className="relative overflow-hidden px-6 py-12 text-white lg:px-[90px] lg:py-[110px]"
        style={{
          background:
            "radial-gradient(620px 460px at 50% 62%, rgba(13,68,218,0.45), transparent 70%), radial-gradient(420px 340px at 88% 34%, rgba(82,184,70,0.28), transparent 70%), radial-gradient(700px 300px at 50% 100%, rgba(18,28,64,0.9), transparent 75%), #000000",
        }}
      >
        <div className="mx-auto max-w-[520px]">
          <p className="text-[22px]">Resources</p>
          <p className="mt-1 text-[28px] leading-[1.3] md:text-[32px]">
            By using our software, you train AI so it can help{" "}
            <span
              className="bg-clip-text text-transparent [-webkit-box-decoration-break:clone] [box-decoration-break:clone]"
              style={{ backgroundImage: "linear-gradient(90deg, #2f8f86 0%, #52b846 38%, #1f6fe0 90%)" }}
            >
              your business become increasingly intelligent
            </span>{" "}
            and efficient.
          </p>

          <div className="mt-10 grid grid-cols-2 gap-4">
            <div className="mt-9 space-y-4">
              <Photo src="/demo/demo-team.jpg" className="aspect-[3/2]" />
              <Photo src="/demo/demo-cafe.jpg" className="aspect-[4/5]" />
            </div>
            <div className="space-y-4">
              <Photo src="/demo/demo-family.jpg" className="aspect-[4/5]" />
              <Photo src="/demo/demo-sofa.jpg" className="aspect-[3/2]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
