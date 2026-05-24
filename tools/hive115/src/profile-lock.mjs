import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configDir } from "./config.mjs";

export const profileLockDir = path.join(configDir, "locks");

export async function withProfileLock(name, fn, options = {}) {
  const lock = await acquireProfileLock(name, options);
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}

export async function acquireProfileLock(name, {
  lockDir = profileLockDir,
  timeoutMs = 30000,
  pollMs = 250,
} = {}) {
  fs.mkdirSync(lockDir, { recursive: true });
  const lockPath = path.join(lockDir, `${safeLockName(name)}.lock`);
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const record = {
      name,
      pid: process.pid,
      token,
      hostname: os.hostname(),
      createdAt: new Date().toISOString(),
    };

    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(record, null, 2));
      } finally {
        fs.closeSync(fd);
      }
      return lockHandle(lockPath, token, name);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const existing = readLock(lockPath);
      if (isStaleLock(existing)) {
        removeLock(lockPath);
        continue;
      }
      if (Date.now() + pollMs > deadline) {
        throw new Error(`Chrome profile 正在使用: ${name}，lock=${lockPath}，pid=${existing?.pid || "unknown"}`);
      }
      await sleep(pollMs);
    }
  }

  throw new Error(`等待 Chrome profile lock 超时: ${name}，lock=${lockPath}`);
}

function lockHandle(lockPath, token, name) {
  return {
    path: lockPath,
    async release() {
      const current = readLock(lockPath);
      if (!current || current.token !== token) return;
      removeLock(lockPath);
    },
    async transferToPid(pid, note = "") {
      if (!pid) return;
      const current = readLock(lockPath);
      if (!current || current.token !== token) return;
      fs.writeFileSync(lockPath, JSON.stringify({
        ...current,
        pid,
        transferredBy: process.pid,
        note,
        transferredAt: new Date().toISOString(),
      }, null, 2));
    },
    name,
  };
}

function safeLockName(name) {
  return String(name || "profile").replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "profile";
}

function readLock(lockPath) {
  try {
    return JSON.parse(fs.readFileSync(lockPath, "utf8"));
  } catch {
    return null;
  }
}

function isStaleLock(record) {
  if (!record?.pid || !Number.isInteger(Number(record.pid))) return true;
  return !processExists(Number(record.pid));
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function removeLock(lockPath) {
  try {
    fs.unlinkSync(lockPath);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
