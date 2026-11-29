import { SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { useRepo } from "./RepoLayout";

/** The Decisions screen of one repository. */
export function Decisions() {
  const repo = useRepo();
  useTitle(`Decisions · ${repo.name}`);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="screen-title">
      <SectionHead eyebrow={repo.name} title="Decisions" id="screen-title" />
      <p className="text-sm text-muted-foreground">This screen is being built.</p>
    </section>
  );
}
