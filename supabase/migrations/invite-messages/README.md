# Bot taklif xabarlari (invite-messages)

Bu migratsiya faqat **qo'shadi**. Bot o'quvchiga guruh taklifini yuborganda Telegram xabarining raqami `ua_cabinet.invite_messages` ga yoziladi. Xabar:

- taklif muddati tugaganda (24 soat) yoki
- o'quvchi guruhga qo'shilishi bilan darhol

botdan o'chiriladi. Telegram bot o'z xabarini faqat 48 soat ichida o'chira oladi: `delete_until = sent_at + 48 soat`, undan keyin urinish to'xtaydi (`expired`).
Ustoz o'zi tarqatgan havolalar bunga kirmaydi.

| Rol | Ruxsat |
|---|---|
| `ua_cabinet_delivery` (bot fon ishi) | o'qish, yozish, holat va o'chirish vaqtini yangilash |
| `ua_cabinet_stage` (kabinet serveri) | o'qish va faqat `delete_after` ni oldinga surish (o'quvchi guruhga qo'shilganda) |

## O'rnatish va sinov

Avval `teacher-staging` o'rnatilgan bo'lishi shart.

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/invite-messages/001_up.sql
node --test tests/teacher-staging-pilot/invite-messages-native.test.mjs
```

Server kodi migratsiyadan oldin ham joylanishi mumkin: jadval bo'lmasa xabar yozilmaydi va o'chirilmaydi (avvalgi holat).

## Orqaga qaytarish

`001_down.sql` jadvalni olib tashlaydi. Shundan keyin yuborilgan taklif xabarlari yana o'chirilmaydi; avval yozilganlari Telegram'da qoladi.
