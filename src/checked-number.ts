// Every printed metric states where the number came from and whether it is checked
// or held. Trust statuses from reconcile map onto those two words so the CLI,
// reports and the dashboard use one line.

export type CheckWord = 'checked' | 'held'
export type TrustLike = { status: string; line: string }

export const SOURCE_LABEL: Record<string, string> = {
  shopify: 'Shopify',
  klaviyo: 'Klaviyo',
  ga4: 'GA4',
  stripe: 'Stripe',
  meta: 'Meta Ads',
  hubspot: 'HubSpot',
}

export function sourceFromNeeds(needs: readonly string[] | undefined, saved = false): string {
  if (saved) return 'saved SQL on this machine'
  const labels = (needs ?? []).map((s) => SOURCE_LABEL[s] ?? s).filter(Boolean)
  if (!labels.length) return 'this workspace'
  if (labels.length === 1) return labels[0]!
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

export function checkFromTrust(trust: TrustLike | null | undefined, holdReason?: string | null): { check: CheckWord; held_reason: string | null } {
  if (holdReason) return { check: 'held', held_reason: holdReason }
  if (!trust) return { check: 'held', held_reason: 'Numbers not checked yet. Run cosmic reconcile.' }
  switch (trust.status) {
    case 'passed':
    case 'freshness_only':
    case 'fresh':
      return { check: 'checked', held_reason: null }
    case 'failed':
    case 'unchecked':
    case 'unreferenced':
    case 'stale':
      return { check: 'held', held_reason: trust.line }
    default:
      return { check: 'held', held_reason: trust.line || 'Check status is not known.' }
  }
}

export function formatCheck(check: CheckWord, reason: string | null | undefined): string {
  return check === 'held' ? `held: ${reason || 'held with no reason given'}` : 'checked'
}

export function formatCheckedMetric(r: {
  title: string
  saved?: boolean
  days: number
  shown: string
  detail?: string
  source: string
  check: CheckWord
  held_reason?: string | null
}): string {
  const detail = r.detail ? `. ${r.detail}` : ''
  return `${r.title}${r.saved ? ' (saved by the owner)' : ''}, last ${r.days} days: ${r.shown}${detail}. Source: ${r.source}. Check: ${formatCheck(r.check, r.held_reason)}.`
}

export function withCheckedFields<T extends { trust?: TrustLike | null; status?: string; detail?: string }>(
  result: T,
  source: string,
  holdReason?: string | null,
): T & { source: string; check: CheckWord; held_reason: string | null } {
  const held = holdReason ?? (result.status === 'held' ? result.detail || 'held' : null)
  const mapped = checkFromTrust(result.trust, held)
  return { ...result, source, check: mapped.check, held_reason: mapped.held_reason }
}
