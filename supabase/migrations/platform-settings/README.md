# Platforma sozlamalari (Ega kabinetidan)

Bu migratsiya faqat **qo'shadi**. Ega kabinetidan o'zgartiriladigan ikkita sozlama:

| Kalit | Qiymat | Yozuv bo'lmasa |
|---|---|---|
| `channel_gate` | `true` / `false` — qaytgan o'quvchi Telegram kanalga a'zo bo'lishi shartmi | Cloudflare'dagi `UA_CHANNEL_GATE_ENABLED` |
| `default_test_minutes` | 1–1440 — faylida vaqt yozilmagan yangi test necha daqiqa | 30 daqiqa |

Kanalning o'zi (`UA_REQUIRED_CHANNEL`, `UA_REQUIRED_CHANNEL_URL`) hamon Cloudflare'da turadi. Kanal yozilmagan bo'lsa, `channel_gate=true` hech narsa qilmaydi.

Kabinet serveri (`ua_cabinet_stage`) va Telegram xabar logini (`ua_cabinet_delivery`) sozlamalarni faqat o'qiydi. Yozish faqat `owner_set_platform_setting(actor, key, value)` orqali bo'ladi, u tizimga kirgan Egani tekshiradi (`owner_subjects_require_owner`).

Bot va asosiy server kanal belgisini har kirishda o'qiydi (bot asosiy server orqali). Belgi o'qilmasa yoki 2 soniyada javob kelmasa, Cloudflare'dagi qiymat ishlaydi, ya'ni hammasi avvalgidek qoladi.

## O'rnatish va sinov

Avval `owner-subjects` o'rnatilgan bo'lishi shart.

```sh
psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/platform-settings/001_up.sql
node --test tests/teacher-staging-pilot/platform-settings-native.test.mjs
```

Server kodi migratsiyadan oldin ham joylanishi mumkin: jadval bo'lmasa hammasi avvalgidek ishlaydi va Sozlamalarda o'zgartirish tugmalari chiqmaydi.

## Orqaga qaytarish

`001_down.sql` jadval va funksiyani olib tashlaydi. Kanal sharti yana Cloudflare'dagi qiymatga, test vaqti 30 daqiqaga qaytadi.
