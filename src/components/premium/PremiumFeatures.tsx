import type { PremiumFeatureKey } from '../../lib/premiumAnalytics';

export const premiumFeatures = {
  live: { label: 'Shared live flights', description: 'Join the featured departure with other travelers. Everyone starts on the same countdown, and the map updates as FlyItalyADSB receives new positions from the aircraft.' },
  replay: { label: 'Recorded routes', description: 'Choose a marked departure to replay a real aircraft’s past route. The map fits the recording to your focus session, so you can fly it whenever you’re ready to study.' },
  map: { label: 'Route map', description: 'Pick your departure airport and set how long you want to focus. Browse the airports that fit that time and select one directly on the map.' },
  passport: { label: 'Passport map and activity', description: 'See your flight routes on a world map alongside your busiest study days, focus by week, and personal records. Download the passport as a PNG to keep or share.' },
  seat: { label: 'Seat selection', description: 'Choose your seat on the virtual cabin map before you start the timer. Your seat number appears on your boarding pass and in the flight tracker.' },
  sound: { label: 'Engine hum', description: 'Play a steady cabin engine sound during your focus session. Turn it on in the tracker and adjust the volume there.' },
} as const;

export type PremiumFeature = PremiumFeatureKey;

export function PremiumMark() {
  return <span className="inline-flex shrink-0 items-center gap-1 rounded border border-gold/30 bg-gold/10 px-1.5 py-0.5 font-mono text-[0.6rem] font-semibold uppercase tracking-wider text-gold"><span aria-hidden="true">✦</span> Premium</span>;
}

