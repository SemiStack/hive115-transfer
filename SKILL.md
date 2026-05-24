---
name: hive115-transfer
description: Use this skill when the user asks to 转存, 搜索并转存, 下载到115, 保存到115, 找电影/电视剧资源, or move HDHive movie/TV resources into 115. This skill converts casual chat requests like “转存《楚门的世界》” into the local `hive115` CLI workflow, prioritizing low token usage, API/CLI calls, persistent auth, and avoiding visual Computer Use unless login/authorization has expired.
---

# HDHive -> 115 Transfer

Use the bundled `hive115` CLI as the execution layer. Do not re-explore the website visually unless the CLI reports an auth/login blocker.

## Portable Bootstrap

This skill includes the CLI source under `tools/hive115` and setup scripts under `scripts/`.

Before the first transfer on a new Mac, or whenever `hive115` is missing, run:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh"
```

The shell bootstrap can run even before Node is available. It checks macOS, Node.js 20+/npm, and Google Chrome. If Node/npm/Chrome are missing, it asks the user whether to install missing prerequisites through Homebrew; only after confirmation does it run `brew install node` and/or `brew install --cask google-chrome`. It then installs or updates the CLI from the bundled tool, creates `~/.local/bin/hive115`, checks HDHive and 115 login state, opens the required login windows if needed, and configures 115 movie/TV target cids by existing config, env/flags, auto-detected root folders, newly created root folders, interactive folder selection, or manual prompt.

For non-interactive checks:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh" --check-only --non-interactive --no-install-prereqs
```

To explicitly allow prerequisite installation in non-interactive automation, pass `--yes`; otherwise the shell bootstrap asks for confirmation in an interactive terminal.

If the user asks to package the skill for another machine:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
node "$SKILL_DIR/scripts/package-skill.mjs"
```

Read `references/cli-workflow.md` before changing bootstrap, install, auth, packaging, or migration behavior.

## Goal

Turn a user request such as “转存《楚门的世界》” into a deterministic CLI run:

1. Search the title through HDHive/TMDB.
2. Query HDHive Web page data by TMDB ID.
3. Pick the best resource by quality rules.
4. Extract or unlock the HDHive resource with the user's authorized HDHive Web account.
5. Transfer the resulting 115 share into the configured 115 target folder.
6. Report the selected resource, target directory, and success/failure concisely.

## Primary Command

Use:

```bash
hive115 transfer "<title>" --type movie
```

For TV:

```bash
hive115 transfer "<title>" --type tv
```

Before spending points or transferring, use dry-run if the request is ambiguous:

```bash
hive115 transfer "<title>" --type movie --dry-run
```

## Type Inference

Default to `movie` when the user says 电影, 影片, movie, or gives only a movie title.

Use `tv` when the user says 电视剧, 剧集, 番剧, series, show, season, 第几季, or episode.

If the title is ambiguous and the user did not specify movie vs TV, run dry-run search first and inspect the top match. Ask only if the match is clearly risky.

## Ranking Rules

Prefer resources in this order:

1. 4K / 2160p.
2. HDR / HDR10 / HDR10+ / DoVi / Dolby Vision / 杜比视界.
3. Chinese subtitles: 简中, 繁中, 中字, 简英双语, 内封.
4. High quality source: Blu-ray, REMUX, ISO, 蓝光原盘.
5. Larger size, unless marked suspicious.

Avoid resources marked 疑似失效, 失效, invalid, dead, or similar.

The CLI has built-in scoring; trust its pick unless the result obviously violates the user's stated preference.

## Auth And Setup

Check status:

```bash
hive115 auth status
hive115 auth status --check
hive115 config show
```

HDHive and 115 credentials are stored in macOS Keychain under service `hive115`. Do not copy, print, or export raw cookies/tokens.

Current setup note, 2026-05-25:

- The primary path is now HDHive Web session automation, not HDHive OpenAPI.
- The skill is portable: install/update from bundled `tools/hive115` through `scripts/bootstrap-hive115.sh`. Do not assume a development checkout exists on another machine.
- `hive115 hdhive-web login-cdp` opens a normal Chrome window with the dedicated profile `~/.config/hive115/hdhive-browser-profile`, watches local CDP on `127.0.0.1:7116`, and stores HDHive Web cookies (`token/refresh_token/csrf_access_token`) in macOS Keychain.
- `login-cdp` stores HDHive cookies only after the browser session passes `/api/public/auth/refresh`; stale cookie names alone are not treated as a valid login.
- HDHive and 115 fixed browser profiles are protected by local lock files under `~/.config/hive115/locks`. If a command says the profile is in use, close the corresponding dedicated Chrome window or wait for the previous command to finish.
- Treat `~/.config/hive115/hdhive-browser-profile` as the fixed HDHive/Telegram login recovery profile. It is not a disposable profile and should not be replaced by the user's daily Chrome profile. If HDHive Web cookies expire, use this profile to refresh login; once Telegram is logged in there, recovery should usually only require clicking `Log in as ...`.
- The dedicated browser profile is a recovery channel only. The source of truth for automated transfer remains macOS Keychain plus `hive115 hdhive-web status --check` / `hive115 auth status --check`.
- Do not run HDHive-profile commands in parallel. The fixed Chrome profile can only be opened by one command at a time, so serialize `hive115 hdhive-web ...` and real `hive115 transfer ...` runs.
- If HDHive or Cloudflare blocks Node direct fetches, the CLI may automatically fall back to the fixed Chrome profile for browser-internal parsing. This is still preferred over Computer Use because it is deterministic and low-token.
- `hive115 transfer` defaults to the Web path. It resolves TMDB -> HDHive page, parses resource data from the HDHive page payload, ranks resources locally, and uses normal Chrome + local CDP for the resource detail page when a 115 share link must be extracted or unlocked.
- Verified end-to-end with `hive115 transfer "truman show" --type movie`: selected a 60.16G 4K Blu-ray ISO / DoVi HDR10 / Chinese subtitle 115 resource and transferred it to the configured 115 movie folder.
- HDHive OpenAPI is implemented as a backup path, but app ids/secrets are machine/account-specific and must be configured per machine if used.
- The OpenAPI app is still under HDHive review and should be treated as backup only. Until review passes, `hive115 auth hdhive-ping` returns invalid API key and OAuth cannot complete.
- 115 web QR login in a dedicated browser profile can be session-scoped after the browser closes. The durable path is saving the QR-login cookies (`UID/CID/SEID/KID`) into macOS Keychain via `hive115 115 login`.
- `hive115 115 status --check` performs a real directory request with the saved 115 cookies. `hive115 transfer` also runs this 115 preflight before HDHive unlock, so an expired 115 session should fail before spending HDHive points.
- `hive115 115 list` uses the saved cookies against `aps.115.com/natsort/files.php`; `hive115 115 receive` may try an internal compatibility receive route before falling back to `webapi.115.com/share/receive`. Do not report intermediate receive-route failures when the final receive succeeds.

If HDHive Web login expires, run:

```bash
hive115 hdhive-web login-cdp
hive115 hdhive-web status --check
```

The experimental 115 browser profile path is:

```text
~/.config/hive115/115-browser-profile
```

If 115 web login is needed for an interactive fallback, run:

```bash
hive115 115 login
```

Then ask the user to scan the QR code. The browser profile itself should still be treated as non-durable; rely on the Keychain cookie status instead.
After a successful scan, run:

```bash
hive115 115 status
hive115 115 status --check
hive115 115 list --cid 0
```

`status.cookies`, `status.uid`, `status.cid`, and `status.seid` should be true. `kid` may be absent on some sessions.

## HDHive OpenAPI Recovery

Use this only if the user specifically wants to test the official OpenAPI path after review passes. If HDHive OpenAPI token expires and refresh fails:

```bash
hive115 auth hdhive-login
```

This starts the local callback listener for `http://127.0.0.1:7115/callback` and opens the browser. If that fails, use the manual fallback:

