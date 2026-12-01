import { usePremiumUpgrade } from './PrivatePreview';
import { PremiumMark, premiumFeatures, type PremiumFeature } from './PremiumUpgrade';

export default function LockedPremium({ items }: { items: PremiumFeature[] }) {
  const upgrade = usePremiumUpgrade();
  if (!upgrade) return null;
  return <div className="divide-y divide-gold/10 rounded-lg border border-gold/10 bg-gold/[0.025]">
    {items.map(item => (
      <button key={item} type="button" onClick={() => upgrade(item)} aria-haspopup="dialog"
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-muted-white/75 transition-colors hover:bg-gold/5 hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold sm:text-sm">
        <span>{premiumFeatures[item].label}</span><PremiumMark />
      </button>
    ))}
  </div>;
}
