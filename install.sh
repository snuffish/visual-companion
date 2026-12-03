#!/usr/bin/env bash
# Builds Visual Companion on this machine and links `vc` into ~/.local/bin.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bin_dir="${HOME}/.local/bin"

npm --prefix "$root" ci
npm --prefix "$root" run build

mkdir -p "$bin_dir"
ln -sfn "$root/bin/vc" "$bin_dir/vc"
echo "Linked $bin_dir/vc -> $root/bin/vc"

token_file="${HOME}/.claude/settings.api-key.json"
if [[ ! -f "$token_file" ]]; then
  echo "Next: run \`claude setup-token\` and save the token as env.CLAUDE_CODE_OAUTH_TOKEN in $token_file (chmod 600)."
fi
echo "Check the setup any time with: vc doctor"
