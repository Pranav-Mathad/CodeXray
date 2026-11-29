// The landing page's import box: paste a public repository link and `codexray serve` runs
// every stage on it. Shown only when the page is served by `codexray serve`.
import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { FOCUS, cn } from "../../components/cx/cn";
import { repoPath } from "../../cx/address";
import {
  type ImportJob,
  type ImportService,
  importJob,
  importService,
  startImport,
} from "../../data/importer";

/** How often a running import is asked for its state, in milliseconds. */
const POLL_MS = 2000;

/** The repository's report, loaded fresh so the new bundle is in the list. */
function openReport(repoId: string) {
  window.location.hash = `#${repoPath(repoId)}`;
  window.location.reload();
}

function Steps({ job }: { job: ImportJob }) {
  const at = job.step ? job.steps.indexOf(job.step) : -1;
  return (
    <ol className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs" aria-label="Steps">
      {job.steps.map((s, i) => {
        const done = job.state === "done" || i < at;
        const now = job.state !== "done" && i === at;
        return (
          <li
            key={s}
            className={cn(
              "flex items-center gap-1",
              done
                ? "text-foreground"
                : now
                  ? "font-semibold text-foreground"
                  : "text-muted-foreground",
            )}
            aria-current={now ? "step" : undefined}
          >
            {done ? (
              <Check className="size-3" aria-hidden />
            ) : now && job.state === "running" ? (
              <LoaderCircle
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            ) : (
              <span className="inline-block size-3 text-center leading-3" aria-hidden>
                ·
              </span>
            )}
            {s}
          </li>
        );
      })}
    </ol>
  );
}

function Progress({ job }: { job: ImportJob }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4" aria-live="polite">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-semibold">
          <span className="font-mono">{job.name}</span>{" "}
          <span className="font-normal text-muted-foreground">
            {job.state === "running"
              ? "is being imported"
              : job.state === "done"
                ? "is imported"
                : `stopped${job.step ? ` at ${job.step}` : ""}`}
          </span>
        </p>
        {job.state === "done" && (
          <button
            type="button"
            onClick={() => openReport(job.repo_id)}
            className={cn(
              "inline-flex items-center gap-1 rounded-md bg-foreground px-3 py-1.5 text-sm font-medium text-background hover:bg-foreground/85",
              FOCUS,
            )}
          >
            Open its report <ArrowRight className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <Steps job={job} />
      {job.log.length > 0 && (
        <pre className="max-h-48 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
          {job.log.slice(-12).join("\n")}
        </pre>
      )}
    </div>
  );
}

export function ImportBox() {
  const [service, setService] = useState<ImportService | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    importService().then((s) => {
      if (!live) return;
      setService(s);
      setJob(s?.last ?? null);
    });
    return () => {
      live = false;
    };
  }, []);

  // Ask for the state of a running import until it ends.
  useEffect(() => {
    if (!job || job.state !== "running") return;
    const timer = window.setTimeout(() => {
      importJob(job.repo_id).then(setJob, (e: unknown) => setError(String(e)));
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [job]);

  if (!service) return null;
  const running = job?.state === "running";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSending(true);
    try {
      setJob(await startImport(link));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby="import">
      <h2 id="import" className="border-b pb-2 text-lg font-semibold tracking-tight">
        Import a repository
      </h2>
      <form onSubmit={submit} className="flex max-w-3xl flex-col gap-2 sm:flex-row">
        <label htmlFor="import-link" className="sr-only">
          Link to a public repository
        </label>
        <input
          id="import-link"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://github.com/owner/name"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          disabled={running || sending}
          className={cn(
            "min-w-0 flex-1 rounded-md border bg-card px-3 py-2 font-mono text-sm placeholder:text-muted-foreground/70 disabled:opacity-60",
            FOCUS,
          )}
        />
        <button
          type="submit"
          disabled={running || sending || link.trim() === ""}
          className={cn(
            "rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/85 disabled:cursor-not-allowed disabled:opacity-50",
            FOCUS,
          )}
        >
          {sending ? "Starting…" : "Import"}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
        Runs every stage on this machine: clone, read the history, parse, build the map, check,
        judge and report. A large repository takes a while, because every snapshot is read. No
        decisions are proposed for a new repository, since a person reviews them first; its report
        checks the computed decisions and the pressure points.{" "}
        {service.judge
          ? "The AI judge is on for imports."
          : "The AI judge is off: LLM_API_KEY is not set where codexray serve runs, so the report keeps its computed text."}
      </p>
      {job && <Progress job={job} />}
    </section>
  );
}
