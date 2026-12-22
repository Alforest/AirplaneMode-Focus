import { hostedPremium } from './privatePreview';
import { useAuthStore } from '../store/authStore';
import { track } from './analytics';

export type PremiumFeatureKey = 'live' | 'replay' | 'map' | 'passport' | 'seat' | 'sound';
export type PremiumSurface = 'home_board' | 'airport_board' | 'passport' | 'boarding_pass' | 'tracker' | 'shared_tracker';
export type PremiumEntry = { feature: PremiumFeatureKey; surface: PremiumSurface };

export function trackPremium(event: 'premium_offer_opened' | 'premium_feature_used', entry: PremiumEntry): void;
export function trackPremium(event: 'premium_checkout_started' | 'premium_checkout_opened' | 'premium_checkout_completed',
  entry: PremiumEntry & { currency: 'usd' | 'eur'; checkout_mode: 'live' | 'test' }): void;
export function trackPremium(event: string, entry: PremiumEntry): void {
  track(event, {
    ...entry,
    signed_in: !!useAuthStore.getState().user,
    premium_environment: import.meta.env.DEV || (hostedPremium && import.meta.env.VITE_PREMIUM_ANALYTICS_ENV !== 'production') ? 'preview' : 'production',
  });
}
