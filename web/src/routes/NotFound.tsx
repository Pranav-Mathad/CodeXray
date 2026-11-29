import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { FOCUS, cn } from "../components/cx/cn";
import { Eyebrow } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";

/**
 * Shown for an address the app has no page for: an unknown path, repository or finding.
 * Inside a repository the repository's name is already the page's `h1`, so the heading
 * here is an `h2`.
 */
export function NotFound({ what, inRepo = false }: { what?: string; inRepo?: boolean }) {
  useTitle("Not found");
  const Heading = inRepo ? "h2" : "h1";
  return (
    <section className="flex max-w-2xl flex-col gap-4 py-6" aria-labelledby="not-found">
      <Eyebrow>Not found</Eyebrow>
      <Heading id="not-found" className="text-3xl font-semibold tracking-tight text-balance">
        There is no page at this address.
      </Heading>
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
