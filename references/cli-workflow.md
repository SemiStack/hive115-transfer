# hive115 CLI Workflow

Bundled project path inside this skill:

```text
tools/hive115
```

Portable installs must use the bundled copy; do not rely on any machine-specific development checkout.

## Portable Install And First Run

Run this on a new Mac or when `hive115` is missing:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh"
```

What bootstrap does:

1. Verifies macOS.
2. Verifies Node.js 20+, npm, and Google Chrome.
3. If Node/npm/Chrome are missing, asks the user whether to install missing prerequisites through Homebrew.
4. If Homebrew is missing and prerequisite installation was confirmed, asks before running the official Homebrew install script.
5. Installs missing prerequisites only after confirmation:
   - `brew install node`
   - `brew install --cask google-chrome`
6. Installs bundled `tools/hive115` to `~/.local/share/hive115-transfer/hive115`.
7. Creates `~/.local/bin/hive115`.
8. Checks HDHive Web login with `hive115 hdhive-web status --check`.
9. If needed, opens fixed HDHive profile login via `hive115 hdhive-web login-cdp`.
10. Checks 115 login with `hive115 115 status --check`.
11. If needed, opens 115 QR login via `hive115 115 login`.
12. Ensures `--115-movie-cid` and `--115-tv-cid` are configured. If missing, it auto-detects root folders, creates `电影` / `电视剧` root folders when needed, then falls back to interactive selection or manual cid input.
13. Runs final `hive115 auth status --check`.

The bootstrap is allowed to open browser windows and wait for user login. It must not print cookies, tokens, app secrets, or raw Keychain values.

Non-interactive validation:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh" --check-only --non-interactive --no-install-prereqs
```

Prerequisite installation controls:

```bash
# Default in an interactive terminal: ask before installing missing prerequisites.
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh"

# Explicitly allow installs without prompting.
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh" --yes

# Never install prerequisites; fail with a clear message instead.
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh" --no-install-prereqs
```

Optional folder cid flags:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh" \
  --movie-cid "<115 movie cid>" \
  --tv-cid "<115 tv cid>"
```

Equivalent environment variables:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
HIVE115_MOVIE_CID="<cid>" HIVE115_TV_CID="<cid>" bash "$SKILL_DIR/scripts/bootstrap-hive115.sh"
```

Packaging:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
node "$SKILL_DIR/scripts/package-skill.mjs"
```

This writes a `hive115-transfer-skill-YYYY-MM-DD.tar.gz` archive to Desktop by default.

## Runtime State

No always-on local service is required.

Temporary local listeners/ports:

- `127.0.0.1:7116`: HDHive login CDP, only while `hive115 hdhive-web login-cdp` runs.
- `127.0.0.1:7117`: HDHive resource unlock/extract CDP, only while needed.
- `127.0.0.1:7115/callback`: official OpenAPI OAuth backup path only.

Machine-local persistent state:

- Config: `~/.config/hive115/config.json`.
- HDHive profile: `~/.config/hive115/hdhive-browser-profile`.
- 115 profile: `~/.config/hive115/115-browser-profile`.
- Profile locks: `~/.config/hive115/locks`.
- Keychain service: `hive115`.

For migration, copy the skill package and rerun bootstrap. Do not rely on copying Keychain credentials or Chrome profiles across machines; re-login once per machine.

Common commands:

```bash
hive115 auth status
hive115 config show
hive115 search "title" --type movie
hive115 transfer "title" --type movie --dry-run
hive115 transfer "title" --type movie
hive115 115 login
hive115 115 mkdir "电影" --pid 0
```

Known implementation details:

- HDHive OpenAPI docs: `https://hdhive.com/api-docs/sdk`
- HDHive resources endpoint: `GET /api/open/resources/:type/:tmdb_id`
- HDHive unlock endpoint: `POST /api/open/resources/unlock`
- 115 share snap endpoint used by web frontend: `https://webapi.115.com/share/snap`
- 115 share receive endpoint used by web frontend: `https://webapi.115.com/share/receive`
- 115 folder create endpoint used by web frontend: `https://webapi.115.com/files/add`

Security rules:

- Do not print raw OAuth tokens, app secrets, cookies, or refresh tokens.
- Do not read Chrome's cookie database directly.
- Prefer macOS Keychain and the dedicated 115 browser profile.
