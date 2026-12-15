import { useEffect, useRef, useState, type ReactNode } from "react";
import { Notice } from "../components/Notice";
import { ApiClientError, deleteMyData } from "../lib/api";
import { getDeviceToken, rotateDeviceToken } from "../lib/deviceToken";
import { invalidateSummaries } from "../lib/summaries";
import { DEVICE_TOKEN_KEY, IP_HASH_RETENTION_DAYS, RATE_LIMIT_MAX } from "../shared/constants";

export function Privacy() {
  return (
    <article className="mx-auto max-w-3xl space-y-8 text-night-300">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Privacy policy</h1>
        <p className="mt-1 text-sm text-night-500">Short version: we store hardware + FPS numbers, and hashes we can't reverse.</p>
      </header>

      <Section title="What we collect">
        <p>When you submit a benchmark we store:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Your hardware and settings: GPU, CPU, RAM, resolution, upscaler, frame generation, preset, compatibility layer, version and launcher.</li>
          <li>Your results: average FPS and 1% low FPS.</li>
          <li>
            A <strong>device hash</strong>: your browser generates a random ID (stored in <code>localStorage</code> as{" "}
            <code>{DEVICE_TOKEN_KEY}</code>). We store only a keyed HMAC-SHA256 hash of it, used to replace rather than
            duplicate your entries and to let you delete them.
          </li>
          <li>
            An <strong>IP hash</strong>: a keyed HMAC-SHA256 of your IP address, used for abuse prevention. It is set to
            null {IP_HASH_RETENTION_DAYS} days after your last submission.
          </li>
          <li>
            A short-lived <strong>rate-limit counter</strong> keyed by the IP hash (max {RATE_LIMIT_MAX} submissions per
            hour), automatically deleted after about an hour.
          </li>
        </ul>
        <p>We don't use accounts, cookies for tracking, analytics, or ads. Raw IP addresses are never stored.</p>
      </Section>

      <Section title="What's public">
        <p>
          Only aggregates: per layer + GPU + resolution we publish the sample count, FPS sums and an FPS histogram.
          Individual submissions, hashes and CPU/RAM details are never readable by the public.
        </p>
      </Section>

      <Section title="Third parties">
        <p>
          <strong>Cloudflare Turnstile</strong> checks that submissions come from a human; Cloudflare processes your
          request for this. <strong>Google Firebase</strong> (Cloud Functions, Firestore and Hosting) stores and serves
          the data. Both act as processors for this site.
        </p>
      </Section>

      <Section title="Not a download site">
        <p>
          This site is community hardware telemetry only. It does not host, link to or endorse any game files, ROMs,
          torrents or leaked builds. It is not affiliated with Rockstar Games or Take-Two Interactive.
        </p>
      </Section>

      <Section title="Your rights">
        <p>
          You can erase everything submitted from this browser at any time below. Because we only hold a hash of your
          browser's random ID, we can't find your data any other way: if you clear site data first, we can no longer
          link old submissions to you.
        </p>
      </Section>

      <DeleteMyData />
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 leading-relaxed">
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      {children}
    </section>
  );
}

function DeleteMyData() {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [tokenPreview] = useState(() => getDeviceToken().slice(0, 8));
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (location.hash === "#delete") section.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (confirming) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirming]);

  async function run() {
    setBusy(true);
    try {
      const res = await deleteMyData(getDeviceToken());
      rotateDeviceToken();
      invalidateSummaries();
      setResult({
        tone: "ok",
        text:
          res.deleted === 0
            ? "There were no submissions linked to this browser. Your browser ID has been reset anyway."
            : `Deleted ${res.deleted} submission${res.deleted === 1 ? "" : "s"} and removed them from the leaderboard. Your browser ID has been reset.`,
      });
    } catch (err) {
      setResult({ tone: "error", text: (err as ApiClientError).message });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <section id="delete" ref={section} className="space-y-4 rounded-xl border border-red-500/30 bg-red-500/5 p-5">
      <div>
        <h2 className="text-lg font-semibold text-white">Delete my data</h2>
        <p className="mt-1 text-sm">
          Permanently deletes every benchmark submitted from this browser (ID <code>{tokenPreview}…</code>) and removes
          them from the public aggregates.
        </p>
      </div>
      {result && (
        <Notice tone={result.tone} title={result.tone === "ok" ? "Done" : "Couldn't delete"}>
          {result.text}
        </Notice>
      )}
      <button className="btn-danger" onClick={() => setConfirming(true)} disabled={busy}>
        Delete my data
      </button>

      <dialog
        ref={dialog}
        onClose={() => setConfirming(false)}
        className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-night-700 bg-night-900 p-6 text-night-200 backdrop:bg-black/70"
      >
        <h3 className="text-lg font-semibold text-white">Delete all your submissions?</h3>
        <p className="mt-2 text-sm text-night-400">This can't be undone. Your entries will disappear from the leaderboard immediately.</p>
        <div className="mt-6 flex justify-end gap-3">
          <button className="btn-secondary" onClick={() => setConfirming(false)} disabled={busy} autoFocus>
            Cancel
          </button>
          <button className="btn-danger" onClick={run} disabled={busy}>
            {busy ? "Deleting…" : "Yes, delete everything"}
          </button>
        </div>
      </dialog>
    </section>
  );
}
