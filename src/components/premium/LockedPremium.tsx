import type { PremiumSurface } from '../../lib/premiumAnalytics';
import { usePremiumUpgrade } from './PrivatePreview';
import { PremiumMark, premiumFeatures, type PremiumFeature } from './PremiumFeatures';

export default function LockedPremium({ items, surface }: { items: PremiumFeature[]; surface: PremiumSurface }) {
  const upgrade = usePremiumUpgrade();
  if (!upgrade) return null;
  return <div className="divide-y divide-gold/10 rounded-lg border border-gold/10 bg-gold/[0.025]">
    {items.map(item => (
      <button key={item} type="button" onClick={() => upgrade({ feature: item, surface })} aria-haspopup="dialog" title={premiumFeatures[item].description}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-muted-white/75 transition-colors hover:bg-gold/5 hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold sm:text-sm">
        <span>{premiumFeatures[item].label}</span><PremiumMark />
      </button>
    ))}
  </div>;
}
