# Ega: o'quvchi kirishi va ustozlar bilan amallar

Bu migratsiya faqat **qo'shadi**. Mavjud jadval, funksiya va qoidalarning birortasi o'zgarmaydi. Kabinet serveri (`ua_cabinet_stage`) hamon rollar, xodim ruxsatlari va guruh ruxsatlariga **to'g'ridan-to'g'ri yoza olmaydi**. U faqat quyidagi to'rt funksiyani chaqiradi. Har bir funksiya avval tizimga kirgan Egani tekshiradi (`owner_subjects_require_owner`), keyin faqat o'zi nomlagan odam uchun (guruhdan bo'shatishda — bitta guruh uchun ham) ishlaydi.

| Funksiya | Nima qiladi |
|---|---|
| `owner_set_student_enabled(actor, student, enabled)` | o'quvchining kirishini to'xtatadi yoki ochadi (faqat `enabled` belgisi) |
| `owner_release_teacher(actor, teacher, group)` | ustozning bitta guruhga kirishini yopadi; yozuv tarix sifatida qoladi |
| `owner_remove_teacher(actor, teacher)` | `owner_assign_teacher()` ning teskarisi: rol `student`ga qaytadi, xodim/fan ruxsatlari o'chadi, guruhlarga kirish yopiladi |
| `owner_change_teacher_subject(actor, teacher, subject)` | guruhi yo'q ustozni ro'yxatdagi boshqa fanga o'tkazadi |

Admin va Ega hech qachon bu yo'llar bilan o'zgartirilmaydi. "Test ishlayotgan o'quvchi to'xtatilmaydi" va "ochiq test bor guruhda bo'shatish/ustozlikdan olish yo'q" qoidalarini server tekshiradi.

## O'rnatish va sinov

Avval `teacher-staging`, `teacher-notifications`, `single-role`, `owner-assign` va `owner-subjects` o'rnatilgan bo'lishi shart.

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/owner-staff/001_up.sql
node --test tests/teacher-staging-pilot/owner-staff-native.test.mjs tests/teacher-staging-pilot/owner-staff-http.test.mjs
```

Server kodi migratsiyadan oldin ham joylanishi mumkin: funksiyalar bo'lmasa Ega kabinetida bu tugmalar ko'rinmaydi.

## Orqaga qaytarish

`001_down.sql` faqat to'rt funksiya va ularning qoidalarini olib tashlaydi. Bajarilgan o'zgarishlar (to'xtatilgan o'quvchi, o'quvchiga qaytgan ustoz) o'z holicha qoladi.
