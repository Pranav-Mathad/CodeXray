// The project yardsticks of spec.md §9.5: the same for every project and date, shown
// without a grade. Decision counts already sit under the verdict, so they are left out.
import { Badge } from "../../components/Badge";
import type { Yardstick } from "../../contracts/generated";

const NAMES: Record<string, string> = {
  against_the_grain_share: "Against-the-grain share",
  two_way_module_pairs: "Two-way module pairs",
  exceptions_per_kloc: "Exceptions per 1,000 lines",
  modules_in_one_loop: "Modules in one loop",
};

function label(name: string): string {
  if (NAMES[name]) return NAMES[name]!;
  const words = name.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function value(y: Yardstick): { main: string; unit: string | null } {
  if (y.unit === "share") {
    const p = y.value * 100;
    return { main: `${p.toFixed(p < 10 ? 2 : 1)}%`, unit: null };
  }
  const main = Number.isInteger(y.value) ? y.value.toLocaleString("en-US") : y.value.toFixed(2);
  // The unit is in the name already for these.
  const unit = y.unit && !/^per |^pairs$|^modules$/.test(y.unit) ? y.unit : null;
  return { main, unit };
}

export function Yardsticks({ yardsticks }: { yardsticks: Yardstick[] }) {
  const shown = yardsticks.filter((y) => !y.name.startsWith("decisions_"));
  if (shown.length === 0) return null;
  return (
    <div className="yardsticks-wrap">
      <dl className="yardsticks" aria-label="Project yardsticks">
        {shown.map((y) => {
          const v = value(y);
          return (
            <div key={y.name}>
              <dt>{label(y.name)}</dt>
              <dd>
                {v.main}
                {v.unit && <small>{v.unit}</small>}
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="yardsticks__note">
        <Badge origin="computed" />
        The same yardsticks for every project and date. They carry no grade.
      </p>
    </div>
  );
}
