#!/bin/bash
# Dedicated Ubuntu host, native services only. Preview unless --apply is explicit.
set -euo pipefail
export LC_ALL=C
port=${1:-}
if ! [[ $port =~ ^[1-9][0-9]{0,4}$ ]] || ((port>65535 || port==3000 || port==5432 || port==80 || port==443)); then
  echo "Usage: bash firewall.sh SSH_PORT [--apply]" >&2; exit 2
fi
apply=false
case ${2:-} in
  --apply) apply=true ;;
  '') ;;
  *) exit 2 ;;
esac
if $apply; then
  [[ $EUID == 0 ]] || { echo 'Run as root.' >&2; exit 1; }
  grep -q '^IPV6=yes$' /etc/default/ufw || { echo 'Enable UFW IPv6 first.' >&2; exit 1; }
  if [[ -n ${SSH_CONNECTION:-} && ${SSH_CONNECTION##* } != "$port" ]]; then
    echo 'Current SSH connection uses a different port.' >&2; exit 1
  fi
  ss -H -lnt "sport = :$port" | grep . >/dev/null || { echo 'SSH port is not listening.' >&2; exit 1; }
  ufw status | grep -qx 'Status: inactive' || { echo 'Existing firewall detected. Review rules manually.' >&2; exit 1; }
  existing=$(ufw show added)
  if grep -q '^ufw ' <<<"$existing"; then
    echo 'Existing UFW rules detected. Review manually.' >&2; exit 1
  fi
fi
rule() {
  if $apply; then ufw "$@"; else printf 'ufw %s\n' "$*"; fi
}
rule allow "$port/tcp"
rule allow 80/tcp
rule allow 443/tcp
rule deny 3000/tcp
rule deny 5432/tcp
rule default deny incoming
rule default allow outgoing
rule --force enable
rule status verbose
