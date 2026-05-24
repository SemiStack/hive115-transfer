#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
NODE_BOOTSTRAP="$SCRIPT_DIR/bootstrap-hive115.mjs"

ASSUME_YES=0
NO_INSTALL_PREREQS=0
for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES=1 ;;
    --no-install-prereqs) NO_INSTALL_PREREQS=1 ;;
  esac
done

main() {
  if [[ "$(uname -s)" != "Darwin" ]]; then
    fail "当前 hive115 打包版本只支持 macOS，因为凭证存储依赖 macOS Keychain。"
  fi

  local need_node=0
  local need_chrome=0
  node_ok || need_node=1
  chrome_ok || need_chrome=1

  if [[ "$need_node" == 1 || "$need_chrome" == 1 ]]; then
    print_missing "$need_node" "$need_chrome"
    if [[ "$NO_INSTALL_PREREQS" == 1 ]]; then
      fail "缺少前置依赖。请安装后重试，或去掉 --no-install-prereqs 让脚本询问是否安装。"
    fi
    if confirm "是否通过 Homebrew 安装缺失的前置依赖？"; then
      install_prereqs "$need_node" "$need_chrome"
    else
      fail "用户取消安装前置依赖。"
    fi
  fi

  refresh_brew_path
  node_ok || fail "Node.js 20+ / npm 仍不可用。请安装后重试。"
  chrome_ok || fail "Google Chrome 仍不可用。请安装后重试。"
  exec node "$NODE_BOOTSTRAP" "$@"
}

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  command -v npm >/dev/null 2>&1 || return 1
  node -e 'const major = Number(process.versions.node.split(".")[0]); process.exit(major >= 20 ? 0 : 1)' >/dev/null 2>&1
}

chrome_ok() {
  [[ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]] \
    || [[ -x "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary" ]]
}

print_missing() {
  local need_node="$1"
  local need_chrome="$2"
  echo "缺少前置依赖："
  if [[ "$need_node" == 1 ]]; then
    echo "  - Node.js 20+ / npm"
  fi
  if [[ "$need_chrome" == 1 ]]; then
    echo "  - Google Chrome"
  fi
  echo
  echo "如果同意，脚本将使用 Homebrew 执行："
  if ! brew_path >/dev/null 2>&1; then
    echo "  - 安装 Homebrew（官方安装脚本）"
  fi
  if [[ "$need_node" == 1 ]]; then
    echo "  - brew install node"
  fi
  if [[ "$need_chrome" == 1 ]]; then
    echo "  - brew install --cask google-chrome"
  fi
  echo
}

install_prereqs() {
  local need_node="$1"
  local need_chrome="$2"
  ensure_brew
  local brew
  brew="$(brew_path)"
  if [[ "$need_node" == 1 ]]; then
    "$brew" install node
  fi
  if [[ "$need_chrome" == 1 ]]; then
    "$brew" install --cask google-chrome
  fi
  refresh_brew_path
}

ensure_brew() {
  if brew_path >/dev/null 2>&1; then
    return
  fi
  if confirm "未找到 Homebrew。是否运行 Homebrew 官方安装脚本？"; then
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    refresh_brew_path
    brew_path >/dev/null 2>&1 || fail "Homebrew 安装后仍不可用。请按 Homebrew 输出把 brew 加入 PATH 后重试。"
  else
    fail "缺少 Homebrew，无法自动安装 Node.js / Chrome。"
  fi
}

brew_path() {
  if command -v brew >/dev/null 2>&1; then
    command -v brew
    return
  fi
  if [[ -x "/opt/homebrew/bin/brew" ]]; then
    echo "/opt/homebrew/bin/brew"
    return
  fi
  if [[ -x "/usr/local/bin/brew" ]]; then
    echo "/usr/local/bin/brew"
    return
  fi
  return 1
}

refresh_brew_path() {
  if [[ -x "/opt/homebrew/bin/brew" ]]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  elif [[ -x "/usr/local/bin/brew" ]]; then
    eval "$(/usr/local/bin/brew shellenv)"
  fi
}

confirm() {
  local prompt="$1"
  if [[ "$ASSUME_YES" == 1 ]]; then
    echo "$prompt yes"
    return 0
  fi
  if [[ ! -t 0 ]]; then
    echo "$prompt"
    echo "当前不是交互终端，无法确认。可在终端重跑并手动确认，或显式传入 --yes。"
    return 1
  fi
  local reply
  read -r -p "$prompt [y/N] " reply
  case "$reply" in
    y|Y|yes|YES|Yes) return 0 ;;
    *) return 1 ;;
  esac
}

fail() {
  echo "$1" >&2
  exit 1
}

main "$@"
