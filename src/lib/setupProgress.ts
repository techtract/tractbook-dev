export interface SetupFacts {
  customers: number
  documents: number // estimates + invoices
  receipts: number
  paymentsConnected: boolean
  cardSaved: boolean // also true for early customers, who have nothing to pay
}

export interface SetupStep {
  key: "business" | "customer" | "document" | "receipt" | "payments" | "card"
  label: string
  done: boolean
  weight: number // share of the progress bar, adding up to 100
  path: string
}

export interface SetupProgress {
  steps: SetupStep[]
  doneCount: number
  percent: number
  next: SetupStep | null
  complete: boolean
}

// The first-run checklist shown on the dashboard. Creating the business happens during
// onboarding, so a person who can see the dashboard has always finished that step.
export function getSetupProgress(f: SetupFacts): SetupProgress {
  const steps: SetupStep[] = [
    { key: "business", weight: 50, label: "Create your business", done: true, path: "/business" },
    { key: "customer", weight: 10, label: "Add your first customer", done: f.customers > 0, path: "/customers/new" },
    { key: "document", weight: 10, label: "Create an estimate or invoice", done: f.documents > 0, path: "/estimates/new" },
    { key: "receipt", weight: 5, label: "Scan your first receipt", done: f.receipts > 0, path: "/ocr/scan" },
    { key: "payments", weight: 5, label: "Get paid faster", done: f.paymentsConnected, path: "/business" },
    { key: "card", weight: 20, label: "Add your card", done: f.cardSaved, path: "/billing" },
  ]
  const doneCount = steps.filter((s) => s.done).length
  return {
    steps,
    doneCount,
    percent: steps.reduce((sum, s) => sum + (s.done ? s.weight : 0), 0),
    next: steps.find((s) => !s.done) ?? null,
    complete: doneCount === steps.length,
  }
}
