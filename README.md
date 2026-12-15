# haj — نسخة تجريبية (Demo)

تطبيق حجز فنادق مكة والمدينة داخل Pi Browser.

## ⚠️ هذا إصدار تجريبي

- كل بيانات الفنادق وهمية: أسماء، أسعار، تقييمات، مسافات، أرقام.
- الدفع مقفل من داخل الكود (`PAYMENT_MUTATIONS_ENABLED = false` في `server.js`)، ولا ينفتح بأي متغير بيئة.
- لا يوجد أي إرسال لأي فندق: أزرار واتساب والاتصال لا تظهر في هذا الإصدار.
- زر الإجراء اسمه "معاينة الطلب (تجريبي)" ويعرض ملخص الطلب فقط.

السبب: السيرفر ما يقدر يتأكد من شبكة المفتاح (Testnet أو Mainnet)، فما نفتح أي عملية ممكن تصير دفع حقيقي.

## الملفات

- `package.json` في الجذر
- `server.js` في الجذر: مسارات الدفع محمية ومقفلة في هذا الإصدار
- `public/index.html`: القائمة، النموذج، المعاينة

## التشغيل

```
npm install
PI_API_KEY=المفتاح npm start
```

ثم افتح: `http://localhost:3000`

بدون `PI_API_KEY` الصفحة تفتح عادي، لأن الدفع مقفل على أي حال.

## ما الذي يفتح الدفع

الدفع يحتاج تعديل كود، مو متغير بيئة:

1. `PAYMENT_MUTATIONS_ENABLED = true` في `server.js`
2. `DEMO_MODE = false` في `public/index.html`

ولا تفتحه إلا بعد:

- [ ] قائمة فنادق رسمية وأرقام متأكد منها، مع إذن بالتواصل.
- [ ] تطبيق مسجّل في Pi Developer Portal مع محفظة جاهزة ومفتاح على السيرفر.
- [ ] نطاق HTTPS مسجّل وموثّق.
- [ ] تجربة Test-Pi كاملة في Pi Browser: تسجيل دخول، موافقة، txid، إكمال.
- [ ] مراجعة نتيجة `/api/health` و`/api/approve` مع بيانات حقيقية.

## حماية الدفع (جاهزة في الكود)

كل عملية دفع تمر بهذي الفحوص قبل أي تعديل على الدفعة:

| الفحص | عند الفشل |
| --- | --- |
| العمليات مفتوحة في الكود | `403 mutations_disabled` |
| المفتاح موجود على السيرفر | `503 server_not_configured` |
| صيغة `paymentId` | `400 bad_payment_id` |
| الدفعة موجودة عند Pi | `502 payment_lookup_failed` |
| صاحب التوكن هو صاحب الدفعة (`user_uid`) | `401 no_access_token` / `401 invalid_token` / `403 not_owner` |
| Pi رجّع صاحب الدفعة | `502 ownership_unverifiable` |
| الدفعة تخص هذا التطبيق (`metadata.app`) | `400 wrong_app` |
| المبلغ 0.01 بالضبط | `400 amount_mismatch` |
| موافقة مسبقة | نجاح بدون تكرار |
| `txid` مطابق للي عند Pi | `400 txid_mismatch` |
| الدفعة موافَق عليها قبل الإكمال | `409 not_approved` |
| إكمال مسبق | نجاح بدون تكرار |

كمان: حد 30 طلب في الدقيقة لكل IP، ومهلة 15 ثانية لكل نداء لـ Pi، وجسم الطلب محدود بـ 16 كيلوبايت.

## سلوك المهلة وإعادة المحاولة

- أي دفعة تُسجَّل في `localStorage` أول ما يوافق السيرفر عليها.
- لو انتهت مهلة الدفع (5 دقائق) أو فشل الإكمال أو رجع خطأ غير معروف: الدفع يُقفل، ويظهر زر "تحقق من الدفعة السابقة"، وما ينفتح زر جديد قبل التحقق.
- التحقق يعيد تسجيل الدخول، فيمرّر Pi أي دفعة معلّقة (`onIncompletePaymentFound`)، ويتم إكمالها أو إلغاؤها، وبعدها فقط ينفتح الدفع.
- لو الدفعة ما كانت موافَق عليها، التحقق يوافق ثم يكمل، بدون دفع جديد.

## بيانات الفنادق

كل البيانات في بلوك واحد أعلى `<script>` داخل `public/index.html`، وهي وهمية بالكامل:

```js
{
  id: "demo-makkah-a",
  nameAr: "فندق تجريبي أ",
  nameEn: "Demo Hotel A - Makkah",
  city: "makkah",              // makkah أو madinah
  price: 300,                  // سعر الليلة بالدولار
  review: 8.4,                 // تقييم من 10
  reviews: 120,                // عدد التقييمات
  distance: 400,               // المسافة عن الحرم بالمتر
  address: "عنوان تجريبي، مكة",
  phone: "+966500000001",      // رقم وهمي، صيغة دولية
  email: null
}
```

- لا تحط أرقام فنادق حقيقية ولا بيانات عملاء في هذا الملف قبل فتح الإصدار الحقيقي.
- `CITIES` فيها اسم كل مدينة واسم الحرم، و`PRICE_NOTE` هو النص أسفل الصفحة.

## فحص سريع

`GET /api/health` يرجع: `demo`, `mutationsEnabled`, `keyConfigured`, `sandbox`, `fee`.

## مسارات السيرفر

| المسار | الوظيفة |
| --- | --- |
| `POST /api/auth/verify` | يتحقق من هوية المستخدم عند Pi |
| `POST /api/approve` | موافقة السيرفر على الدفعة (مقفل في هذا الإصدار) |
| `POST /api/complete` | إكمال الدفعة (مقفل) |
| `POST /api/cancel` | إلغاء دفعة معلّقة (مقفل) |

## عند الإطلاق الحقيقي: النشر على Render

1. ارفع المشروع إلى مستودع GitHub.
2. في Render: **New → Web Service** واختر المستودع.
3. **Build Command**: `npm install` — **Start Command**: `npm start` — **Runtime**: Node.
4. **Environment Variables**: `PI_API_KEY` (Secret)، و`PI_SANDBOX` فقط إذا كنت على Testnet.
5. بعد Deploy، افتح `/api/health`.

## عند الإطلاق الحقيقي: الدومين

1. Render → **Settings → Custom Domains → Add Custom Domain**.
2. أضف سجل DNS عند مزوّد الدومين.
3. انتظر شهادة HTTPS (**Certificate Issued**).
4. تأكد أن `https://دومينك/api/health` يفتح.

## عند الإطلاق الحقيقي: Pi Developer Portal

1. من Pi Browser: أيقونة Develop أو `pi://develop.pinet.com`.
2. **New App** واختر الشبكة (Staging أو Production، والاختيار نهائي).
3. **Frontend URL**: `https://دومينك`.
4. **Domain verification**: حط المفتاح في `public/validation-key.txt` وأعد النشر.
5. **App Wallet**: أكمل الإعداد، وبدونه Pi يرفض الدفع برسالة "App Wallet Misconfigured".
6. **API Key**: أنشئ مفتاحاً وحطه في Render. لا ترسله في محادثة.
7. جرّب دفعة Test-Pi كاملة في Pi Browser.

## ملاحظات

- يحتاج Node.js 18 أو أحدث.
- السيرفر يضبط CSP تسمح بتحميل التطبيق داخل Pi Browser بدون `X-Frame-Options`.
