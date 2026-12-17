# Ustoz ismi (teacher-name)

Bu migratsiya faqat **qo'shadi**: `ua_cabinet.teacher_set_name(actor, ism, familiya)` funksiyasi. U kirgan, faol va tasdiqlangan ustozga **faqat o'z** ism-familiyasini o'zgartirishga ruxsat beradi. Kabinet serveri (`ua_cabinet_stage`) odamlar jadvaliga baribir yozolmaydi: rol, ruxsat va boshqa maydonlar yopiq qoladi.

- Server to'liq harf qoidasini tekshiradi (o'quvchi ismi bilan bir xil). Baza o'z chegarasini ham ushlaydi: bo'sh joysiz chetlar, 1–64 belgi, boshqaruv belgilari yo'q.
- Har bir o'zgarish `staff_audit` ga `updateName` bo'lib yoziladi.

## O'rnatish va sinov

Avval `owner-subjects` o'rnatilgan bo'lishi shart.

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/teacher-name/001_up.sql
node --test tests/teacher-staging-pilot/teacher-name-native.test.mjs
```

Server kodi migratsiyadan oldin joylansa, ism o'zgartirish "hozircha mavjud emas" deb javob beradi; qolgan hammasi avvalgidek ishlaydi.

## Orqaga qaytarish

`001_down.sql` faqat funksiyani olib tashlaydi. O'zgartirilgan ismlar o'zgarishsiz qoladi.
