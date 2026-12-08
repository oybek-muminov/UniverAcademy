# UniverAcademy — to'liq loyiha hujjati va reja

Nov 25, 2026 · @laboratory

## 1. Maqsad va vizyon

UniverAcademy o'zbek tilida milliy sertifikat va DTM imtihonlariga onlayn tayyorlanish platformasidir. U Duolingo'dan (yo'l xaritasi, o'rganishni odatga aylantirish) va TryHackMe'dan (haqiqiy muhitni takrorlash) ilhomlangan.

**Foydalanuvchi uchun uch yo'l:**

- [ ] Fan tanlab, tayyor roadmap (yo'l xaritasi) bo'yicha o'rganish.
- [ ] O'ziga kerakli mavzularni tanlab o'rganish.
- [ ] Hech narsa o'rganma

  |  |  |  |
  | --- | --- | --- |
  |  |  |  |
  |  |  |  |

  sdan demo imtihon topshirish.

**Tashrif qog'ozi ("fishka") — demo imtihon.** U rasmiy imtihon muhitini takrorlaydi: savollar qiyinligi, aniq belgilangan vaqt va bir marta beriladigan imkoniyat. Maqsad — foydalanuvchiga imtihon tajribasini berish va hayajonni kamaytirish. Birinchi pilotning maqsadi aynan shu fishkani ishga tushirish: o'qituvchi yuklaydigan, guruhga biriktiriladigan test shu demo imtihonning o'zi.

**Kanallar.** Platforma har qanday inson uchun mos. Kirish yo'li uchta: veb-brauzer, mobil ilova va Telegram bot. Baza bitta, natijalar har qaysi kanalda saqlanadi. Birinchi bosqichda O'zbekiston sharoiti uchun Telegram bot va Telegram Mini App tanlangan.

**Til.** Platforma o'zbek auditoriyasi uchun, asosiy til o'zbekcha. Boshqa tillar keyin qo'shilishi mumkin, hozir o'ylash shart emas.

**Brend.** "UniverAcademy" — yakuniy nom ("Univer" — umumiy, "Academy" — ta'lim). "Ustoz" (o'qituvchi sayti) va "Mini" (o'quvchi ilovasi) — ishchi nomlar. Brend nomi bo'yicha takliflar qabul qilinadi: nom platformaga va milliylikka mos, eslab qolish va topish oson bo'lishi kerak.

**O'sish maqsadi.** 10 milliongacha foydalanuvchi va bir vaqtda 10 mingtagacha test yuklamasi. Bu o'sish maqsadi; hozir isbotlangan sig'im emas va pilot uchun shart emas.

## 2. Rollar va huquqlar

Platformada to'rt rol bor. Hamma foydalanuvchi birinchi ro'yxatdan o'tganda o'quvchi bo'ladi; qolgan rollarni ega yoki admin tayinlaydi.

| Rol | Vakolati | Qanday olinadi |
| --- | --- | --- |
| Ega (SuperUser) | Platformada erkin harakat qiladi, barcha imkoniyatlar ochiq. Fan qo'shadi, roadmapni yuklaydi, o'qituvchi tayinlaydi | Loyiha egasi |
| Admin | Vakolati qisman cheklangan ega kabi ishlaydi. Cheklov chegarasi hali yozilmagan | Ega tayinlaydi. Hozir jamoada admin yo'q |
| O'qituvchi | Faqat o'z guruhi ustidan vakolat. Aniq bitta fan doirasida tayinlanadi | O'quvchilar ichidan admin yoki ega tanlaydi |
| O'quvchi | O'z kabinetida o'rganadi, guruh testlarini topshiradi, natijasini ko'radi | Ro'yxatdan o'tganda avtomatik |

**O'qituvchi o'z fani va guruhi doirasida quyidagilarni qila oladi:**

- guruh yaratib, unga nom beradi;
- o'quvchilarni guruhga qo'shadi yoki chiqaradi (UniverAcademy ID'ni tasdiqlab);
- fani doirasida yangi test yuklaydi, uni qoralama qilib saqlaydi yoki nashr qiladi;
- mavjud testlarni guruhga ochadi;
- natijalar qanday e'lon qilinishini tanlaydi;
- testni faqat guruh uchun yoki ommaviy deb belgilaydi.

**Hozirgi jamoa.** Faqat ega (loyiha egasi) va fan bo'yicha bitta o'qituvchi bor. Admin hali yo'q.

**Yakuniy qoida: "bitta odam — bitta rol".** Platformaning yakuniy holatida har bir odam faqat bitta rolga ega bo'lishi kerak. Hozircha jamoa buni tashkil qila olmagan, ya'ni bir odam bir nechta rol olishi mumkin. Bu ochiq masala (12-bo'lim).

## 3. Kirish yo'llari va ro'yxatdan o'tish

Baza bitta, kirish yo'li uchta: veb-brauzer, mobil ilova va Telegram bot. Natijalar har qaysi yo'lda bir xil saqlanadi. Pilotda o'quvchi Telegram bot va Mini App orqali, o'qituvchi va ega brauzer orqali ishlaydi.

&#91;embedded content: Telegram /start qarori · 2 savol, 3 natija\]

Telegram ID topilsa kabinet darhol ulanadi; topilmasa Clerk ochilib, mavjud hisobga biriktirish yoki yangi kabinet yaratish hal qilinadi.

**Telegram /start oqimi:**

1. Foydalanuvchi botga kirib /start bosadi. Bot uning Telegram ID raqamini serverga yuboradi, server bazadan qidiradi.
2. **Telegram ID topilsa**, foydalanuvchi avval ro'yxatdan o'tgan va kabineti bor. Server kabinetni ulab qo'yadi, Clerk ko'rsatilmaydi.
3. **Topilmasa**, bu foydalanuvchi albatta yangi degani emas. U veb yoki mobil ilova orqali kabinet ochib, endi Telegramni sinab ko'rayotgan bo'lishi mumkin. Shuning uchun unga Clerk ochiladi va kirish yoki ro'yxatdan o'tish so'raladi.
4. **Clerk hisobi mavjud bo'lsa**, u boshqa yo'l orqali kabinet yaratgan, Telegramda esa yangi. Server uning Telegram ID raqamini mavjud hisobiga biriktiradi, keyingi safar to'g'ri kabinetga yo'naltiriladi.
5. **Clerkda ham yangi bo'lsa**, u platforma uchun haqiqatan yangi. Kerakli ma'lumotlarni to'ldiradi, unga kabinet yaratiladi, UniverAcademy ID beriladi va Telegram ID biriktiriladi. Keyin kabinetga yo'naltiriladi.

**Clerkning o'rni.** Clerk faqat kabinet yaratilib, avtomatik kirish yo'lga qo'yilguncha ishlaydi. Shundan keyin o'quvchi Clerkni ko'rmaydi: har safar Google tugmasini bosishi yoki emailga kelgan kodni kiritishi shart emas, kabinetga yo'l Telegram ID tekshiruvi orqali ochiladi.

**Ro'yxatdan o'tish usullari:** Google orqali, yoki emailga yuborilgan kodni tasdiqlab ism-familiya kiritish. Talab: jarayon boshqa platformalardagidek yoki ulardan soddaroq bo'lsin; foydalanuvchi uzoq ushlanib qolmasin va salbiy taassurot paydo bo'lmasin.

**O'qituvchi va ega** uchun Mini App emas, brauzer afzal: Telegram Mini App ichida Google bilan kirishda muammo bo'lishi mumkin deb hisoblangan. Hozir bu hali Mini App ichida ochilmoqda va to'g'rilanishi kerak (11-bo'lim).

## 4. UniverAcademy ID

UniverAcademy ID — o'quvchining o'n xonali, matn sifatida saqlanadigan raqami; boshidagi nollar raqamning bir qismi.

- Foydalanuvchi ro'yxatdan o'tib, kabineti yaratilganda avtomatik beriladi.
- Foydalanuvchining kabinetida va global profilida ochiq ko'rinadi.
- Asosiy vazifasi: o'qituvchi o'quvchini guruhga qo'shganda yoki guruhdan chiqarganda aynan shu ID'ni tasdiqlaydi. Kodda bu qidiruv server tasdig'i, so'rovlar limiti va muddati bilan himoyalangan.
- 10 xonali format hozirgi kodni yozgan agentlar tavsiyasi; unda biror ma'no (viloyat kodi va hokazo) yo'q. Loyiha egasi bunga aniq qaror bermagan va yaxshiroq g'oyaga ochiq.
- Hisob o'chirilgach ID yangi hisobga berilishi mumkin degan fikr bor; bu hali qaror emas (7- va 12-bo'limlar).

**Tavsiyalar (qaror egasi — loyiha egasi):**

1. **Oxirgi raqam — nazorat raqami** (masalan Luhn). O'qituvchi ID'ni qo'lda terganda bitta raqam xato bo'lsa, tizim uni darhol rad etadi va boshqa o'quvchi tasodifan tanlanmaydi.
2. **Qolgan 9 raqam tasodifiy bo'lsin**, ketma-ket emas. Ketma-ket ID'dan foydalanuvchilar soni va boshqalarning ID'sini taxmin qilish oson. 10⁹ ta variant 10 million foydalanuvchi uchun yetarli; to'qnashuv chiqsa, yangisi tanlanadi.
3. **Ichki aloqalar uchun alohida ichki identifikator** ishlatilsin; UniverAcademy ID faqat odamlar ko'radigan va aytadigan raqam bo'lib qolsin.
4. **Qayta ishlatmaslik xavfsizroq.** ID o'zi shaxsiy iz emas; uni qayta bermaslik eski guruh a'zoligi yoki eski xabarlar bilan adashishni oldini oladi. Siz "iz qolmasin" degan talab ID'ni qayta ishlatishni majburlamaydi.

## 5. Guruh va test hayot sikli

Birinchi pilotda har fan uchun bitta guruh tashkil qilinadi (fizika va matematika), guruhda taxminan 30 o'quvchi. Guruhga qo'shilmagan o'quvchi uchun pilotda hech narsa mavjud emas, faqat o'qituvchi ommaviy deb belgilagan testlar bundan mustasno.

**Oqim (o'qituvchi kabinetida):**

1. O'qituvchi guruh yaratadi va unga nom beradi. Yangi guruh darhol faol bo'ladi.
2. O'quvchilarni qo'shadi: guruhga kirmaganlar ro'yxatidan tanlab, UniverAcademy ID kiritib yoki Telegram orqali taklif yuborib.
3. Yangi test yuklaydi: savol matni, formula (LaTeX), xususiy rasm, to'rtta variant, to'g'ri javob kaliti va ixtiyoriy yechim. Test davomiyligini kiritadi (standart 90 daqiqa). Har savolga alohida ball beradi yoki maksimal ballni teng taqsimlaydi.
4. Testni qoralama sifatida saqlaydi, tayyor bo'lgach nashr qiladi.
5. Nashr qilingan testni faol guruhga tayinlaydi: shu zahoti boshlash yoki boshlanish sana va soatini belgilash mumkin.
6. Natijalar qanday e'lon qilinishini tanlaydi (6-bo'lim).

**Test ko'rinishi:** faqat guruh uchun yoki ommaviy. Ommaviy testlar guruhlarda ham ishlatilishi mumkin. Ro'yxatdan o'tmagan foydalanuvchi platformadan umuman foydalana olmaydi.

**Vaqt qoidalari** (ikki alohida tushuncha):

| Tushuncha | Ma'nosi | Standart |
| --- | --- | --- |
| Faol oyna | Testni boshlash mumkin bo'lgan davr | Boshlanish: tayinlagan zahoti yoki o'qituvchi belgilagan vaqt. Tugash: kun oxiri yoki o'qituvchi belgilagan vaqt |
| Ishlash muddati | Test uchun o'quvchiga berilgan vaqt | 90 daqiqa; o'qituvchi test yuklashda o'zgartiradi |

**Urinish:** bir marta, rasmiy imtihon muhitini takrorlash uchun.

**Narx:** pilotda barcha testlar tekin va cheksiz.

**Aniqlanishi kerak bo'lgan kamchiliklar** (mening kuzatuvlarim, fikringizni kutaman):

- Faol oyna tugashiga 20 daqiqa qolganda boshlagan o'quvchining 90 daqiqasi to'liq beriladimi yoki oyna bilan qirqiladimi? Qoida yozilmagan.
- Internet yoki Telegram uzilsa, o'quvchi testga qaytadimi, vaqt ketaveradimi, javoblar saqlanadimi? Bir martalik urinishda bu eng muhim qoida.
- Test kalitida xato topilsa, natijalarni qayta hisoblash imkoni kerak.
- Savollarni bittalab kiritish 6 fan va katta bank uchun sekin. Kodda matn/fayl importi bor ko'rinadi (runtime/teacher-pilot-import.mjs); haqiqatda ishlashini tekshirish kerak.

## 6. Baholash va natijalar

**Oddiy natija** to'g'ri javoblar soniga qarab hisoblanadi va o'quvchi testni topshirishi bilan ko'rinadi. Natija ball va foiz shaklida beriladi.

- O'qituvchi test yuklashda har savolga alohida ball beradi yoki maksimal ballni teng taqsimlaydi.
- Ball o'nli kasr, verguldan keyin bitta raqam (o'quvchi ko'rinishi, o'qituvchi jadvali va Excel'da).
- Foiz o'quvchi ko'rinishida ikki kasr bilan beriladi (kod hujjatiga ko'ra; tasdiqlash kerak).

**Statistik bonus.** Savolni guruhning 50% i to'g'ri ishlagan bo'lsa, savol o'rtacha qiyinlikda hisoblanadi va unga to'g'ri javob berganlarga shu savol balining 50% i qo'shimcha beriladi. Bu model jamoaning o'z g'oyasi.

- Bonus uchun hamma o'quvchi testni ishlagan bo'lishi kerak, shuning uchun u faqat test to'liq yakunlangandan keyin (vaqt tugagach yoki kun oxirida) hisoblanadi.
- Bonusni o'quvchilar ko'radimi yoki yo'qmi, buni o'qituvchi belgilaydi.
- Umumiy formula yozilmagan; misoldan "bonus = savolni to'g'ri ishlaganlar ulushi × savol bali" deb taxmin qildim, tasdiqlang.

**Rasch modeli.** Milliy sertifikat baholash tizimi rasmiy manbalarda Rasch modeli asosida ishlashi aniqlangan. 30 o'quvchili birinchi pilot uchun bu model yaroqsiz deb topilib, keyingi bosqichga qoldirilgan.

**Tavsiyalar:**

1. Joriy bonus modeli oson savollarga ko'proq bonus beradi (90% ishlagan savolga 90%). Odatda aksincha bo'ladi: kam odam ishlagan qiyin savol ko'proq qiymatga ega. Variant: bonusni (1 − ulush) ga bog'lash yoki qiyinlik toifalariga bo'lish.
2. 30 o'quvchida bitta odam ulushni 3,3 foizga o'zgartiradi, ya'ni bonus shovqinli. Pilotda bonus ko'rinishi standart o'chiq turgani ma'qul.
3. Rasch kelajakda kerak bo'lsa, har urinish va har javob xom shaklda to'liq saqlanishi lozim. Bu hisob o'chirish talabi bilan to'qnashadi; qaror keyinga qoldirilgan (7-bo'lim).

## 7. Hisobni o'chirish

**Talab (loyiha egasidan).** Hisob o'chirilganda unga bog'liq hamma narsa o'chadi va platformada hech qanday iz qolmaydi. Foydalanuvchi qaytib kelsa, yangi foydalanuvchi sifatida tanilishi kerak.

- Tiklash imkoni yo'q. O'chirishdan oldin tasdiq so'raladi, shundan keyin hisob butunlay tozalanadi.
- O'quvchi natijalari ham o'chadi. Rasch uchun bunga ta'siri bo'lsa, keyin qayta ko'rib chiqiladi.
- Tozalangan hisobning ID'si yangi bo'ladi va qayta ishlatilishi mumkin deb o'ylanadi (qaror emas).

**Kodda nima qurilgan** (repo va hujjatlarni o'qib ko'rilgan, kod ishlatib tekshirilmagan):

- alohida o'chirish API'si, `univeracademy-deletion-recovery` Cloudflare Worker, Mini App'da hisob paneli va o'chirish tasdig'i;
- bazada `account_deletion_control`, `account_deletion_jobs`, `deleted_clerk_subjects`, `deleted_proof_digests`, `cabinet_id_release_recovery` jadvallari;
- bayroqlar (`UA_DELETION_REQUEST_ENABLED` va boshqalar) dastlab o'chiq qo'yilishi nazarda tutilgan; jonli qiymati tekshirilmagan.

**Tekshirish kerak:**

1. "Recovery" nima degani: hisobni qaytarish emas, to'xtab qolgan o'chirish ishini yakunlash (qayta urinish) bo'lishi mumkin. Agar shunday bo'lsa, talabga zid emas. Aks holda zid.
2. `deleted_proof_digests` va `deleted_clerk_subjects` o'chirilgan odamdan nima saqlaydi. Agar faqat qaytarib bo'lmaydigan xesh bo'lsa, "izsiz" talabi bilan qanday kelishilishini hal qilish kerak.
3. O'chirilganda aniq qaysi jadvallar tozalanadi (35 + 9 jadval bo'yicha to'liq ro'yxat), Clerk foydalanuvchisi o'chiriladimi, Telegram ID biriktirishi olib tashlanadimi.
4. O'qituvchi oldin yuklab olgan Excel natijalarida o'chirilgan o'quvchi qoladi; buni platforma boshqara olmaydi.
5. Yuqoridagilar jonli bazada emas, repo va test muhitida tekshirilishi kerak.

## 8. Kelajak: fanlar va roadmap

Bu bo'lim pilotdan keyingi bosqichga tegishli: pilotda roadmap yo'q.

**Fanlar (6 ta):** matematika, fizika, tarix, kimyo, biologiya, ona tili va adabiyot. Fanni ega qo'shadi, fan doirasidagi barcha ma'lumot shundan keyin kiritiladi. Fanlar bazada qanday holatdaligi tekshirilmagan.

**Roadmap.** Har fan uchun bitta roadmap bo'ladi. Uni jamoa tuzadi, ega yoki admin yuklaydi. Har darsning oqimi:

1. **Kirish** — video dars.
2. **Takrorlash** — muhim joylar bo'yicha qisqa ma'lumot va mavzu bo'yicha kichik test. Javob belgilanishi bilan to'g'ri yoki noto'g'riligi ko'rinadi, xato bo'lsa tushuntirish beriladi. Bu natija saqlanmaydi, faqat takrorlash uchun.
3. **Tekshiruv** — mavzu bo'yicha test. Noto'g'ri javoblar yakunda bir marta qayta beriladi, so'ng xatolar tahlili ko'rsatiladi.
4. **Keyingi dars ochilishi.** Natija 70% dan yuqori bo'lsa ochiladi. Aynan 70% qabul qilinmaydi, undan yuqori bo'lishi kerak.
5. **Bo'lim testlari.** Har kichik bo'lim oxirida bo'lim testi, har katta bo'lim tugaganda shu katta bo'lim doirasida test.
6. **Fan yakuni.** Fan bo'yicha yakuniy test va bir martalik demo imkoniyati.

**O'ziga kerakli mavzularni tanlab o'rganish.** Foydalanuvchiga bo'limlar ro'yxati beriladi; u bo'limni yoki ichidagi bitta mavzuni tanlaydi. Natija saqlanmaydi va bepul demo imkoniyati berilmaydi.

**Kontent (video, matn, rasm) qayerda saqlanishi hali hal qilinmagan.** Muhokama kerak. Mening dastlabki g'oyam: savollar va matnlar Postgres'da, xususiy rasmlar mavjud xususiy saqlashda (kodda bor), videolar Cloudflare ekotizimida alohida saqlashda. Videoni qayerda va qanday yetkazish (xarajat, Telegram ichida oqim sifati) alohida qaror.

## 9. Monetizatsiya

Platformaning eng qimmatli qismi — testlar, shuning uchun u pullik bo'ladi. Pilotda esa barcha testlar tekin va cheksiz.

| Mahsulot | Pilot | To'liq ishga tushgach |
| --- | --- | --- |
| Guruhga obuna | Tekin | Taxminan 100–150 ming so'm / oy. Guruh ichidagi har qanday ma'lumot qo'shimcha to'lovsiz |
| Bir martalik demo test | Tekin | Taxminan 5–10 ming so'm |
| Yangi foydalanuvchining birinchi demosi | — | Bir marta bepul |
| Roadmap bo'yicha fanni tugatgan foydalanuvchi | — | Fan doirasida bitta bepul imkoniyat |
| Mavzu tanlab o'rganish | — | Natija saqlanmaydi, demo berilmaydi |

Narxlar taxminiy tasavvur, qat'iy qaror emas. Pullik demo, ehtimol, bepul imkoniyatlardan tashqari qo'shimcha urinish uchun (tasdiqlang).

**Taqsimot.** To'lov ega orqali o'tib, qolganlarga (o'qituvchilarga) taqsimlanadi deb tasavvur qilinadi. Ulush modeli aniq emas; u o'qituvchilar soniga va kimligiga bog'liq.

**To'lov tizimi** haqida hali o'ylanmagan. Hal qilinadigan masalalar: qaysi to'lov xizmati (O'zbekistonda keng tarqalganlari Payme, Click, Uzum nomzod sifatida), to'lovni qaysi yuridik shaxs qabul qiladi, kvitansiya va soliq tomoni, o'qituvchilarga to'lov usuli, Telegram ichida to'lov qulayligi.

**Ochiq savol:** roadmap bo'yicha o'rganishning o'zi (darslar, videolar) bepulmi yoki obunami? Aytilmagan.

## 10. Texnik arxitektura va infratuzilma

Tizim modulli monolit: bitta API, bitta PostgreSQL bazasi, xususiy media saqlash. Biznes qoidalari faqat serverda; frontendlar va hosting adapterlari ularni takrorlamaydi. Kod va arxitekturani loyiha egasi dasturchi bo'lmagan holda AI agentlar yordamida qurgan (hozirgi holat ChatGPT agenti ishi). Repo: `github.com/oybek-muminov/UniverAcademy` (ochiq, 52 commit, 17 branch).

&#91;embedded content: arxitektura · 6 qism\]

Bot, Mini App va Ustoz kabineti bitta API'ga murojaat qiladi; API bazani va Clerk'ni boshqaradi. O'chirishni yakunlovchi Worker bu chizmada ko'rsatilmagan.

**Qismlar:**

| Qism | Texnologiya va joyi | Holati |
| --- | --- | --- |
| Mini App (o'quvchi) | React + Vite, Clerk. Cloudflare Worker `univeracademy-mini`, mini.univeracademy.uz | Ishlaydi, sekin |
| Ustoz kabineti (o'qituvchi/ega) | Cloudflare Pages `ustoz-pages`, ustoz.univeracademy.uz; API'ga service binding (`TeacherCabinetGateway`) orqali | Hali Mini App ichida ochilmoqda |
| API | Cloudflare Worker `univeracademy-api`; kodi `supabase/functions/univeracademy-api/` | Ishlaydi, jonli bayroqlar tekshirilmagan |
| Telegram bot | Cloudflare Worker `univeracademy-bot`, Durable Object (kirish xabari muddati 24 soat), API'ga service binding | Ishlaydi |
| O'chirishni yakunlash | Cloudflare Worker `univeracademy-deletion-recovery` | Maqsadi tekshirilishi kerak (7-bo'lim) |
| Landing | React + shadcn, `apps/landing/` | Kodi bor, tayyor emas |
| Baza | Supabase `univeracademy-mvp` (eu-west-1, Postgres 17); sxemalar: `ua_private` (35 jadval), `ua_cabinet` (9 jadval); API Cloudflare Hyperdrive orqali ulanadi | Faol |
| Autentifikatsiya | Clerk: development va production instance; production: clerk.univeracademy.uz | Ishlaydi |

**Sessiyalar.** O'quvchining sessiyasi maxsus (opaque) va xodimlarning Clerk JWT'sidan ajratilgan. Xodim huquqi mijozdagi rolga emas, serverdagi tekshiruvga tayanadi.

**Kontraktlar.** API OpenAPI fayllari (`contracts/`) bilan tavsiflanadi; backend va iste'molchilar bir xil kontrakt versiyasi/xeshini tekshiradi.

**Tekshiruvlar.** GitHub Actions: `production-guards.yml` (typecheck, kontrakt va xavfsizlik testlari, lokal PostgreSQL'da "native" testlar, Mini App build) va `teacher-web.yml`. Testlar kod hajmidan katta (taxminan 13 700 qator). Lokal test yoki build muvaffaqiyati production tayyorligi emas.

**Konfiguratsiya.** Worker'lar `keep_vars: true` bilan ishlaydi, eski qiymatlar saqlanib qoladi; koddagi standart o'chiq holat jonli bayroq ham o'chiq degani emas. `wrangler.api.jsonc` repoda faqat "faol emas" taklif sifatida; binding, Hyperdrive va marshrutlar Cloudflare panelida.

**Loyihaga aloqasiz.** Supabase'dagi `academic-works` (ap-southeast-1) boshqa loyiha; unga yozilmaydi va o'qilmaydi. Vercel dastlab server edi, bepul tarifdagi production cheklovi sabab Cloudflare'ga o'tilgan (repoda `vercel.json` qolgan).

**Tavsiyalar:**

1. Baza regioni (Irlandiya) boshida standart sifatida tanlangan. Almashtirishdan oldin kechikish manbasini o'lchang: Mini App sekinligi ko'pincha Telegram oynasi, Clerk yuklanishi va JS hajmidan bo'lishi mumkin, bazadan emas.
2. Alohida test (staging) muhiti kerak: `lab_univeracademy` yo'q, bitta jonli baza bor. Supabase branch yoki alohida staging loyiha pilotdan oldingi xavfni kamaytiradi.
3. Hozirgi hajm (30 o'quvchi) uchun yuk muammo emas; 10 ming bir vaqtdagi yuk uchun kerak bo'ladigan narsalar (ulanishlar havzasi, baza tarifi, test paytidagi javob yozish) alohida yuk sinovi bilan aniqlanadi.

## 11. Joriy holat va ma'lum muammolar

**Umumiy holat.** Telegram orqali o'quvchi va o'qituvchi kabinetiga kirish mumkin, lekin kamchilik va kechikish ko'p; platforma real ishga tayyor emas. Test topshirish jonli sinab ko'rilmagan. Clerk bilan muammo deyarli yo'q.

**Ma'lum muammolar:**

1. Mini App ochilishi sekin.
2. Kabinetga kirish biroz murakkab va chalg'ituvchi.
3. Bitta qurilmada har xil hisoblar bilan kirilganda platforma bitta hisobni eslab qolmaydi.
4. Mobil telefonda Mini App va Clerk deyarli muammosiz, lekin kompyuterda (desktop) kabinet ochilmaydi. Gipoteza: Google bilan kirish ichki oynalarda (Telegram ichidagi oyna) ishlamaydi. Tasdiqlanmagan.
5. O'qituvchi kabineti brauzerda ochilishi kerak edi, hali ham Mini App ichida ochilmoqda.
6. Hujjatlar eskirgan: `docs/teacher-cabinet-review/README.md` va `MANUAL-UPLOAD-AND-ROLLOUT.md` 17–19-noyabr holatiga yozilgan. `AGENTS.md` mavjud bo'lmagan `lab_univeracademy` reposiga havola qiladi.

**Joylashtirish bo'yicha tekshirish kerak:** reponing oxirgi commit'lari (20–21-noyabr, jumladan "xodim kabinetlarini brauzerda ochish") Cloudflare'ga joylashtirilganmi. Worker'lar oxirgi marta 20-noyabr 22:00 UTC atrofida yangilangan (Toshkent bo'yicha 21-noyabr, 03:00). Mini App va o'qituvchi brauzer muammolari shu commit'lar joylanmaganligidan bo'lishi mumkin.

**Repo.** Mahalliy nusxa GitHub'ning oxirgi `main` holatiga (`e52c54b`) keltirilgan. Eski mahalliy o'zgarishlarning zaxirasi `.git/local-backup-20261124/` papkasida.

## 12. Ochiq qarorlar va nomuvofiqliklar

Quyidagilar hujjat yozish davomida aniqlangan va javobi yo'q yoki bir-biriga zid masalalar. Birinchi uchtasi pilotga eng yaqin.

| # | Masala | Hozirgi holat | Tavsiya |
| --- | --- | --- | --- |
| 1 | Faol oyna va ishlash muddati to'qnashuvi | Qoida yozilmagan | Test boshlagan o'quvchiga to'liq muddat berish yoki oyna bilan qirqishni tanlash |
| 2 | Test uzilganda davom ettirish | Qoida yozilmagan | Javoblar har savolda saqlansin; qaytganda vaqt serverda hisoblansin |
| 3 | Telefon raqam olinadimi | Aytilmagan | Pilotda olmaslik (Google/email yetadi); keyin hal qilish |
| 4 | Hisobni o'chirish: "izsiz" talabi va kod | Kodda xesh va qayta urinish jadvallari bor; maqsadi tekshirilmagan | Kod auditi (7-bo'lim) |
| 5 | ID formati va qayta ishlatish | 10 xona, ma'nosiz; qayta ishlatish taxmin | Nazorat raqami, tasodifiy qism, qayta ishlatmaslik (4-bo'lim) |
| 6 | Statistik bonus formulasi | Oson savolga ko'proq bonus | Qiyin savolga bog'lash; pilotda ko'rinishi o'chiq |
| 7 | "Bitta odam — bitta rol" | Hozircha bir odam bir nechta rol olishi mumkin | Rol tayinlashda tekshiruv qo'shish |
| 8 | Kontent (video) saqlash | Hal qilinmagan | Roadmapdan oldin qaror qilish |
| 9 | To'lov tizimi, yuridik shaxs, o'qituvchilar ulushi | O'ylanmagan | Pullik bosqichdan oldin qaror qilish |
| 10 | Roadmap bepulmi yoki obunami | Aytilmagan | Roadmapdan oldin qaror qilish |
| 11 | Test muhiti | `lab_univeracademy` mavjud emas | Staging baza yoki Supabase branch |
| 12 | Baza regioni | Standart (Irlandiya) | Avval kechikishni o'lchash |
| 13 | Eskirgan hujjatlar | Noyabr o'rtasidagi holat | Pilotdan keyin yangilash; `AGENTS.md` havolasini tuzatish |
| 14 | Landing sahifa | Kodi bor, tayyor emas | Pilotdan keyin |
| 15 | Brend nomi | Yakuniy deb belgilangan; takliflar qabul qilinadi | Mavjud nom qoladi |

## 13. Pilot rejasi

**Maqsad.** Taxminan 30 real o'quvchi o'zlari uchun kabinet yaratadi, guruhga biriktiriladi, mavjud testlarni uzilish va xatolarsiz topshirib natijani ko'radi. O'qituvchi test yuklab, guruhga ochadi. Loyiha egasi mumkin bo'lsa o'qituvchi test yuklashni bir necha soat ichida boshlashini istaydi: qancha tez ishga tushsa, shuncha yaxshi.

**Pilot muvaffaqiyatli, agar:**

- o'qituvchi brauzerda kirib, guruh yaratib, test yuklab, nashr qilib, guruhga tayinlay olsa;
- 30 o'quvchi kirib, kabinet yaratsa (har biri UniverAcademy ID oladi) va guruhga biriktirilsa;
- barcha o'quvchilar testni bir marta topshirib, natijasini ko'rsa;
- uzilish yoki xato o'quvchining javoblarini yo'qotmasa;
- natijalar o'qituvchi jadvalida ko'rinsa.

**Bosqichlar (tavsiya):**

1. **Jonli holatni faqat o'qib tekshirish.** Cloudflare Worker'larning joriy versiyasi va bayroqlari, Clerk production sozlamalari, baza holati, 21-noyabr commit'lari joylanganmi. Hech narsa o'zgartirilmaydi.
2. **O'qituvchi kabineti brauzerda.** Kirish, guruh yaratish, test yuklash, nashr qilish. Bu pilotning bo'g'ini: shundan keyin test yuklashni boshlash mumkin.
3. **Kichik sinov:** 2–3 o'quvchi bilan to'liq oqim (Telegram /start → Clerk → kabinet → guruh → test → natija), uzilishni ataylab sinash.
4. **Pilot:** 30 o'quvchi, fizika va matematika guruhlari.
5. **Tahlil:** muammolar ro'yxati, vaqtlar, foydalanuvchi fikri.

**Pilotdan keyin:** 30 o'quvchi cheklovini kengaytirish, roadmap bo'yicha o'rganishni tashkil qilish, so'ng to'lov, ko'proq fan va guruh, veb va mobil ilova, 10 million foydalanuvchi va 10 ming bir vaqtdagi yuk maqsadiga tayyorlash.

**Ish tartibi qoidalari** (repodagi `AGENTS.md`dan):

- UniverAcademy repoga har bir yuklash (push) oldidan foydalanuvchining aynan shu yuklash uchun alohida tasdig'i olinadi. Oldingi umumiy rozilik yoki agent tavsiyasi tasdiq emas.
- Joriy topshiriq doirasidan tashqari migratsiya, provider sozlamasi va deploy bajarilmaydi.
- Boshqa mas'ul yo'lidagi o'zgarish avval muvofiqlashtiriladi; lokal tekshiruv natijasi production tayyorligi deb ko'rsatilmaydi.
