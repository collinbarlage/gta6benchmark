import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id?: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile failed to load")));
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("Turnstile failed to load"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export interface TurnstileHandle {
  reset(): void;
}

interface Props {
  siteKey: string;
  onToken: (token: string | null) => void;
  onError?: (message: string) => void;
  ref?: Ref<TurnstileHandle>;
}

/**
 * Cloudflare Turnstile. Configure the widget as "Managed" in the Cloudflare dashboard;
 * with appearance "interaction-only" most visitors never see it.
 */
export function Turnstile({ siteKey, onToken, onError, ref }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const cbs = useRef({ onToken, onError });
  cbs.current = { onToken, onError };

  useImperativeHandle(ref, () => ({
    reset() {
      cbs.current.onToken(null);
      if (widgetId.current) window.turnstile?.reset(widgetId.current);
    },
  }));

  useEffect(() => {
    let cancelled = false;
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !el.current) return;
        widgetId.current = ts.render(el.current, {
          sitekey: siteKey,
          action: "submit_benchmark",
          appearance: "interaction-only",
          theme: "dark",
          callback: (t: string) => cbs.current.onToken(t),
          "expired-callback": () => cbs.current.onToken(null),
          "error-callback": () => {
            cbs.current.onToken(null);
            cbs.current.onError?.("Bot check could not complete. Disable blockers for challenges.cloudflare.com and retry.");
          },
        });
      })
      .catch((e: Error) => cbs.current.onError?.(e.message));
    return () => {
      cancelled = true;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey]);

  return <div ref={el} />;
}
