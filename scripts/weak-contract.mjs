import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";

const lsRoot = resolve(process.env.LEMMASCRIPT_ROOT || process.env.LEMMASCRIPT || "../LemmaScript");
const lscCli = resolve(lsRoot, "tools/dist/lsc.js");
const lsqRoot = resolve(process.env.LEMMASCRIPT_QUINT_ROOT || "../lemmascript-quint");
const lsqCli = resolve(lsqRoot, "dist/cli.js");

const root = mkdtempSync(join(tmpdir(), "folio-weak-"));
try {
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "specs"));
  const source = readFileSync("src/core.ts", "utf8");
  const clause = "  //@ ensures \\result.deleted === (a.deleted || b.deleted)\n";
  if (source.split(clause).length !== 2) throw new Error("Expected exactly one deletion-preservation contract.");
  writeFileSync(join(root, "src/core.ts"), source.replace(clause, ""));
  writeFileSync(join(root, "specs/folio.qnt"), readFileSync("specs/folio.qnt"));
  execFileSync(process.execPath, [lscCli, "check", "--backend=dafny", "src/core.ts"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [lsqCli, "check", "src/core.ts"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, LEMMASCRIPT: lsRoot },
  });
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
