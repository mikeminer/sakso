#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

fail() {
  echo "$1" >&2
  exit 1
}

if ! command -v node >/dev/null 2>&1; then
  fail "Node.js 22 o successivo non è installato.
Scaricalo da https://nodejs.org/"
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  fail "Trovato Node.js $(node -v), ma Sakso richiede Node.js 22 o successivo.
Scaricalo da https://nodejs.org/"
fi

if ! command -v git >/dev/null 2>&1; then
  fail "Git non è installato.
Scaricalo da https://git-scm.com/downloads"
fi

if [ -f package-lock.json ]; then
  npm ci
else
  npm install
fi

npm run serve
