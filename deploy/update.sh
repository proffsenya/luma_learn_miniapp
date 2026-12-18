#!/usr/bin/env bash
# Run from a fresh release archive on the existing Ubuntu VPS.
set -euo pipefail
export LC_ALL=C.UTF-8
release=$(cd "$(dirname "$0")/.." && pwd)
domain=${1:?Pass the HTTPS domain}
[[ $domain =~ ^[a-z0-9][a-z0-9.-]+$ && $EUID = 0 && $release != /opt/luma ]]
cd /opt/luma
cfg=/etc/luma/luma.env
export PATH=/opt/luma-node/bin:$PATH
exec 9>/run/lock/luma-release.lock
flock -n 9 || { echo 'Другое обновление уже запущено'; exit 1; }
systemctl is-active --quiet luma
systemctl is-active --quiet caddy
test -s "$cfg"
test -x /opt/luma-node/bin/node
sudo -u luma /usr/local/bin/holst --version
cmp package-lock.json "$release/package-lock.json" || { echo 'Зависимости изменились. Требуется отдельное обновление.'; exit 1; }
node --check "$release/server/index.mjs"
node --check "$release/public/app.js"
node --env-file="$cfg" --input-type=module - "$domain" <<'JS'
const cfg = process.env;
if (!cfg.TELEGRAM_BOT_TOKEN || !cfg.DEEPSEEK_API_KEY || !cfg.HOLST_SESSION_KEY ||
    !/^[1-9]\d{0,15}$/.test(cfg.LUMA_OWNER_ID||'') ||
    (cfg.LUMA_SUPPORT_WEBHOOK_SECRET && !/^[\w-]{32,128}$/.test(cfg.LUMA_SUPPORT_WEBHOOK_SECRET))) {
  console.error('Проверь настройки Luma в /etc/luma/luma.env'); process.exit(1);
}
try {
  const request = async action => {
    const response = await fetch('https://api.telegram.org/bot'+cfg.TELEGRAM_BOT_TOKEN+'/'+action,{signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error();
    return (await response.json()).result;
  };
  if ((await request('getMe')).username !== 'luma_lang_bot') throw Error();
  const {url} = await request('getWebhookInfo');
  if (url && url !== 'https://'+process.argv[2]+'/api/telegram/support') {
    console.error('У бота есть другой webhook. Оставил его без изменений.');process.exit(1);
  }
} catch { console.error('Не удалось проверить бота Luma в Telegram.');process.exit(1); }
JS
backup=$(mktemp -d /root/luma-backup.XXXXXXXX)
echo "Резервная копия в $backup"
cp -p "$cfg" "$backup/luma.env"
parts=(server public scripts deploy README.md package.json package-lock.json .env.example .env.holst.example)
tar -cf "$backup/files.tar" "${parts[@]}"
sudo -u postgres pg_dump -Fc -d luma > "$backup/luma.dump"
pg_restore --list "$backup/luma.dump" >/dev/null
model=data/voice/ggml-tiny.en.bin
if ! sudo -u luma test -x data/voice/whisper-cli || ! sudo -u luma test -r "$model" ||
   ! echo "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f  $model" | sha256sum --status -c -; then
  bash "$release/deploy/install-voice.sh"
fi
sudo -u luma /opt/luma-node/bin/node --input-type=module - "$model" <<'JS'
import {execFileSync} from 'node:child_process';
const wav=Buffer.alloc(64044);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);
wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(64000,40);
execFileSync('data/voice/whisper-cli',['-m',process.argv[2],'-t','1','-ng','-nt','-l','en','-of','luma','-f','-'],{input:wav,timeout:25000,stdio:['pipe','ignore','pipe']});
JS
rollback() {
  trap - ERR
  echo 'Проверка обновления не прошла. Восстанавливаю предыдущий код и настройки.'
  systemctl stop luma || true
  tar -xf "$backup/files.tar"
  cp -p "$backup/luma.env" "$cfg"
  systemctl start luma
  exit 1
}
trap rollback ERR
systemctl stop luma
cp -R "$release"/{server,public,scripts,deploy,README.md,package.json,package-lock.json,.env.example,.env.holst.example} .
if ! node --env-file="$cfg" -e 'process.exit(process.env.LUMA_SUPPORT_WEBHOOK_SECRET ? 0 : 1)'; then
  secret=$(openssl rand -hex 32)
  sed -i '/^LUMA_SUPPORT_WEBHOOK_SECRET=/d' "$cfg"
  printf '\nLUMA_SUPPORT_WEBHOOK_SECRET=%s\n' "$secret" >> "$cfg"
  unset secret
fi
sed -i '/^LUMA_SPEECH_ENABLED=/d' "$cfg"
printf '\nLUMA_SPEECH_ENABLED=1\n' >> "$cfg"
chmod 600 "$cfg"
systemctl start luma
base=http://127.0.0.1:3000
curl -fs --max-time 5 --retry 12 --retry-delay 1 --retry-connrefused "$base/" >/dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/api/state")" = 401
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/api/telegram/support")" = 405
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/api/speech/model")" = 401
curl -fsS --max-time 20 "https://$domain/app.js" | cmp - "$release/public/app.js"
curl -fsS --max-time 30 "https://$domain/whisper.wasm" | cmp - "$release/public/whisper.wasm"
systemctl is-active --quiet luma
trap - ERR
echo 'Luma обновлена. Подключаю поддержку Telegram.'
node --env-file="$cfg" scripts/telegram-support-webhook.mjs "https://$domain"
echo 'Обновление завершено. Открой Mini App заново.'
