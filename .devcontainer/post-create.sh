#!/usr/bin/env bash
set -euo pipefail

npm install -g pnpm@10.26.0
pnpm install --frozen-lockfile
pnpm --filter @switchboard/api db:generate
pnpm exec playwright install --with-deps chromium

echo
echo "Ready. Run 'make up' and then 'make reset' to start Switchboard with seed data."
