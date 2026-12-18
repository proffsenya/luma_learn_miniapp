# Luma на отдельном VPS Ubuntu

Схема рассчитана на один экземпляр Node.js, отдельный кластер PostgreSQL и Caddy на той же машине. Команды выполняются на VPS из /opt/luma. Используйте чистый сервер с доступом к консоли хостинга. На общей машине сначала проверьте зависимые сервисы. Не меняйте настройки общего PostgreSQL и существующие правила UFW по этому шаблону.

## Служба и секреты

1. Установите Node.js 22.18+ в /usr/bin/node, PostgreSQL, Caddy, UFW и holst-cli в /usr/local/bin/holst. Разместите исходники в /opt/luma без локальных данных. Выполните `npm ci --omit=dev`. Код должен быть доступен сервису только для чтения.
2. Создайте системного пользователя и отдельную БД с локальной peer-аутентификацией. Следующие команды предназначены для первого запуска.

```bash
sudo useradd --system --user-group --home-dir /var/lib/luma --shell /usr/sbin/nologin luma
sudo -u postgres createuser --no-superuser --no-createdb --no-createrole luma
sudo -u postgres createdb -O luma luma
sudo install -d -m 0700 /etc/luma
if ! sudo test -e /etc/luma/luma.env; then
  sudo install -m 0600 .env.example /etc/luma/luma.env
fi
sudo chmod 0600 /etc/luma/luma.env
sudo sh -ec '
  file=/etc/luma/luma.env
  if ! grep -Eq "^[[:space:]]*HOLST_SESSION_KEY[[:space:]]*=[[:space:]]*[^[:space:]]" "$file"; then
    key=$(openssl rand -base64 32)
    sed -i "/^[[:space:]]*HOLST_SESSION_KEY[[:space:]]*=/d" "$file"
    printf "\nHOLST_SESSION_KEY=%s\n" "$key" >>"$file"
  fi
'
sudoedit /etc/luma/luma.env
```

Заполните TELEGRAM_BOT_TOKEN, LUMA_OWNER_ID, DEEPSEEK_API_KEY и HOLST_CLI_BIN. Храните отдельную защищённую копию HOLST_SESSION_KEY. При обновлениях сохраните прежний ключ. Служба сама задаёт пути, адрес приложения и подключение к БД через сокет. Временный каталог /run/luma должен находиться на tmpfs.

## База и сеть

Проверьте `pg_lsclusters` и `sudo -u postgres psql -Atc 'show config_file'`. Для выделенного кластера с портом 5432 и включённым include_dir conf.d скопируйте deploy/luma-postgres.conf в conf.d рядом с postgresql.conf. Перезапустите только этот кластер через `sudo pg_ctlcluster ВЕРСИЯ ИМЯ restart`. Убедитесь, что `sudo -u luma psql -X -d luma -Atc "SHOW listen_addresses"` выдаёт пустую строку. Не открывайте 5432 и 3000 в панели хостинга.

```bash
sudo install -m 0644 deploy/luma.service /etc/systemd/system/luma.service
sudo systemctl daemon-reload
sudo systemctl enable --now luma
```

Проверьте фактический порт SSH по последнему полю SSH_CONNECTION. Держите текущую сессию открытой и проверьте повторный вход во второй сессии. Скрипт рассчитан на чистый UFW с IPv6. Первый вызов только печатает правила. Второй включает их.

```bash
ssh_port=${SSH_CONNECTION##* }
bash deploy/firewall.sh "$ssh_port"
sudo SSH_CONNECTION="$SSH_CONNECTION" bash deploy/firewall.sh "$ssh_port" --apply
```

В панели хостинга разрешите входящие TCP 80 и 443, SSH по фактическому порту с административных адресов. Примените ограничения и для IPv6. Не публикуйте порты контейнеров.

## HTTPS

Направьте A и при наличии IPv6 AAAA на этот сервер. Подставьте собственное доменное имя без схемы и пути. На новом выделенном сервере замените стандартную конфигурацию Caddy после проверки.

```bash
domain=luma.example.org
sed "s/[{]\\\$LUMA_DOMAIN[}]/$domain/g" deploy/Caddyfile | sudo tee /etc/caddy/Luma.Caddyfile >/dev/null
sudo caddy validate --adapter caddyfile --config /etc/caddy/Luma.Caddyfile
sudo install -m 0644 /etc/caddy/Luma.Caddyfile /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
sudo bash deploy/verify.sh "$domain"
```

Caddy получает сертификат и перенаправляет HTTP на HTTPS. Проверьте с внешней сети, что HTTPS открывается, а 3000 и 5432 недоступны по обоим протоколам IP. В BotFather укажите HTTPS-адрес только после проверки. Никогда не публикуйте npm run dev.


## Личные обращения в LumaLearn

На сервере настройте существующие `TELEGRAM_BOT_TOKEN`, `LUMA_OWNER_ID` и новый `LUMA_SUPPORT_WEBHOOK_SECRET` (например, значение из `openssl rand -hex 32`). Владелец должен уже запустить этого бота в личке. После установки кода и перезапуска Luma запустите `node --env-file=/etc/luma/luma.env scripts/telegram-support-webhook.mjs https://lumalearn.pro`. Скрипт не заменяет чужой webhook и не сбрасывает очередь обновлений. Укажите актуальный публичный HTTPS-адрес.

При публикации скрипт добавляет команды в меню Telegram. Команда `/start` открывает приветствие с кнопкой приложения. Команда `/support` включает приём следующего сообщения на 15 минут. Можно написать без цитаты, отменить через `/cancel`. После перезапуска сервера повторите команду. Владелец получает собственное обращение как тест. На обращения других пользователей отвечайте через «Ответить» на сообщение с обращением.

С другого аккаунта проверьте `https://t.me/luma_lang_bot?start=support`: отправьте обращение, ответьте на него из лички владельца, проверьте доставку обратно. Только потом разместите ссылку поддержки в группе. Обращения не отправляются в публичную группу и не сохраняются в базе Luma.

## Обновление работающей Luma

Для уже настроенного Ubuntu VPS с каталогом /opt/luma, Node.js в /opt/luma-node, базой luma и ботом @luma_lang_bot запустите на Mac из корня проекта `bash deploy/publish.sh root@HOST DOMAIN`. Замените HOST адресом проверенного SSH-сервера, DOMAIN доменом без https://. Нужен доступ к origin и ранее проверенный ключ хоста SSH.

Скрипт передаст архив текущего коммита, если он совпадает с main на GitHub. Локальные ключи, сессии и база в архив не входят. При изменении зависимостей или обнаружении чужого webhook установка остановится. Резервная копия кода, конфигурации с секретами и дамп базы сохраняются в закрытом каталоге /root/luma-backup.*. Старые копии остаются на сервере. Следите за свободным местом.

До перезапуска скрипт проверяет Whisper Tiny.en и при необходимости собирает его. Затем кратко останавливает Luma, обновляет код и запускает приложение с автоматическим расширением схемы PostgreSQL. При ошибке запуска или проверки HTTPS восстанавливаются прежние код и настройки. Новые таблицы остаются, дамп базы автоматически не восстанавливается. Установка webhook идёт после проверки приложения. Если Telegram недоступен на этом шаге, приложение остаётся обновлённым, повторите подключение по инструкции выше.

На уже подключённых досках проверьте переключатель «Проверять только изменения». Первый фоновый проход запоминает материалы, следующие проходят каждые 30 минут. Проверьте два аккаунта для поддержки и доступ Telegram к микрофону.
