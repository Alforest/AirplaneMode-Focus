export const brainfmUrl = 'https://www.brain.fm/focusflight';
export const placements = { homepage: true, boarding_pass: true };
export type Placement = keyof typeof placements;

export function placementEnabled(placement: Placement, enabled = placements): boolean {
  return enabled[placement];
}
