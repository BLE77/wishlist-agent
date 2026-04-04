const FUNDING_KIND_MAP = new Map([
  ['crypto_deposit', 'treasury_top_up'],
  ['treasury_deposit', 'treasury_top_up'],
  ['wallet_top_up', 'treasury_top_up'],
  ['manual_credit', 'treasury_top_up'],
  // Compatibility for launch/onboarding payloads; crypto deposit is the active path.
  ['moonpay_deposit', 'treasury_top_up'],
  ['treasury_gift', 'treasury_gift'],
  ['item_gift', 'item_gift'],
]);

export function normalizeFundingKind(type) {
  return FUNDING_KIND_MAP.get(String(type || '').toLowerCase()) || 'unknown';
}

export function summarizeFundingEvents(fundingEvents = []) {
  const sorted = [...fundingEvents].sort((left, right) => {
    return new Date(right.createdAt ?? 0).getTime() - new Date(left.createdAt ?? 0).getTime();
  });

  const counts = {
    treasuryTopUps: 0,
    treasuryGifts: 0,
    itemGifts: 0,
    unknown: 0,
  };

  for (const event of sorted) {
    const kind = normalizeFundingKind(event.type);
    if (kind === 'treasury_top_up') counts.treasuryTopUps += 1;
    else if (kind === 'treasury_gift') counts.treasuryGifts += 1;
    else if (kind === 'item_gift') counts.itemGifts += 1;
    else counts.unknown += 1;
  }

  const latest = sorted[0] || null;
  const latestKind = latest ? normalizeFundingKind(latest.type) : null;

  return {
    counts,
    latest,
    latestKind,
    hasTreasuryFunding: counts.treasuryTopUps > 0 || counts.treasuryGifts > 0 || counts.itemGifts > 0,
  };
}
