# Backup và khôi phục database

## Backup

- Cron gọi `scripts/backup.sh` mỗi giờ; script chỉ backup khi bản gần nhất đã quá 7 ngày.
- File nằm ở `~/tango-backups/`, giữ 10 bản mới nhất. Nhật ký: `~/tango-backups/backup.log`.
- Backup ngay (nên làm trước khi đổi schema hay xóa nhiều dữ liệu):

```bash
scripts/backup.sh --force
```

Mỗi ngày một file: chạy lại trong ngày sẽ **ghi đè** bản của ngày đó. Muốn giữ bản trước khi sửa dữ liệu thì đổi tên nó (tên không bắt đầu bằng `tango-` thì không bị dọn).

- Xem hoặc tắt lịch: `crontab -l`, `crontab -e`.

## Xem trong file có gì (không cần database)

```bash
pg_restore --list ~/tango-backups/tango-YYYY-MM-DD.dump
```

```bash
pg_restore --data-only --table=Vocabulary -f - ~/tango-backups/tango-YYYY-MM-DD.dump | less
```

## Thử khôi phục vào PostgreSQL trên máy

Cần cài server một lần: `sudo apt install postgresql`.

```bash
sudo -u postgres createuser --createdb "$USER"
```

```bash
createdb tango_restore
```

```bash
pg_restore --no-owner --no-privileges -d tango_restore ~/tango-backups/tango-YYYY-MM-DD.dump
```

```bash
psql -d tango_restore -c 'SELECT (SELECT count(*) FROM "Lesson") AS lesson, (SELECT count(*) FROM "Vocabulary") AS vocabulary, (SELECT count(*) FROM "Kanji") AS kanji, (SELECT count(*) FROM "Grammar") AS grammar'
```

```bash
dropdb tango_restore
```

## Khi database thật bị mất

1. Tạo database **mới, trống** (dự án Neon mới hoặc nhà cung cấp khác). Không nạp đè lên database đang có dữ liệu.
2. Lấy chuỗi kết nối **trực tiếp** (không có `-pooler`), rồi chạy lệnh dưới đây. Lệnh sẽ hỏi chuỗi kết nối và không lưu nó vào lịch sử shell.

```bash
read -rsp 'Chuỗi kết nối database mới: ' NEW_URL && pg_restore --no-owner --no-privileges --exit-on-error -d "$NEW_URL" ~/tango-backups/tango-YYYY-MM-DD.dump; unset NEW_URL
```

3. Đổi `DATABASE_URL` trên Render và trong `.env` ở máy, deploy lại BE.
