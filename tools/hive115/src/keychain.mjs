import { execFileSync } from "node:child_process";

const SERVICE = "hive115";

export function getSecret(account) {
  try {
    return execFileSync("/usr/bin/security", [
      "find-generic-password",
      "-s",
      SERVICE,
      "-a",
      account,
      "-w",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export function setSecret(account, value) {
  if (!value) {
    throw new Error(`拒绝写入空凭证: ${account}`);
  }
  execFileSync("/usr/bin/security", [
    "add-generic-password",
    "-U",
    "-s",
    SERVICE,
    "-a",
    account,
    "-w",
    value,
  ], { stdio: "ignore" });
}

export function deleteSecret(account) {
  try {
    execFileSync("/usr/bin/security", [
      "delete-generic-password",
      "-s",
      SERVICE,
      "-a",
      account,
    ], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function hasSecret(account) {
  return Boolean(getSecret(account));
}
