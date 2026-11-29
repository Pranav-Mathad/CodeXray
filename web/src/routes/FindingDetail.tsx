import { useParams } from "react-router";
import { SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { NotFound } from "./NotFound";
import { useRepo } from "./RepoLayout";

/** One finding of one repository, found by its slug among the top 10 and the rest. */
export function FindingDetail() {
  const repo = useRepo();
  const slug = useParams().slug ?? "";
  const finding =
    repo.findings.find((f) => f.slug === slug) ?? repo.supporting.find((f) => f.slug === slug);
  if (!finding) return <NotFound what={`${repo.name} has no finding "${slug}".`} />;
  return <FindingDetailBody title={finding.title} rank={finding.rank} repoName={repo.name} />;
}

function FindingDetailBody({
  title,
  rank,
  repoName,
}: {
  title: string;
  rank: number;
  repoName: string;
}) {
  useTitle(`Finding ${rank} · ${repoName}`);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="screen-title">
      <SectionHead eyebrow={`Finding ${rank}`} title={title} id="screen-title" />
      <p className="text-sm text-muted-foreground">This screen is being built.</p>
    </section>
  );
}
