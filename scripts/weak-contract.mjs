import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveLsRoot, resolveLscCli, resolveLsqCli } from "./tooling.mjs";

const lsRoot = resolveLsRoot();
const lscCli = resolveLscCli();
const lsqCli = resolveLsqCli();

const root = mkdtempSync(join(tmpdir(), "folio-weak-"));
try {
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "specs"));
  const source = readFileSync("src/core.ts", "utf8");
  const clause = "  //@ ensures \\result.deleted === (a.deleted || b.deleted)\n";
  if (source.split(clause).length !== 2) throw new Error("Expected exactly one deletion-preservation contract.");
  writeFileSync(join(root, "src/core.ts"), source.replace(clause, ""));
  writeFileSync(join(root, "specs/folio.qnt"), readFileSync("specs/folio.qnt"));
  const baselineContractsPath = join(root, "baseline.contracts.qnt");
  execFileSync(
    process.execPath,
    [lsqCli, "check", "src/core.ts", "--candidates=mergeCell", "--out=" + baselineContractsPath],
    {
      stdio: "inherit",
      env: { ...process.env, LEMMASCRIPT: lsRoot },
    },
  );
  const baselineContracts = readFileSync(baselineContractsPath, "utf8");
  const frozenMatch = baselineContracts.match(
    /(  pure def mergeCell_universe\([\s\S]*?  pure def mergeCell_candidates\([\s\S]*?\n    [^\n]+\n)/,
  );
  if (!frozenMatch) throw new Error("Expected frozen mergeCell_universe / mergeCell_candidates in baseline contracts.");

  execFileSync(process.execPath, [lscCli, "check", "--backend=dafny", "src/core.ts"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [lsqCli, "check", "src/core.ts"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, LEMMASCRIPT: lsRoot },
  });
  const weakContractsPath = join(root, "src/core.contracts.qnt");
  const weakContracts = readFileSync(weakContractsPath, "utf8");
  const mergedContracts = weakContracts.replace(/\n\}\s*$/, "\n\n" + frozenMatch[1] + "\n}\n");
  if (mergedContracts === weakContracts) throw new Error("Failed to inject frozen candidate helpers into weakened contracts.");
  writeFileSync(weakContractsPath, mergedContracts);
  execFileSync("quint", ["typecheck", "specs/folio.qnt"], { cwd: root, stdio: "inherit" });
  const trace = join(root, "counterexample.itf.json");
  const result = spawnSync(
    "quint",
    ["run", "specs/folio.qnt", "--backend=typescript", "--invariant=Safety", "--max-samples=100", "--max-steps=25", "--seed=0xf0110", "--out-itf=" + trace, "--verbosity=1"],
    { cwd: root, encoding: "utf8" },
  );
  const output = (result.stdout || "") + (result.stderr || "");
  if (result.status === 0 || !/(invariant.*violat|Invariant violated|Found an issue)/i.test(output) || !existsSync(trace)) {
    throw new Error("Expected a real invariant counterexample, got:\n" + output);
  }
  mkdirSync("artifacts", { recursive: true });
  writeFileSync("artifacts/weak-contract.itf.json", readFileSync(trace));
  writeFileSync("artifacts/weak-contract.txt", output);
  const states = JSON.parse(readFileSync(trace, "utf8")).states;
  console.log("Weak contract still verifies in Dafny; Quint rejects it with a " + states.length + "-state counterexample. Evidence: artifacts/weak-contract.itf.json");
} finally {
  rmSync(root, { recursive: true, force: true });
}
