export const hostedPremium = import.meta.env?.VITE_PREMIUM_HOSTED === 'true';
export const privatePreviewEmail = import.meta.env?.DEV
  ? import.meta.env.VITE_PRIVATE_PREVIEW_EMAIL?.trim().toLowerCase() as string | undefined
  : undefined;

export const privatePremiumFlights = !!privatePreviewEmail || (hostedPremium && import.meta.env.VITE_PREMIUM_PUBLIC !== 'true');
