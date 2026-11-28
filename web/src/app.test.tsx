import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { Shell } from "./components/Shell";
import { expectSchema, loadBundle, loadBundleList } from "./data/bundle";
import { Decisions, verdictSentence } from "./screens/Decisions";

afterEach(cleanup);

// Reads the committed fixture from disk in place of the network.
// Vitest runs from the web/ folder.
const fromDisk = async (url: string) =>
  JSON.parse(await readFile(join(process.cwd(), "public", url), "utf8"));

async function fixture() {
  const list = await loadBundleList("bundles/", fromDisk);
  return loadBundle(list.bundles[0]!.path, "bundles/", fromDisk);
}

describe("bundle loader", () => {
  it("loads every file the fixture index lists", async () => {
    const bundle = await fixture();
    expect(bundle.index.synthetic).toBe(true);
    expect(bundle.findings.findings.map((finding) => finding.priority.rank)).toEqual([1, 2]);
    expect(bundle.map.module_order).toHaveLength(4);
  });

  it("refuses a file written for another version", () => {
    expect(() =>
      expectSchema({ schema: "codexray.bundle/9" }, "codexray.bundle/1", "x.json"),
    ).toThrow(/this app reads "codexray.bundle\/1"/);
  });
});

describe("decisions screen", () => {
  it("states the verdict from the checks at the end snapshot", async () => {
    const { decisions, index } = await fixture();
    const atEnd = decisions.checks.filter((check) => check.snapshot_sha === index.end_sha);
    expect(verdictSentence(decisions.decisions, atEnd)).toBe(
      "1 of 2 checkable decisions is holding.",
    );
  });

  it("opens a finding's evidence and labels template text as computed", async () => {
    const bundle = await fixture();
    render(
      <MemoryRouter>
        <Shell index={bundle.index}>
          <Decisions bundle={bundle} />
        </Shell>
      </MemoryRouter>,
    );
    expect(screen.getByRole("note").textContent).toContain("Synthetic fixture data");
    expect(screen.queryByLabelText("Selected finding")).toBeNull();

    fireEvent.click(screen.getByText(/shared uses billing through 1 link/));

    const detail = screen.getByLabelText("Selected finding");
    expect(detail.textContent).toContain("shared/money/Rounding.src:3");
    expect(detail.textContent).toContain("Computed");
    expect(detail.textContent).toContain("loops 1 to 0");
    expect(detail.textContent).toContain("no AI signal");
    expect(detail.querySelector(".badge--ai")).toBeNull();
  });
});
