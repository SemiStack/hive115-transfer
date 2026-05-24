#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(scriptDir, "..");
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(os.homedir(), "Desktop");
const archive = path.join(outDir, `hive115-transfer-skill-${localDate()}.tar.gz`);

fs.mkdirSync(outDir, { recursive: true });
execFileSync("tar", [
  "--exclude", "*/node_modules",
  "--exclude", "*/.git",
  "--exclude", "*/.DS_Store",
  "-czf",
  archive,
  "-C",
  path.dirname(skillDir),
  path.basename(skillDir),
], { stdio: "inherit" });

console.log(JSON.stringify({ ok: true, archive }, null, 2));

function localDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
