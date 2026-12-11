# Guruh nazoratchisi

Bu migratsiya faqat **qo'shadi**. Har bir guruhning bitta "nazoratchi" ustozi bo'ladi. Odatda bu guruhni ochgan ustoz (`group_requests.teacher_id`), uning uchun alohida yozuv kerak emas. Ro'yxatga (`ua_cabinet.group_supervisors`) faqat Ega almashtirgan nazoratchi yoziladi.

Bu faqat belgi (medal). Ustozning maqomi, huquqi va guruhlarga kirishi o'zgarmaydi.

| Funksiya | Nima qiladi |
|---|---|
| `owner_set_group_supervisor(actor, group, teacher)` | faol guruhning nazoratchisini shu guruh fanidagi boshqa faol ustozga almashtiradi |

Funksiya `owner-staff` dagi tekshiruvlardan foydalanadi: tizimga kirgan Ega, nomlangan odam aynan ustoz. Kabinet serveri ro'yxatni faqat o'qiydi.

## O'rnatish va sinov

Avval `owner-staff` o'rnatilgan bo'lishi shart.

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/group-supervisor/001_up.sql
node --test tests/teacher-staging-pilot/group-supervisor-native.test.mjs
```

Server kodi migratsiyadan oldin ham joylanishi mumkin: ro'yxat bo'lmasa guruhni ochgan ustoz nazoratchi sifatida ko'rinadi va "Nazoratchini almashtirish" tugmasi chiqmaydi.

## Orqaga qaytarish

`001_down.sql` ro'yxatni va funksiyani olib tashlaydi. Har bir guruhda yana guruhni ochgan ustoz nazoratchi bo'ladi.
