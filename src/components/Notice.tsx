import type { ReactNode } from "react";

export function Notice({ tone, title, children }: { tone: "warn" | "error" | "ok"; title: string; children: ReactNode }) {
  const styles = {
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-100",
    error: "border-red-500/40 bg-red-500/10 text-red-100",
    ok: "border-emerald-500/40 bg-emerald-500/10 text-emerald-100",
  }[tone];
  return (
    <div className={`rounded-xl border p-4 text-sm ${styles}`} role={tone === "error" ? "alert" : "status"}>
      <p className="font-semibold">{title}</p>
      <div className="mt-1 opacity-90">{children}</div>
    </div>
  );
}
