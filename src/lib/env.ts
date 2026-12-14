export const DEV_MODE = import.meta.env.VITE_DEV_MODE === "true";
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "";