```bash
hive115 auth hdhive-url
hive115 auth hdhive-exchange --code "<code>"
```

Before OAuth or API calls, verify that the current public egress IP still matches the IP registered in the HDHive app:

```bash
hive115 auth public-ip
```

Do not print secrets or raw tokens. If you need to store an app secret:

```bash
hive115 config set --hdhive-client-id app_xxx --hdhive-app-secret "<secret>"
```

## 115 Target Folders

Movies should go to the configured movie folder. TV should go to the configured TV folder.

The config keys are:

```bash
hive115 config set --115-movie-cid "<cid>" --115-tv-cid "<cid>"
```

If a movie-specific or TV-specific subfolder already exists, prefer placing the resource there. If not supported by the current CLI version, transfer to the configured root and report that follow-up organization is needed.

On first bootstrap, if the configured roots are missing, the setup tries to auto-detect `电影` / `电视剧`, then create those root folders, then ask the user to choose from existing root folders or enter a cid.

## Fallbacks

Use fallbacks in this order:

1. `hive115` CLI.
2. HDHive/115 dedicated browser profile login refresh commands (`hive115 hdhive-web login-cdp`, `hive115 115 login`).
3. Codex Chrome or Computer Use only for login, QR scan, OAuth confirmation, or when the web API flow has changed.

Avoid visual OCR/Computer Use for resource search and ranking; it is slower and consumes more tokens.

## Reporting

Keep the final answer short:

- What was selected.
- Where it was transferred.
- Whether it succeeded.
- If blocked, the exact next action needed from the user.

Example:

```text
已转存成功：The Truman Show 1998 2160p UHD Blu-ray DoVi HDR10 HEVC，60.16 GB。
目标目录：/电影/楚门的世界 (1998)。
```
