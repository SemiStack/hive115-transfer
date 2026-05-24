# hive115-transfer

`hive115-transfer` is a portable Codex skill plus local CLI for transferring authorized HDHive resources into 115 cloud storage with minimal browser automation.

The project is built around a local `hive115` CLI. It avoids visual automation for routine work: search, ranking, resource selection, session checks, and 115 receiving are handled through deterministic CLI/API calls whenever possible.

## What It Does

- Searches movie or TV titles through TMDB/HDHive.
- Parses HDHive Web resource data.
- Ranks resources by 4K/2160p, HDR/Dolby Vision, Chinese subtitles, Blu-ray/REMUX/ISO quality, and size.
- Uses a dedicated Chrome profile only when HDHive or 115 login/session refresh is required.
- Stores HDHive and 115 credentials in macOS Keychain.
- Transfers 115 share resources into configured movie/TV target folders.

## Legal Use

Use this tool only with accounts, memberships, resources, and cloud storage destinations you are authorized to access. This repository does not include credentials, content, media files, or any mechanism to bypass access controls.

This project is not affiliated with HDHive, 115, Telegram, Google Chrome, or TMDB.

## Requirements

- macOS.
- Google Chrome.
- Node.js 20+ and npm.
- A valid HDHive account/session.
- A valid 115 account/session.

The bootstrap script can ask to install missing Node.js or Chrome through Homebrew. It does not install prerequisites without confirmation unless `--yes` is passed explicitly.

## Install As A Codex Skill

Clone this repository into your Codex skills directory:

```bash
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
git clone https://github.com/SemiStack/hive115-transfer.git \
  "${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
```

Then run the bootstrap:

```bash
SKILL_DIR="${CODEX_HOME:-$HOME/.codex}/skills/hive115-transfer"
bash "$SKILL_DIR/scripts/bootstrap-hive115.sh"
```

Bootstrap will install the bundled CLI to:

```text
~/.local/share/hive115-transfer/hive115
~/.local/bin/hive115
```

## First Login

Check status:

```bash
hive115 auth status --check
```

If HDHive is not logged in:

```bash
hive115 hdhive-web login-cdp
```

If 115 is not logged in:

```bash
hive115 115 login
```

The CLI uses dedicated Chrome profiles:

```text
~/.config/hive115/hdhive-browser-profile
~/.config/hive115/115-browser-profile
```

Credentials are saved under the macOS Keychain service `hive115`. Do not export or commit cookies, tokens, app secrets, browser profiles, or `~/.config/hive115`.

## Usage

Dry-run a movie:

```bash
hive115 transfer "The Truman Show" --type movie --dry-run
```

Transfer a movie:

```bash
hive115 transfer "The Truman Show" --type movie
```

Transfer a TV show:

```bash
hive115 transfer "Westworld" --type tv
```

Configure target folders manually if bootstrap cannot auto-detect or create them:

```bash
hive115 config set --115-movie-cid "<movie cid>" --115-tv-cid "<tv cid>"
```

## Development

The CLI source lives in `tools/hive115`.

```bash
cd tools/hive115
npm install
npm test
```

Syntax checks:

```bash
find . -path '*/node_modules' -prune -o -name '*.mjs' -print0 | xargs -0 -n1 node --check
bash -n ../../scripts/bootstrap-hive115.sh
```

Package the skill:

```bash
node scripts/package-skill.mjs
```

## Security Notes

- No raw credentials are stored in this repository.
- Runtime state belongs in `~/.config/hive115` and macOS Keychain.
- Fixed browser profiles are protected by lock files under `~/.config/hive115/locks`.
- Public releases should be scanned for local paths, real cids, app ids, cookies, and tokens before publishing.

