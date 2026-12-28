#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

fail() {
  echo "$1" >&2
  exit 1
}

have() {
  command -v "$1" >/dev/null 2>&1
}

as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif have sudo; then
    sudo "$@"
  else
    fail "Servono i privilegi di amministratore per installare Git e Node.js 22."
  fi
}

as_root_e() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif have sudo; then
    sudo -E "$@"
  else
    fail "Servono i privilegi di amministratore per installare Git e Node.js 22."
  fi
}

node_major() {
  if ! have node; then
    echo 0
    return
  fi
  node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0
}

node_ok() {
  [ "$(node_major)" -ge 22 ]
}

refresh_unix_path() {
  export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/local/opt/node@22/bin:/opt/homebrew/opt/node@22/bin:${PATH}"
  hash -r 2>/dev/null || true
}

ensure_macos() {
  refresh_unix_path
  if [ -x /opt/homebrew/bin/brew ]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  elif [ -x /usr/local/bin/brew ]; then
    eval "$(/usr/local/bin/brew shellenv)"
  fi

  local need_git=0
  have git || need_git=1

  if [ "$need_git" -eq 1 ] || ! node_ok; then
    if ! have brew; then
      echo "Homebrew non trovato. Provo a installarlo (può servire la password di amministratore)..."
      NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || true
      if [ -x /opt/homebrew/bin/brew ]; then
        eval "$(/opt/homebrew/bin/brew shellenv)"
      elif [ -x /usr/local/bin/brew ]; then
        eval "$(/usr/local/bin/brew shellenv)"
      fi
    fi

    if have brew; then
      if ! have git; then
        echo "Installo Git con Homebrew..."
        brew install git
      fi
      if ! node_ok; then
        echo "Installo Node.js 22 con Homebrew..."
        brew install node@22
        export PATH="$(brew --prefix node@22)/bin:${PATH}"
        hash -r 2>/dev/null || true
      fi
    fi
  fi

  if ! have git; then
    echo "Git non è ancora disponibile. Avvio l'installazione degli strumenti da riga di comando di Apple..."
    xcode-select --install >/dev/null 2>&1 || true
    fail "Completa l'installazione nella finestra di macOS, poi riesegui questo script.
Per autenticarti su GitHub: gh auth login
Oppure usa un token personale quando Git chiede username e password."
  fi

  if ! node_ok; then
    echo "Installo Node.js 22 dal pacchetto ufficiale nodejs.org..."
    local pkg tmp
    pkg="$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | awk '/ node-v22\.[0-9.]*\.pkg$/ { print $2; exit }')"
    [ -n "$pkg" ] || fail "Impossibile trovare il pacchetto Node.js 22 su nodejs.org."
    tmp="/tmp/sakso-${pkg}"
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/${pkg}" -o "$tmp"
    as_root installer -pkg "$tmp" -target /
    refresh_unix_path
  fi

  have git || fail "Git non è disponibile dopo l'installazione."
  node_ok || fail "Node.js 22 o successivo non è disponibile dopo l'installazione."
}

ensure_linux() {
  refresh_unix_path
  if have git && node_ok; then
    return
  fi

  if have apt-get; then
    as_root apt-get update
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y git curl ca-certificates gnupg
    if ! node_ok; then
      curl -fsSL https://deb.nodesource.com/setup_22.x | as_root_e bash -
      as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
    fi
  elif have dnf; then
    as_root dnf install -y git curl ca-certificates
    if ! node_ok; then
      as_root dnf install -y nodejs npm || true
      refresh_unix_path
      if ! node_ok; then
        curl -fsSL https://rpm.nodesource.com/setup_22.x | as_root bash -
        as_root dnf install -y nodejs
      fi
    fi
  elif have yum; then
    as_root yum install -y git curl ca-certificates
    if ! node_ok; then
      as_root yum install -y nodejs npm || true
      refresh_unix_path
      if ! node_ok; then
        curl -fsSL https://rpm.nodesource.com/setup_22.x | as_root bash -
        as_root yum install -y nodejs
      fi
    fi
  elif have pacman; then
    as_root pacman -Sy --noconfirm git curl ca-certificates nodejs npm
  elif have zypper; then
    as_root zypper --non-interactive install git curl ca-certificates
    if ! node_ok; then
      as_root zypper --non-interactive install nodejs npm || true
      refresh_unix_path
      if ! node_ok; then
        curl -fsSL https://rpm.nodesource.com/setup_22.x | as_root bash -
        as_root zypper --non-interactive install nodejs
      fi
    fi
  else
    fail "Non trovo apt, dnf, yum, pacman o zypper.
Installa Git e Node.js 22, poi riesegui questo script."
  fi

  refresh_unix_path
  have git || fail "Git non è disponibile dopo l'installazione."
  node_ok || fail "Node.js 22 o successivo non è disponibile dopo l'installazione."
}

os="$(uname -s)"
case "$os" in
  Darwin) ensure_macos ;;
  Linux) ensure_linux ;;
  *) fail "Sistema non supportato per l'avvio automatico: $os" ;;
esac

if [ -f package-lock.json ]; then
  npm ci
else
  npm install
fi

npm run serve
