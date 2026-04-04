#!/usr/bin/env bash

set -euo pipefail

entry='*/15 * * * * /Users/bless/wishlist-agent/scripts/watchdog.sh # wishlist-agent-watchdog'
tmp_file="$(mktemp)"

crontab -l 2>/dev/null > "$tmp_file" || true

if ! grep -Fqx "$entry" "$tmp_file"; then
  printf '%s\n' "$entry" >> "$tmp_file"
fi

crontab "$tmp_file"
rm -f "$tmp_file"
crontab -l
