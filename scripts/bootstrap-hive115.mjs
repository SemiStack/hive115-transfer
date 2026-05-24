#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const installScript = path.join(scriptDir, "install-hive115.mjs");
const binDir = process.env.HIVE115_BIN_DIR || path.join(os.homedir(), ".local", "bin");
const binPath = process.env.HIVE115_BIN || path.join(binDir, "hive115");
const options = parseArgs(process.argv.slice(2));

async function main() {
  if (!options["check-only"]) {
    step("安装或更新 hive115 CLI");
    run(process.execPath, [installScript]);
  } else if (!fs.existsSync(binPath)) {
    throw new Error(`hive115 未安装: ${binPath}。请去掉 --check-only 运行 bootstrap。`);
  }

  step("检查基础配置");
  let config = hiveJson(["config", "show"]);

  if (options["movie-cid"] || options["tv-cid"]) {
    const setArgs = ["config", "set"];
    if (options["movie-cid"]) setArgs.push("--115-movie-cid", options["movie-cid"]);
    if (options["tv-cid"]) setArgs.push("--115-tv-cid", options["tv-cid"]);
    hive(setArgs);
    config = hiveJson(["config", "show"]);
  }

  if (!options["skip-auth"]) {
    await ensureHdhive();
    await ensureOne15();
    config = await ensureTargetFolders(config);
  }

  step("最终状态检查");
  const status = hiveJson(["auth", "status", "--check"]);
  const freshConfig = hiveJson(["config", "show"]);
  const ready = Boolean(status?.hdhiveWeb?.ok && status?.one15?.ok && freshConfig?.one15?.movieCid && freshConfig?.one15?.tvCid);
  console.log(JSON.stringify({
    ok: ready,
    bin: binPath,
    configPath: path.join(os.homedir(), ".config", "hive115", "config.json"),
    hdhiveWeb: status?.hdhiveWeb,
    one15: status?.one15,
    one15Folders: {
      movieCid: freshConfig?.one15?.movieCid || "",
      tvCid: freshConfig?.one15?.tvCid || "",
    },
    next: ready ? `hive115 transfer "片名" --type movie` : "按上面的错误补齐登录或 115 目录 cid 后重试 bootstrap。",
  }, null, 2));
  if (!ready) process.exitCode = 2;
}

async function ensureHdhive() {
  step("检查 HDHive Web 登录");
  let status = hiveJson(["hdhive-web", "status", "--check"], { allowFail: true });
  if (status?.ok) return;
  if (options["non-interactive"]) {
    throw new Error("HDHive 未登录。请在可交互终端运行 bootstrap，或先运行 `hive115 hdhive-web login-cdp`。");
  }
  console.log("HDHive 未登录或 Cookie 已失效，即将打开固定 Chrome profile。请完成 Telegram / HDHive 登录。");
  hive(["hdhive-web", "login-cdp"], { inherit: true });
  status = hiveJson(["hdhive-web", "status", "--check"]);
  if (!status?.ok) throw new Error("HDHive 登录后仍未通过检查。");
}

async function ensureOne15() {
  step("检查 115 登录");
  let status = hiveJson(["115", "status", "--check"], { allowFail: true });
  if (status?.ok) return;
  if (options["non-interactive"]) {
    throw new Error("115 未登录。请在可交互终端运行 bootstrap，或先运行 `hive115 115 login`。");
  }
  console.log("115 未登录或 Cookie 已失效，即将打开 115 登录窗口。请扫码并在手机确认。");
  hive(["115", "login"], { inherit: true });
  status = hiveJson(["115", "status", "--check"]);
  if (!status?.ok) throw new Error("115 登录后仍未通过检查。");
}

async function ensureTargetFolders(config) {
  const current = {
    movieCid: config?.one15?.movieCid || "",
    tvCid: config?.one15?.tvCid || "",
  };
  if (current.movieCid && current.tvCid) return config;

  step("检查 115 目标目录 cid");
  const movieCid = current.movieCid || await resolveFolderCid("电影", ["电影", "Movies", "Movie"], "电影目录");
  const tvCid = current.tvCid || await resolveFolderCid("电视剧", ["电视剧", "剧集", "TV", "Series"], "电视剧目录");

  const setArgs = ["config", "set"];
  if (movieCid && movieCid !== current.movieCid) setArgs.push("--115-movie-cid", movieCid);
  if (tvCid && tvCid !== current.tvCid) setArgs.push("--115-tv-cid", tvCid);
  if (setArgs.length > 2) hive(setArgs);
  return hiveJson(["config", "show"]);
}

