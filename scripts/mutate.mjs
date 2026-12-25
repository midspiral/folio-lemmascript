import { execFileSync } from "node:child_process";
import { resolveLsRoot, resolveLsqCli } from "./tooling.mjs";

execFileSync(
  process.execPath,
  [resolveLsqCli(), "mutate", "src/core.ts", "--candidates=mergeCell", "--spec=specs/folio.qnt", "--invariant=Safety", "--fn=mergeCell", "--max-samples=80", "--max-steps=25", "--seed=0xf0110"],
  { stdio: "inherit", env: { ...process.env, LEMMASCRIPT: resolveLsRoot() } },
);
