// Vite folds DEV to false in a production build.
export const privatePreviewEmail = import.meta.env?.DEV
  ? import.meta.env.VITE_PRIVATE_PREVIEW_EMAIL?.trim().toLowerCase() as string | undefined
  : undefined;
