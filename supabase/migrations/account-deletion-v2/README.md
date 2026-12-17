# Hisobni o'chirish v2 (account-deletion-v2)

Pilot uchun o'chirish qoidalarini yangilaydi. Mavjud o'chirish tizimi (o'rnatilgan, `ua_deletion_executor` egaligida) ustiga qo'yiladi.

- `prepare_account_deletion_telegram` — o'quvchi o'chirishni Telegram orqali tasdiqlaydi (server Telegram imzosini tekshiradi, `auth_date` ≤ 15 daqiqa). Telegram orqali qayta kirgan sessiya, sobiq ustoz va Ega bir marta to'xtatgan o'quvchi ham o'chira oladi. Hozir ustoz bo'lgan yoki guruhda ustoz sifatida turgan odam rad etiladi.
- `finish_account_deletion` endi ustozlik izlari, Ega tarixidagi shu odamga tegishli qatorlar va Telegram xabarnomalarini ham o'chiradi. Nashr qilingan testlar, rasmlar, guruhlar va fanlar qoladi, muallif/yaratuvchi ustuni bo'sh bo'ladi ("O'chirilgan ustoz").
- Shu uchun `test_owners.teacher_id`, `media.teacher_id`, `test_archive.archived_by`, `invites.created_by`, `group_requests.teacher_id` bo'sh bo'la oladi; faol guruhning `approved_by` ham bo'sh bo'la oladi.
- `account_deletion_jobs` dagi yakunlangan qator (tasodifiy raqam va o'chirilgan Clerk ID) holatni tekshirish uchun qoladi.

## O'rnatish va sinov

Tugallanmagan o'chirish ishi bo'lmasligi shart (migratsiya o'zi tekshiradi).

```sh
# quruq sinov: oxirgi COMMIT o'rniga ROLLBACK
sed 's/^COMMIT;$/ROLLBACK;/' supabase/migrations/account-deletion-v2/001_up.sql | psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/account-deletion-v2/001_up.sql
node --test tests/teacher-staging-pilot/account-deletion-v2-native.test.mjs
```

## Orqaga qaytarish

`001_down.sql` eski (v1) tozalashni qaytaradi. Biror sobiq ustoz o'chirilgandan keyin (muallifi bo'sh test yoki guruh paydo bo'lgach) qaytarib bo'lmaydi — fayl o'zi rad etadi.
