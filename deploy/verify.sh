#!/bin/bash
# Run on the VPS after DNS, Caddy and native services are up.
set -euo pipefail
domain=${1:?Supply the DNS name}
[[ $domain =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+$ ]]
test "$(sudo -u luma psql -X -d luma -Atqc "SELECT current_setting('listen_addresses')='' AND inet_server_addr() IS NULL")" = t
listeners=$(ss -H -lnt 'sport = :5432 or sport = :3000')
[[ $(awk '{print $4}' <<<"$listeners") == '127.0.0.1:3000' ]]
LC_ALL=C ufw status verbose | grep -q 'Default: deny (incoming)'
curl --fail --silent --show-error --max-time 15 "https://$domain/" >/dev/null
test "$(curl -sS --max-time 15 -o /dev/null -w '%{redirect_url}' "http://$domain/")" = "https://$domain/"
test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "https://$domain/api/state")" = 401
echo 'Local socket, listeners, default incoming policy, HTTPS, redirect and anonymous access checked.'
