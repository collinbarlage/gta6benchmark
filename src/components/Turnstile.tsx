import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  execute(id: string): void;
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
  /** Run the challenge. No-op while one is running or a token is held. */
  execute(): void;
  /** Drop the current token; the next execute() runs a fresh challenge. */
  reset(): void;
}

interface Props {
  siteKey: string;
  onToken: (token: string | null) => void;
  onError?: (message: string) => void;
  /** Fires when a challenge starts running. */
  onRunning?: () => void;
  ref?: Ref<TurnstileHandle>;
}

type Phase = "idle" | "running" | "done";

/**
 * Cloudflare Turnstile. Configure the widget as "Managed" in the Cloudflare dashboard;
 * with appearance "interaction-only" most visitors never see it.
 *
 * Uses execution "execute": the script loads on mount but no challenge runs until the
 * parent calls execute(), so page views and refreshes don't cost a check.
 */
export function Turnstile({ siteKey, onToken, onError, onRunning, ref }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const phase = useRef<Phase>("idle");
  // execute() called before the script finished loading; run it once rendered.
  const queued = useRef(false);
  const cbs = useRef({ onToken, onError, onRunning });
  cbs.current = { onToken, onError, onRunning };

  function run() {
    if (phase.current !== "idle") return;
    if (!widgetId.current || !window.turnstile) {
      queued.current = true;
      return;
    }
    phase.current = "running";
    cbs.current.onRunning?.();
    window.turnstile.execute(widgetId.current);
  }

  function clear() {
    queued.current = false;
    phase.current = "idle";
    if (widgetId.current) window.turnstile?.reset(widgetId.current);
  }

  useImperativeHandle(ref, () => ({
    execute: run,
    reset() {
      clear();
      cbs.current.onToken(null);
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
          execution: "execute",
          // We re-execute ourselves when the form is still complete, so don't let the
          // widget refresh in the background.
          "refresh-expired": "never",
          theme: "dark",
          callback: (t: string) => {
            phase.current = "done";
            cbs.current.onToken(t);
          },
          "expired-callback": () => {
            clear();
            cbs.current.onToken(null);
          },
          "error-callback": () => {
            clear();
            cbs.current.onToken(null);
            cbs.current.onError?.("Bot check could not complete. Disable blockers for challenges.cloudflare.com and retry.");
          },
        });
        if (queued.current) {
          queued.current = false;
          run();
        }
      })
      .catch((e: Error) => cbs.current.onError?.(e.message));
    return () => {
      cancelled = true;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
      phase.current = "idle";
    };
  }, [siteKey]);

  return <div ref={el} />;
}
