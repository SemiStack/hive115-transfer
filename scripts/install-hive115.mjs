#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(scriptDir, "..");
const sourceDir = path.join(skillDir, "tools", "hive115");
const installRoot = process.env.HIVE115_INSTALL_ROOT || path.join(os.homedir(), ".local", "share", "hive115-transfer");
const installDir = process.env.HIVE115_INSTALL_DIR || path.join(installRoot, "hive115");
const binDir = process.env.HIVE115_BIN_DIR || path.join(os.homedir(), ".local", "bin");
const binPath = path.join(binDir, "hive115");

function main() {
  assertDarwin();
  assertSource();
  assertNode();
  assertCommand("npm", ["--version"], "没有找到 npm。请先安装 Node.js 20+。");
  assertChrome();

  fs.mkdirSync(installRoot, { recursive: true });
  fs.rmSync(installDir, { recursive: true, force: true });
  copyTree(sourceDir, installDir);

  run("npm", ["install", "--omit=dev"], { cwd: installDir });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(binPath, wrapperContent(installDir), { mode: 0o755 });

  run(process.execPath, [path.join(installDir, "bin", "hive115.mjs"), "--help"], { cwd: installDir, stdio: "ignore" });
  console.log(JSON.stringify({
    ok: true,
    installed: installDir,
    bin: binPath,
    pathHint: process.env.PATH.split(path.delimiter).includes(binDir) ? null : `把 ${binDir} 加入 PATH，或直接运行 ${binPath}`,
  }, null, 2));
}

function assertDarwin() {
  if (process.platform !== "darwin") {
    throw new Error("当前 hive115 打包版本只支持 macOS，因为凭证存储依赖 macOS Keychain。");
  }
}

function assertSource() {
  if (!fs.existsSync(path.join(sourceDir, "package.json"))) {
    throw new Error(`Skill 内置 CLI 缺失: ${sourceDir}`);
  }
}

function assertNode() {
  const major = Number(process.versions.node.split(".")[0]);
  if (!Number.isFinite(major) || major < 20) {
    throw new Error(`Node.js 版本过低: ${process.version}。请使用 Node.js 20+。`);
  }
}

function assertCommand(command, args, message) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(message);
}

function assertChrome() {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  ];
  if (!candidates.some((candidate) => fs.existsSync(candidate))) {
    throw new Error("没有找到 Google Chrome。请运行 `bash scripts/bootstrap-hive115.sh` 并确认安装前置依赖，或先手动安装 Chrome。");
  }
}

function copyTree(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (["node_modules", ".git"].includes(entry.name)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to);
    else fs.copyFileSync(from, to);
  }
}

function wrapperContent(targetInstallDir) {
  return `#!/usr/bin/env bash
set -euo pipefail
HIVE115_INSTALL_DIR=${shellQuote(targetInstallDir)}
exec /usr/bin/env node "$HIVE115_INSTALL_DIR/bin/hive115.mjs" "$@"
`;
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function run(command, args, options = {}) {
  execFileSync(command, args, {
    stdio: options.stdio || "inherit",
    cwd: options.cwd,
    env: process.env,
  });
}

main();
