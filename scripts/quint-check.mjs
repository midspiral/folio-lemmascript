import { execFileSync } from "node:child_process";
execFileSync(process.execPath,["scripts/verify.mjs","quint"],{stdio:"inherit"});
execFileSync("quint",["typecheck","specs/folio.qnt"],{stdio:"inherit"});
execFileSync("quint",["run","specs/folio.qnt","--backend=typescript","--invariant=Safety","--max-samples=400","--max-steps=30","--seed=0xf0110","--witnesses","offlineEdit","recovered","duplicateDelivery","--verbosity=1"],{stdio:"inherit"});
