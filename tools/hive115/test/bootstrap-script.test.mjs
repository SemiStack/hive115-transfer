import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../../../scripts/bootstrap-hive115.sh", import.meta.url));
const bootstrapNodePath = fileURLToPath(new URL("../../../scripts/bootstrap-hive115.mjs", import.meta.url));
const script = fs.existsSync(scriptPath) ? fs.readFileSync(scriptPath, "utf8") : "";
const bootstrapNode = fs.existsSync(bootstrapNodePath) ? fs.readFileSync(bootstrapNodePath, "utf8") : "";
const skipWithoutSkillScripts = script ? false : "installed CLI copy does not include outer skill scripts";

test("bootstrap refreshes Homebrew PATH after prerequisite installs", { skip: skipWithoutSkillScripts }, () => {
  const installBody = script.match(/install_prereqs\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.match(installBody, /refresh_brew_path/);
});

test("bootstrap refreshes Homebrew PATH before the final node/npm check", { skip: skipWithoutSkillScripts }, () => {
  assert.match(script, /refresh_brew_path[\s\S]*node_ok \|\| fail "Node\.js 20\+ \/ npm 仍不可用。请安装后重试。"/);
});

test("bootstrap finds the CLI when HIVE115_BIN_DIR customizes install location", { skip: skipWithoutSkillScripts }, () => {
  assert.match(bootstrapNode, /process\.env\.HIVE115_BIN_DIR/);
  assert.match(bootstrapNode, /process\.env\.HIVE115_BIN \|\| path\.join\(binDir, "hive115"\)/);
});
