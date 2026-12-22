import { useEffect, useState } from "react"
import { useReportData } from "../../../hooks/useReportData"
import { Paper, ReportShell, YearPicker } from "./ReportShell"

const NOTES: { title: string; body: string }[] = [
  { title: "Basis of accounting", body: "These statements are prepared on the accrual basis. Revenue is recorded when it is earned and expenses when they are incurred, whatever the date of payment." },
  { title: "Reporting currency", body: "All amounts are in Canadian dollars." },
  { title: "Sales tax", body: "GST/HST is reported separately in the sales tax report and is not part of revenue or expenses." },
  { title: "Source of the figures", body: "The figures come from posted journal entries only. Drafts and voided entries are left out." },
]

export default function NotesReport() {
  const { acct, company } = useReportData()
  const [year, setYear] = useState(new Date().getFullYear())
  const [extra, setExtra] = useState("")
  const key = `tb_report_notes_${acct.businessId || "x"}_${year}`

  useEffect(() => {
    try {
      setExtra(localStorage.getItem(key) || "")
    } catch {
      setExtra("")
    }
  }, [key])

  function change(v: string) {
    setExtra(v)
    try {
      localStorage.setItem(key, v)
    } catch {
      // storage can be blocked; the text stays on screen
    }
  }

  return (
    <ReportShell
      title="Notes to the statements"
      blurb="Standard wording for the basis of accounting. Add anything else your accountant needs."
      controls={<YearPicker year={year} onChange={setYear} />}
    >
      <Paper company={company} title="Notes to the Financial Statements" period={`Year ended December 31, ${year}`}>
        <div className="pt-4 flex flex-col gap-5 text-[14px] leading-relaxed text-gray-700">
          {NOTES.map((n, i) => (
            <div key={n.title}>
              <div className="font-bold text-black mb-0.5">{i + 1}. {n.title}</div>
              {n.body}
            </div>
          ))}
          {extra.trim() && (
            <div>
              <div className="font-bold text-black mb-0.5">{NOTES.length + 1}. Additional notes</div>
              <div className="whitespace-pre-wrap">{extra}</div>
            </div>
          )}
        </div>
      </Paper>
      <div className="mt-5 rounded-2xl border border-gray-200 bg-white p-5">
        <label htmlFor="extra-notes" className="block text-[14px] font-semibold mb-2">Additional notes</label>
        <textarea
          id="extra-notes"
          value={extra}
          onChange={(e) => change(e.target.value)}
          rows={4}
          placeholder="For example: capital asset policy, related party transactions"
          className="w-full rounded-xl border border-gray-300 bg-white p-3 text-[14px]"
        />
        <p className="mt-2 text-[12px] text-gray-500">Saved on this device only for now.</p>
      </div>
    </ReportShell>
  )
}
