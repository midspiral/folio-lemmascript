import { execFileSync } from "node:child_process";

execFileSync(process.execPath, ["scripts/verify.mjs", "quint"], { stdio: "inherit" });
execFileSync("quint", ["typecheck", "specs/folio.qnt"], { stdio: "inherit" });
execFileSync(
  "quint",
  [
    "run",
    "specs/folio.qnt",
    "--backend=typescript",
    "--invariant=Safety",
    "--max-samples=400",
    "--max-steps=30",
    "--seed=0xf0110",
    "--witnesses",
    "offlineEdit",
    "recovered",
    "duplicateDelivery",
    "--verbosity=1",
  ],
  { stdio: "inherit" },
);

execFileSync("quint", ["typecheck", "specs/folio-sync.qnt"], { stdio: "inherit" });
execFileSync(
  "quint",
  [
    "test",
    "specs/folio-sync.qnt",
    "--main=folio_sync",
    "--backend=typescript",
    "--max-samples=20",
  ],
  { stdio: "inherit" },
);
execFileSync(
  "quint",
  [
    "run",
    "specs/folio-sync.qnt",
    "--main=folio_sync",
    "--backend=typescript",
    "--invariant=SyncSafety",
    "--max-samples=1000",
    "--max-steps=25",
    "--seed=0xf0110",
    "--witnesses",
    "offlineRevokeWitness",
    "lateImportPreservedWitness",
    "reauthorizedWitness",
    "remotePushWitness",
    "--verbosity=1",
  ],
  { stdio: "inherit" },
);
