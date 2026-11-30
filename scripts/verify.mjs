import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
const root=resolve(process.env.LEMMASCRIPT_ROOT||"../LemmaScript");
const cli=resolve(root,"tools/dist/lsc.js");
if(!existsSync(cli))throw new Error("Build the sibling LemmaScript checkout first: npm ci && npm run build (or set LEMMASCRIPT_ROOT).");
const backend=process.argv[2]||"dafny";
execFileSync(process.execPath,[cli,"check","--backend="+backend,"src/core.ts"],{stdio:"inherit"});