async function resolveFolderCid(defaultName, candidates, label) {
  const envKey = label.includes("电影") ? "HIVE115_MOVIE_CID" : "HIVE115_TV_CID";
  if (process.env[envKey]) return process.env[envKey];

  const found = findExistingRootFolder(candidates, label);
  if (found === "__PICK__") {
    const picked = await pickRootFolderInteractively(label);
    if (picked) return picked;
    throw new Error(`无法自动确认 ${label}。请运行: hive115 config set --115-${label.includes("电影") ? "movie" : "tv"}-cid "<cid>"`);
  }
  if (found) return found;

  console.log(`${label} 未在 115 根目录自动识别，尝试创建“${defaultName}”。`);
  const created = hiveJson(["115", "mkdir", defaultName, "--pid", "0"], { allowFail: true });
  const createdCid = extractFolderCid(created);
  if (created?.state === true && createdCid) {
    console.log(`${label} 已创建为 ${defaultName}: ${createdCid}`);
    return createdCid;
  }

  const foundAfterCreate = findExistingRootFolder(candidates, label);
  if (foundAfterCreate === "__PICK__") {
    const picked = await pickRootFolderInteractively(label);
    if (picked) return picked;
  }
  if (foundAfterCreate) return foundAfterCreate;

  if (options["non-interactive"] || !process.stdin.isTTY) {
    const reason = created?.error || created?.message || `mkdir state=${created?.state ?? "unknown"}`;
    throw new Error(`无法自动识别或创建 ${label}: ${reason}。请运行: hive115 config set --115-${label.includes("电影") ? "movie" : "tv"}-cid "<cid>"`);
  }

  const picked = await pickRootFolderInteractively(label);
  if (picked) return picked;

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`请输入 115 ${label} cid（默认会寻找根目录里的“${defaultName}”文件夹，未找到才需要手填）: `);
    if (!answer.trim()) throw new Error(`缺少 ${label} cid`);
    return answer.trim();
  } finally {
    rl.close();
  }
}

function findExistingRootFolder(candidates, label) {
  for (const name of candidates) {
    const result = hiveJson(["115", "find-folder", name, "--cid", "0"], { allowFail: true });
    const matches = Array.isArray(result?.matches) ? result.matches : [];
    const ids = matches.map(extractFolderCid).filter(Boolean);
    if (ids.length === 1) {
      console.log(`${label} 自动识别为 ${name}: ${ids[0]}`);
      return String(ids[0]);
    }
    if (ids.length > 1 && !options["non-interactive"] && process.stdin.isTTY) {
      console.log(`${label} 找到多个同名目录“${name}”，请从根目录列表里选择一个。`);
      return "__PICK__";
    }
    if (ids.length > 1) {
      throw new Error(`${label} 找到多个同名目录“${name}”，请用 --movie-cid/--tv-cid 或 hive115 config set 指定 cid。`);
    }
  }
  return "";
}

async function pickRootFolderInteractively(label) {
  const result = hiveJson(["115", "list", "--cid", "0"], { allowFail: true });
  const folders = (result?.items || []).filter((item) => item?.isDir && item?.cid);
  if (!folders.length) return "";

  console.log(`可用的 115 根目录文件夹：`);
  folders.slice(0, 30).forEach((item, index) => {
    console.log(`  ${index + 1}. ${item.name} (${item.cid})`);
  });

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`选择 ${label} 的目录编号，或直接输入 cid，留空则手动输入: `)).trim();
    if (!answer) return "";
    const index = Number(answer);
    if (Number.isInteger(index) && index >= 1 && index <= folders.length) {
      return String(folders[index - 1].cid);
    }
    return answer;
  } finally {
    rl.close();
  }
}

function extractFolderCid(item) {
  return String(item?.cid || item?.file_id || item?.fid || item?.id || item?.data?.cid || item?.data?.file_id || item?.data?.fid || item?.data?.id || "");
}

function hive(args, { inherit = false, allowFail = false } = {}) {
  const result = spawnSync(binPath, args, {
    encoding: "utf8",
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0 && !allowFail) {
    throw new Error(result.stderr?.trim() || result.stdout?.trim() || `hive115 ${args.join(" ")} failed`);
  }
  return result;
}

function hiveJson(args, { allowFail = false } = {}) {
  const result = hive(args, { allowFail });
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    if (allowFail) return null;
    throw new Error(`hive115 ${args.join(" ")} 没有返回 JSON: ${result.stdout.slice(0, 300)}`);
  }
}

function run(command, args) {
  execFileSync(command, args, { stdio: "inherit", env: process.env });
}

function step(label) {
  console.log(`\n==> ${label}`);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

main().catch((error) => {
  console.error(error?.message || String(error));
  if (process.env.HIVE115_DEBUG && error?.stack) console.error(error.stack);
  process.exitCode = 1;
});
