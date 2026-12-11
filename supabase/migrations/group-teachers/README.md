# Guruh ustozlari (ko'p fanli guruh)

Bu migratsiya faqat **qo'shadi**: yangi `ua_cabinet.group_teachers` jadvali, uning huquqlari va Ega buyruqlari. Mavjud ustun, funksiya yoki jadval o'chirilmaydi va o'zgartirilmaydi.

## Nima o'zgaradi

Ilgari guruh bitta fan va bitta ustozga bog'langan edi: fan va ustoz `group_requests` jadvalida turardi. Endi guruh shunchaki o'quvchilar to'plami:

- guruh yaratilganda fan tanlanmaydi;
- guruhning fanlari — unga biriktirilgan ustozlarning fanlari;
- har fanga bittadan ustoz biriktiriladi;
- guruhda bitta ham ustoz bo'lmasligi mumkin;
- ustoz faqat o'z fanidan test beradi va faqat shu fan natijalarini ko'radi;
- nazoratchi — biriktirilgan ustozlardan biri; u o'quvchilarni boshqaradi.

`group_requests.teacher_id` va `subject_id` endi faqat **"guruhni kim ochgan"** degan tarix. Huquq ularga tayanmaydi.

## Uch shartli huquq

Ustoz guruhda bir fandan ishlay oladi, agar uchchasi ham rost bo'lsa:

1. `group_teachers` da `(guruh, ustoz, fan)` qatori bor;
2. `ua_private.staff_group_scope` da ustoz va guruh uchun ochiq qator bor;
3. `ua_private.teacher_subject_approvals` da ustozning shu fani tasdiqlangan.

Nazoratchi ham xuddi shu uch shartga tayanadi va qo'shimcha `group_supervisors` qatoriga ega bo'ladi. Ustoz guruhdan bo'shatilsa, nazoratchilik ham olib tashlanadi.

## Funksiyalar

| Funksiya | Nima qiladi |
|---|---|
| `owner_attach_group_teacher(actor, group, teacher)` | faol guruhga ustozning tasdiqlangan fanidan biriktiradi; guruhga kirishni ochadi |
| `owner_detach_group_teacher(actor, group, teacher)` | ustozni va uning fanini guruhdan olib tashlaydi; kirishni yopadi; nazoratchi bo'lsa, olib tashlaydi |
| `owner_set_group_supervisor_multi(actor, group, teacher)` | biriktirilgan ustozni nazoratchi qiladi |
| `owner_clear_group_supervisor(actor, group)` | nazoratchini olib tashlaydi; guruhni Ega boshqaradi |
| `owner_retire_teacherless_group(actor, group)` | yaratuvchisiz guruhni o'chiradi yoki arxivlaydi (boshlangan test bo'lsa) |

Har bir funksiya Egani tekshiradi, faqat tizimga kirgan Ega nomidan ishlaydi va oxirida vaqtinchalik huquqlarni tozalaydi. Server faqat shu funksiyalar orqali yozadi.

## O'rnatish tartibi

Avval `owner-staff` va `group-supervisor` o'rnatilgan bo'lishi shart.

## Dry-run (yozmasdan tekshirish)

Avval `001_dryrun.sql` ni yurgizing — u migratsiyani tranzaksiyada bajarib, oxirida `ROLLBACK` qiladi, bazada hech narsa qolmaydi:

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/group-teachers/001_dryrun.sql
```

Oxirgi `SELECT` dagi `must_be_null` ustuni bo'sh (NULL) bo'lishi kerak — rollback ishlaganining isboti. Orada backfill soni va (a) boshqa ochiq scope'lar, (b) fani endi tasdiqlanmagan yaratuvchilar, (c) yangi qoidada tanib bo'lmaydigan nazoratchilar ro'yxati chiqadi; ular axborot uchun.

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/group-teachers/001_up.sql
node --test tests/teacher-staging-pilot/group-teachers-native.test.mjs
```

Migratsiya ichida mavjud faol guruhlar yangi tartibga ko'chiriladi: yaratuvchi ustoz o'z fanida biriktiriladi va nazoratchi qatoriga yoziladi. Tasdiq kutayotgan guruhga qator yozilmaydi — tasdiqlanganda server o'zi ochadi.

Server kodi migratsiyadan oldin ham ishlaydi: jadval bo'lmasa eski xulq-atvor (yaratuvchi = yagona ustoz va nazoratchi) ishlatiladi.

## Orqaga qaytarish

`001_down.sql` yangi jadval, funksiyalar va policy'larni olib tashlaydi. Ko'chirish paytida yozilgan `staff_group_scope` va `group_supervisors` qatorlari **o'chirilmaydi**: eski kod yaratuvchini baribir standart nazoratchi deb biladi, natija bir xil bo'ladi.
