import { supabase } from "./supabase"

// The business's own Stripe account, used to collect money from its clients.
// (Paying for Tractbook itself is separate, see lib/billing.ts.)
export interface ConnectStatus {
  connected: boolean
  ready: boolean | null // null: connected, but Stripe couldn't be asked just now
}

export type ConnectState = "not_connected" | "unfinished" | "ready" | "connected"

export function connectState(s: ConnectStatus): ConnectState {
  if (!s.connected) return "not_connected"
  if (s.ready === null) return "connected"
  return s.ready ? "ready" : "unfinished"
}

const FALLBACK = "We couldn't reach Stripe. Please try again."

async function call(body: Record<string, string>) {
  const { data, error } = await supabase.functions.invoke("stripe-connect-onboarding", { body })
  if (!error) return { data, problem: data?.error ? String(data.error) : null }
  try {
    const reply = await (error as { context?: Response }).context?.json()
    return { data: null, problem: (reply?.error as string) || FALLBACK }
  } catch {
    return { data: null, problem: FALLBACK }
  }
}

export async function loadConnectStatus(): Promise<{ status: ConnectStatus | null; problem: string | null }> {
  const { data, problem } = await call({ action: "status" })
  if (problem || typeof data?.connected !== "boolean") return { status: null, problem: problem || FALLBACK }
  return { status: data as ConnectStatus, problem: null }
}

// Sends the owner to Stripe to set up or update their account. Returns a message if it couldn't.
export async function openConnect(): Promise<string | null> {
  const { data, problem } = await call({ action: "link" })
  if (problem || !data?.url) return problem || FALLBACK
  window.location.assign(data.url)
  return null
}
