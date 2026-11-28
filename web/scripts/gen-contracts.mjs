// Generates src/contracts/generated.ts from ../schemas/codexray.schema.json, which is
// itself generated from src/codexray/core/contracts.py. Run through `make contracts`.
// With --check, fails if the committed file is out of date.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { compileFromFile } from "json-schema-to-typescript";

const schema = fileURLToPath(new URL("../../schemas/codexray.schema.json", import.meta.url));
const target = fileURLToPath(new URL("../src/contracts/generated.ts", import.meta.url));

const generated = await compileFromFile(schema, {
  bannerComment:
    "/* Generated from schemas/codexray.schema.json by `make contracts`. Do not edit by hand. */",
  unreachableDefinitions: true,
  additionalProperties: false,
});

if (process.argv.includes("--check")) {
  const committed = await readFile(target, "utf8").catch(() => "");
  if (committed !== generated) {
    console.error("src/contracts/generated.ts is out of date. Run `make contracts`.");
    process.exit(1);
  }
  console.log("contracts are up to date");
} else {
  await writeFile(target, generated);
  console.log("wrote src/contracts/generated.ts");
}
