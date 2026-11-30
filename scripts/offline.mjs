import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const root="dist/client";
const fingerprint=createHash("sha256").update(readdirSync(root+"/assets").sort().join("|")).digest("hex").slice(0,12);
const p=root+"/sw.js";
writeFileSync(p,readFileSync(p,"utf8").replace("folio-shell-v1","folio-shell-"+fingerprint));
