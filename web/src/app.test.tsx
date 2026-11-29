import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { statusCounts } from "./cx/meta";
import { expectSchema, loadBundle, loadBundleList } from "./data/bundle";
import { serveBundlesFromDisk } from "./data/testing";
import { VerdictSentence } from "./routes/Overview";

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

describe("report screens", () => {
  it("states the verdict from the checks at the end snapshot", async () => {
    const { decisions, index } = await fixture();
    const atEnd = decisions.checks.filter((check) => check.snapshot_sha === index.end_sha);
    render(<VerdictSentence counts={statusCounts(atEnd)} total={atEnd.length} />);
    expect(document.body.textContent).toBe("1 broken\u00a0— 1 of 2 still holding.");
  });

  it("opens a finding's evidence and labels template text as computed", async () => {
    const restore = serveBundlesFromDisk();
    try {
      render(
        <MemoryRouter initialEntries={["/r/fixture/findings"]}>
          <App />
        </MemoryRouter>,
      );
      const first = await screen.findByRole("link", {
        name: /shared uses billing through 1 link/,
      });
      expect(screen.getByRole("note").textContent).toContain("Synthetic fixture data");

      fireEvent.click(first);

      const summary = await screen.findByRole("region", { name: "Computed summary" });
      const page = screen.getByRole("article");
      const evidence = screen.getByRole("region", { name: "Evidence" });
      expect(evidence.textContent).toContain("shared/money/Rounding.src:3");
      // The cited lines themselves, read from the bundle's code file.
      expect(await within(evidence).findByText(/import billing\.tax\.TaxTable/)).toBeTruthy();
      expect(summary.querySelector('[data-source="computed"]')).not.toBeNull();
      expect(summary.textContent).toContain("1 → 0");
      expect(page.textContent).toContain("no AI signal");
      expect(summary.querySelector('[data-source="ai"]')).toBeNull();
    } finally {
      restore();
    }
  });
});
