export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
export const GOOGLE_API_KEY = (import.meta.env.VITE_GOOGLE_API_KEY ?? '').trim();
export const GOOGLE_PROJECT_NUMBER = (import.meta.env.VITE_GOOGLE_PROJECT_NUMBER ?? '').trim();

export const isGoogleConfigured = (): boolean => Boolean(GOOGLE_CLIENT_ID);
export const isPickerConfigured = (): boolean =>
  Boolean(GOOGLE_CLIENT_ID && GOOGLE_API_KEY && GOOGLE_PROJECT_NUMBER);
