import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const lsRoot = resolve(process.env.LEMMASCRIPT_ROOT || process.env.LEMMASCRIPT || "../LemmaScript");
const lsqRoot = resolve(process.env.LEMMASCRIPT_QUINT_ROOT || "../lemmascript-quint");
const lsqCli = resolve(lsqRoot, "dist/cli.js");
if (!existsSync(lsqCli)) {
  throw new Error("Build lemmascript-quint first (or set LEMMASCRIPT_QUINT_ROOT).");
}

execFileSync(
  process.execPath,
  [lsqCli, "mutate", "src/core.ts", "--spec=specs/folio.qnt", "--invariant=Safety", "--fn=mergeCell", "--max-samples=80", "--max-steps=25", "--seed=0xf0110"],
  { stdio: "inherit", env: { ...process.env, LEMMASCRIPT: lsRoot } },
);
