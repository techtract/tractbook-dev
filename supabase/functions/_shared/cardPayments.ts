// Can this connected Stripe account be charged by card right now?
// An account can finish onboarding without the card_payments capability, so check that and nothing else.
export async function canTakeCards(accountId: string | null | undefined): Promise<boolean> {
  if (!accountId) return false
  try {
    const res = await fetch(`https://api.stripe.com/v1/accounts/${accountId}`, {
      headers: { Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")!}` },
    })
    if (!res.ok) return false
    const account = await res.json()
    return account.capabilities?.card_payments === "active"
  } catch (e) {
    console.log("Could not check card payments:", String(e))
    return false
  }
}
