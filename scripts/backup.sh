#!/usr/bin/env bash
# Backup database Tango (chỉ đọc database, không ghi gì).
#
#   scripts/backup.sh           chỉ backup khi bản gần nhất đã quá 7 ngày (cron gọi)
#   scripts/backup.sh --force   backup ngay
#
# Đổi được bằng biến môi trường: BACKUP_DIR, BACKUP_EVERY_DAYS, BACKUP_KEEP
set -euo pipefail
umask 077 # file backup chỉ tài khoản này đọc được

APP_DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/tango-backups}"
EVERY_DAYS="${BACKUP_EVERY_DAYS:-7}"
KEEP="${BACKUP_KEEP:-10}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
LOG="$BACKUP_DIR/backup.log"

log() {
  echo "$(date '+%F %T') $*" >>"$LOG"
  if [ -t 1 ]; then echo "$*"; fi
}

# Không cho hai lần chạy chồng nhau
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || exit 0

if [ "${1:-}" != "--force" ]; then
  recent="$(find "$BACKUP_DIR" -maxdepth 1 -name 'tango-*.dump' -mmin "-$((EVERY_DAYS * 1440))" -print -quit)"
  [ -z "$recent" ] || exit 0
fi

tmp="$BACKUP_DIR/.tango.partial"
trap 'rm -f "$tmp"' EXIT

# Tách DATABASE_URL thành biến PG* để mật khẩu không hiện trong danh sách tiến trình
if ! settings="$(
  python3 - "$APP_DIR/.env" <<'PY'
import shlex, sys
from urllib.parse import parse_qs, unquote, urlsplit

url = None
for line in open(sys.argv[1], encoding='utf-8'):
    if line.startswith('DATABASE_URL='):
        url = line.split('=', 1)[1].strip().strip('"\'')
if not url:
    sys.exit(1)

parts = urlsplit(url)
query = parse_qs(parts.query)
env = {
    # pg_dump cần kết nối trực tiếp, không qua pooler của Neon
    'PGHOST': (parts.hostname or '').replace('-pooler.', '.'),
    'PGPORT': str(parts.port or 5432),
    'PGUSER': unquote(parts.username or ''),
    'PGPASSWORD': unquote(parts.password or ''),
    'PGDATABASE': unquote(parts.path.lstrip('/')),
    'PGSSLMODE': query.get('sslmode', ['prefer'])[0],
    # Neon đang ngủ thì cần chờ nó thức dậy
    'PGCONNECT_TIMEOUT': '30',
}
for key, value in env.items():
    print(f'export {key}={shlex.quote(value)}')
PY
)"; then
  log "LỖI: không đọc được DATABASE_URL trong $APP_DIR/.env"
  exit 1
fi
eval "$settings"

if ! error="$(pg_dump --format=custom --no-owner --no-privileges --file="$tmp" 2>&1)"; then
  log "LỖI: pg_dump thất bại: $error"
  exit 1
fi

# Chỉ nhận file đọc được và có dữ liệu
if ! pg_restore --list "$tmp" | grep -q 'TABLE DATA'; then
  log "LỖI: file backup không có dữ liệu bảng nào"
  exit 1
fi

file="$BACKUP_DIR/tango-$(date +%F).dump"
mv "$tmp" "$file"
log "OK: $file ($(du -h "$file" | cut -f1))"

# Tên có ngày nên sắp theo tên là sắp theo thời gian; chỉ giữ các bản mới nhất
find "$BACKUP_DIR" -maxdepth 1 -name 'tango-*.dump' | sort -r | tail -n "+$((KEEP + 1))" |
  while IFS= read -r old; do rm -f -- "$old"; done
