// Pure formatting for the report screen.
import type { ReportFile } from "../../contracts/generated";

/** 0.957 -> "95.7%". Whole percentages drop the decimal: 1 -> "100%". */
export function percent(share: number, digits = 1): string {
  const p = share * 100;
  return `${Number.isInteger(p) ? p.toFixed(0) : p.toFixed(digits)}%`;
}

/** 3.2 -> "$3.20". */
export function usd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export const count = (n: number) => n.toLocaleString("en-US");

export function usageTotals(rows: ReportFile["usage"]): {
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
} {
  const totals = { calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 };
  for (const row of rows) {
    totals.calls += row.calls;
    totals.input_tokens += row.input_tokens;
    totals.output_tokens += row.output_tokens;
    totals.cost_usd += row.cost_usd;
  }
  // Cents, so floating point never prints $0.16000000000000003.
  totals.cost_usd = Math.round(totals.cost_usd * 100) / 100;
  return totals;
}

const YARDSTICK: Record<string, string> = {
  against_the_grain_share: "Against-the-grain share",
  two_way_module_pairs: "Two-way module pairs",
  exceptions_per_kloc: "Exceptions per 1,000 lines",
  decisions_broken: "Decisions broken",
  decisions_slipping: "Decisions slipping",
  decisions_spreading: "Decisions spreading",
  decisions_holding: "Decisions holding",
  decisions_mostly_holding: "Decisions mostly holding",
};

export function yardstickName(name: string): string {
  if (YARDSTICK[name]) return YARDSTICK[name]!;
  const words = name.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const TESTS: Record<string, string> = {
  identical_rerun: "Identical re-run",
  fresh_ai_run: "Fresh AI run, cache off",
  commits_removed_5pct: "5% of commits removed, fixed seed",
  end_date_minus_1_month: "End date moved back one month",
  weights_changed_20pct: "Each weight changed by 20%",
};

export function testName(test: string): string {
  if (TESTS[test]) return TESTS[test]!;
  const words = test.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Overlap shares as counts: 0.8 of the top 5 -> 4. */
export const ofTop = (share: number, n: number) => Math.round(share * n);

export const JOBS: Record<string, string> = {
  A: "Read written decisions",
  B: "Judge an exception",
  C: "Describe a module",
};
