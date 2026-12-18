#!/usr/bin/env bash
# Send only the exact main commit already published on GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."
host=${1:?Pass user@host}
domain=${2:?Pass the HTTPS domain}
[[ $host =~ ^root@[a-zA-Z0-9.-]+$ && $domain =~ ^[a-z0-9][a-z0-9.-]+$ ]]
rev=$(git rev-parse --verify HEAD)
remote=$(git ls-remote --exit-code origin refs/heads/main | cut -f1)
[[ $rev == "$remote" ]] || { echo 'Версии на Mac и GitHub различаются. Остановлено.'; exit 1; }
echo "Публикую $rev на $domain"
git archive --format=tar.gz "$rev" | ssh -o StrictHostKeyChecking=yes "$host" "
  set -eu
  stage=\$(mktemp -d)
  trap 'rm -rf -- \"\$stage\"' EXIT
  cd \"\$stage\"
  tar -xzf -
  bash deploy/update.sh '$domain'
"
