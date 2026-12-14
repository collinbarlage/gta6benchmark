import { DEVICE_TOKEN_KEY } from "../shared/constants";

/** Anonymous per-browser ID. Only its HMAC is stored server-side. */
export function getDeviceToken(): string {
  let token = localStorage.getItem(DEVICE_TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem(DEVICE_TOKEN_KEY, token);
  }
  return token;
}

/** After erasure, start fresh so new submissions aren't linked to the old ID. */
export function rotateDeviceToken(): string {
  const token = crypto.randomUUID();
  localStorage.setItem(DEVICE_TOKEN_KEY, token);
  return token;
}
