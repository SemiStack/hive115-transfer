import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const configDir = path.join(os.homedir(), ".config", "hive115");
export const configPath = path.join(configDir, "config.json");
export const browserProfileDir = path.join(configDir, "115-browser-profile");
export const hdhiveBrowserProfileDir = path.join(configDir, "hdhive-browser-profile");

const defaultConfig = {
  hdhive: {
    baseUrl: "https://hdhive.com",
    clientId: "",
    redirectUri: "http://127.0.0.1:7115/callback",
    scope: "query unlock",
    webBrowserProfileDir: hdhiveBrowserProfileDir,
  },
  one15: {
    movieCid: "",
    tvCid: "",
    browserProfileDir,
  },
  ranking: {
    prefer: ["4k", "hdr", "zh-sub", "larger-size"],
  },
};

export function loadConfig() {
  if (!fs.existsSync(configPath)) {
    return structuredClone(defaultConfig);
  }
  const loaded = JSON.parse(fs.readFileSync(configPath, "utf8"));
  return merge(defaultConfig, loaded);
}

export function saveConfig(config) {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}

export function updateConfig(patch) {
  const current = loadConfig();
  const next = merge(current, patch);
  saveConfig(next);
  return next;
}

function merge(base, patch) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = merge(out[key] || {}, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}
