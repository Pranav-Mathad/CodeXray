import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { FOCUS, cn } from "../components/cx/cn";
import { Eyebrow } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";

/** Shown for an address the app has no page for: an unknown path, repository or finding. */
export function NotFound({ what }: { what?: string }) {
  useTitle("Not found");
  return (
    <section className="flex max-w-2xl flex-col gap-4 py-6" aria-labelledby="not-found">
      <Eyebrow>Not found</Eyebrow>
      <h1 id="not-found" className="text-3xl font-semibold tracking-tight text-balance">
        There is no page at this address.
      </h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {what ?? "The link may be from another version of the report, or mistyped."}
      </p>
      <Link
        to="/"
        className={cn(
          "inline-flex items-center gap-1 self-start rounded-sm text-sm font-medium hover:underline",
          FOCUS,
        )}
      >
        All reports <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </section>
  );
}
