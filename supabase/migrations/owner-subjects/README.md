# Ega fanlarni boshqaradi

Bu migratsiya faqat **qo'shadi**: mavjud jadval, funksiya yoki qoidalarning birortasi o'zgarmaydi va o'chmaydi.

- `ua_cabinet.subjects` — fanlar ro'yxati. Boshida faqat ma'lumotlarda allaqachon ishlatilayotgan **Fizika** (`physics`) bo'ladi. Kabinet serveri ro'yxatni faqat o'qiydi.
- `ua_cabinet.owner_add_subject(actor, id, title)` — tizimga kirgan Ega bitta fan qo'shadi. Nom 2–40 belgi bo'lishi kerak, bir xil nomli (katta-kichik harf farq qilmaydi) yoki bir xil id'li fan qayta qo'shilmaydi.
- `ua_cabinet.owner_assign_teacher_subject(actor, target, subject)` — `owner_assign_teacher()` bilan bir xil tekshiruvlar, faqat fan ro'yxatdagi istalgan fan bo'lishi mumkin. Eski, faqat fizika uchun funksiya va uning qoidalari joyida qoladi. Server fizikani hamon eski yo'l bilan tayinlaydi.

Ikkala funksiya ham Egani o'z tranzaksiyasi ichida tekshiradi (`ua.phase='domain'`, `ua.person_id` = Ega, rol aynan `owner`, `staff_access.approved`). Ustoz va o'quvchi ruxsatlari o'zgarmaydi.

## O'rnatish va sinov

Avval `teacher-staging`, `teacher-notifications`, `single-role` va `owner-assign` o'rnatilgan bo'lishi shart. Boshqariladigan operator bajaradi, vaqtinchalik `ua_owner` huquqi oxirida qaytarib olinadi:

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/owner-subjects/001_up.sql
node --test tests/teacher-staging-pilot/owner-subjects-native.test.mjs tests/teacher-staging-pilot/owner-subjects-http.test.mjs
```

Server kodi migratsiyadan **oldin** ham joylanishi mumkin: ro'yxat bo'lmasa Ega kabinetida "Fan qo'shish hali yoqilmagan" deb yoziladi va ustozlar fizikada tayinlanadi.

## Orqaga qaytarish

`001_down.sql` ro'yxatni, ikkala funksiyani va ikkala yangi qoidani olib tashlaydi. Allaqachon tayinlangan ustozlar o'z roli va fanida qoladi. `owner-assign` o'rnatilgan holda qoladi.

## 002: xabar uchun fan nomlari

`002_up.sql` Telegram xabarlarini yuboruvchi loginga (`ua_cabinet_delivery`) faqat fanlar ro'yxatidagi `id` va `title` ustunlarini o'qishga ruxsat beradi. Shunda yangi ustozga boradigan xabarda istalgan fan nomi yoziladi. Bu bo'lmasa xabar faqat fizika va matematikani nomlaydi, boshqa fanlarda "o'qituvchi huquqi berildi" deb yozadi. `002_down.sql` shu ruxsatni qaytarib oladi.
