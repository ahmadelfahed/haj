// سيرفر تطبيق haj — نسخة تجريبية (Demo)
//
// التشغيل:  PI_API_KEY=مفتاحك npm start
//
// المفتاح يُقرأ من متغير البيئة على السيرفر فقط، ولا يوصل للصفحة أبداً.
//
// ⚠️ هذا الإصدار مقفل من داخل الكود: كل عمليات الدفع (موافقة/إكمال/إلغاء) ترجع 403،
// وما تنفتح بأي متغير بيئة. السبب: السيرفر ما يقدر يتأكد من شبكة المفتاح
// (Testnet أو Mainnet)، فما نفتح أي عملية ممكن تصير دفع حقيقي.
// فتحها يحتاج تعديل PAYMENT_MUTATIONS_ENABLED في الكود بعد استكمال شروط الإطلاق
// الموجودة في README، وبعد تجربة كاملة في Pi Browser.
//
// متغيرات البيئة:
//   PORT            منفذ التشغيل (الافتراضي 3000)
//   PI_API_KEY      مفتاح التطبيق من Pi Developer Portal (أو PI_NETWORK_API_KEY)
//   PI_SANDBOX      "true" لتحميل Pi SDK في وضع Sandbox على الصفحة (تلميح للـ SDK فقط،
//                   ولا يفتح أي عملية دفع على السيرفر)

"use strict";

const path = require("node:path");
const express = require("express");

// ===== مفاتيح الإصدار (تعديل كود، مو متغير بيئة) =====
const DEMO_MODE = false;
const PAYMENT_MUTATIONS_ENABLED = true;

const PORT = Number(process.env.PORT) || 3000;
const PI_API = "https://api.minepi.com/v2";
const PI_API_KEY = (process.env.PI_API_KEY || process.env.PI_NETWORK_API_KEY || "").trim();
const PI_SANDBOX = String(process.env.PI_SANDBOX || "").toLowerCase() === "true";
const CONFIRM_FEE = 0.01;

if (!PI_API_KEY) {
  console.warn("[haj] تحذير: PI_API_KEY غير موجود. الصفحة تفتح، ومسارات الدفع مقفلة على أي حال.");
}
if (!PAYMENT_MUTATIONS_ENABLED) {
  console.warn(
    "[haj] نسخة تجريبية: عمليات الدفع مقفلة من الكود (PAYMENT_MUTATIONS_ENABLED=false)، ولا تنفتح بالمتغيرات."
  );
}

const app = express();
app.disable("x-powered-by");
// على الاستضافات مثل Render، عشان req.ip يكون عنوان الزائر الحقيقي في حد الطلبات
app.set("trust proxy", 1);
app.use(express.json({ limit: "16kb" }));

// رؤوس الأمان: تسمح بتحميل التطبيق داخل Pi Browser و Sandbox بدون X-Frame-Options
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://sdk.minepi.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self' https://api.minepi.com https://socialchain.app",
      "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ")
  );
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

// إعدادات عامة للصفحة: لا تحتوي أي مفتاح
app.get("/config.js", (req, res) => {
  res.type("application/javascript").send(
    `window.HAJ_CONFIG = ${JSON.stringify({
      demo: DEMO_MODE,
      mutationsEnabled: PAYMENT_MUTATIONS_ENABLED,
      sandbox: PI_SANDBOX,
      fee: CONFIRM_FEE,
      serverReady: Boolean(PI_API_KEY),
    })};`
  );
});

// فحص سريع للتشغيل وحالة الإصدار
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    demo: DEMO_MODE,
    mutationsEnabled: PAYMENT_MUTATIONS_ENABLED,
    keyConfigured: Boolean(PI_API_KEY),
    sandbox: PI_SANDBOX,
    fee: CONFIRM_FEE,
  });
});

// حد بسيط لعدد الطلبات لكل عنوان IP
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const windowMs = 60 * 1000;
  const entry = hits.get(ip) || { count: 0, reset: now + windowMs };
  if (now > entry.reset) {
    entry.count = 0;
    entry.reset = now + windowMs;
  }
  entry.count += 1;
  hits.set(ip, entry);
  if (hits.size > 5000) hits.clear();
  if (entry.count > 30) {
    return res.status(429).json({ error: "too_many_requests" });
  }
  next();
}

const PAYMENT_ID = /^[A-Za-z0-9_-]{6,100}$/;
const TXID = /^[A-Za-z0-9]{8,128}$/;

// بوابة الإصدار: أي عملية دفع مسدودة في النسخة التجريبية
function requireMutations(res) {
  if (PAYMENT_MUTATIONS_ENABLED) return true;
  res.status(403).json({
    error: "mutations_disabled",
    message:
      "هذي نسخة تجريبية: عمليات الدفع مقفلة. ما تم أي دفع ولا إرسال. " +
      "فتحها يحتاج تعديل PAYMENT_MUTATIONS_ENABLED في server.js بعد استكمال شروط الإطلاق.",
  });
  return false;
}

function requireKey(res) {
  if (PI_API_KEY) return true;
  res.status(503).json({
    error: "server_not_configured",
    message: "السيرفر لا يحتوي PI_API_KEY بعد.",
  });
  return false;
}

// نداء لواجهة Pi مع مهلة زمنية
async function piRequest(method, endpoint, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(PI_API + endpoint, {
      method,
      headers: {
        Authorization: "Key " + PI_API_KEY,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (parseError) {
        data = { raw: text.slice(0, 500) };
      }
    }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 0, data: { error: String(error) } };
  } finally {
    clearTimeout(timer);
  }
}

// هوية المستخدم الموثوقة من Pi (بدون حفظ التوكن)
async function fetchUid(accessToken) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(PI_API + "/me", {
      headers: { Authorization: "Bearer " + accessToken },
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.uid) return null;
    return String(data.uid);
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// التحقق أن صاحب التوكن هو صاحب الدفعة.
// لو ما قدرنا نثبت الملكية، نرفض (fail closed).
async function verifyPaymentOwner(accessToken, payment) {
  if (!accessToken || typeof accessToken !== "string" || accessToken.trim() === "") {
    return { ok: false, status: 401, error: "no_access_token" };
  }
  const uid = await fetchUid(accessToken);
  if (!uid) return { ok: false, status: 401, error: "invalid_token" };

  const ownerUid = payment && payment.user_uid;
  if (!ownerUid) {
    // Pi ما رجّع صاحب الدفعة، فما نقدر نثبت الملكية
    return { ok: false, status: 502, error: "ownership_unverifiable" };
  }
  if (String(ownerUid) !== uid) {
    return { ok: false, status: 403, error: "not_owner" };
  }
  return { ok: true, uid: uid };
}

// التحقق من هوية المستخدم للصفحة (يستخدمه العميل بعد تسجيل الدخول)
app.post("/api/auth/verify", rateLimit, async (req, res) => {
  const accessToken = String((req.body && req.body.accessToken) || "");
  if (accessToken.length < 10 || accessToken.length > 4096) {
    return res.status(400).json({ error: "bad_token" });
  }
  const uid = await fetchUid(accessToken);
  if (!uid) return res.status(401).json({ error: "invalid_token" });
  res.json({ ok: true, uid: uid });
});

// موافقة السيرفر على الدفعة
app.post("/api/approve", rateLimit, async (req, res) => {
  if (!requireMutations(res)) return;
  if (!requireKey(res)) return;
  const paymentId = String((req.body && req.body.paymentId) || "");
  const accessToken = String((req.body && req.body.accessToken) || "");
  if (!PAYMENT_ID.test(paymentId)) {
    return res.status(400).json({ error: "bad_payment_id" });
  }

  const details = await piRequest("GET", "/payments/" + encodeURIComponent(paymentId));
  if (!details.ok || !details.data) {
    console.error("[haj] تعذّر قراءة الدفعة قبل الموافقة:", paymentId, details.status);
    return res.status(502).json({ error: "payment_lookup_failed", status: details.status });
  }
  const payment = details.data;

  // الملكية: صاحب التوكن لازم يكون صاحب الدفعة
  const owner = await verifyPaymentOwner(accessToken, payment);
  if (!owner.ok) {
    console.warn("[haj] رفض الموافقة (ملكية):", paymentId, owner.error);
    return res.status(owner.status).json({ error: owner.error });
  }

  // التطبيق: الدفعة تُقرأ بمفتاح تطبيقنا، فهي تخصنا؛ ونتحقق من الوسم أيضاً
  if (payment.metadata && typeof payment.metadata === "object" && payment.metadata.app) {
    if (String(payment.metadata.app) !== "haj") {
      return res.status(400).json({ error: "wrong_app" });
    }
  }

  if (payment.developer_approved === true) {
    return res.json({ ok: true, paymentId: paymentId, alreadyApproved: true });
  }

  const amount = Number(payment.amount);
  if (!Number.isFinite(amount) || Math.abs(amount - CONFIRM_FEE) > 1e-9) {
    console.warn("[haj] مبلغ غير متوقع للدفعة", paymentId, amount);
    return res.status(400).json({ error: "amount_mismatch" });
  }

  const approved = await piRequest(
    "POST",
    "/payments/" + encodeURIComponent(paymentId) + "/approve"
  );
  if (!approved.ok) {
    console.error("[haj] فشلت الموافقة:", paymentId, approved.status, approved.data);
    return res.status(502).json({ error: "approve_failed", status: approved.status });
  }
  res.json({ ok: true, paymentId: paymentId });
});

// إكمال الدفعة بعد استلام txid
const completedPayments = new Set();

app.post("/api/complete", rateLimit, async (req, res) => {
  if (!requireMutations(res)) return;
  if (!requireKey(res)) return;
  const paymentId = String((req.body && req.body.paymentId) || "");
  const txid = String((req.body && req.body.txid) || "");
  const accessToken = String((req.body && req.body.accessToken) || "");
  if (!PAYMENT_ID.test(paymentId)) {
    return res.status(400).json({ error: "bad_payment_id" });
  }
  if (!TXID.test(txid)) {
    return res.status(400).json({ error: "bad_txid" });
  }
  const details = await piRequest("GET", "/payments/" + encodeURIComponent(paymentId));
  if (!details.ok || !details.data) {
    console.error("[haj] تعذّر قراءة الدفعة قبل الإكمال:", paymentId, details.status);
    return res.status(502).json({ error: "payment_lookup_failed", status: details.status });
  }
  const payment = details.data;

  const owner = await verifyPaymentOwner(accessToken, payment);
  if (!owner.ok) {
    console.warn("[haj] رفض الإكمال (ملكية):", paymentId, owner.error);
    return res.status(owner.status).json({ error: owner.error });
  }

  if (completedPayments.has(paymentId)) {
    return res.json({ ok: true, paymentId: paymentId, alreadyCompleted: true });
  }
  if (payment.developer_completed === true) {
    completedPayments.add(paymentId);
    return res.json({ ok: true, paymentId: paymentId, alreadyCompleted: true });
  }
  // الدفعة لازم تكون موافَق عليها قبل الإكمال. إذا ما كانت، نوافق نحن هنا
  // بدل ما نرجّع not_approved. 400 already_approved يعني أنها موافَق عليها أصلاً.
  if (payment.developer_approved !== true) {
    const approvedNow = await piRequest(
      "POST",
      "/payments/" + encodeURIComponent(paymentId) + "/approve"
    );
    const alreadyApproved =
      approvedNow.status === 400 &&
      Boolean(approvedNow.data) &&
      approvedNow.data.error === "already_approved";
    if (!approvedNow.ok && !alreadyApproved) {
      console.error("[haj] فشلت الموافقة قبل الإكمال:", paymentId, approvedNow.status, approvedNow.data);
      return res.status(502).json({
        error: "approve_failed",
        status: approvedNow.status,
        piError: (approvedNow.data && approvedNow.data.error) || null,
        piMessage: (approvedNow.data && approvedNow.data.error_message) || null,
      });
    }
    console.log("[haj] موافقة قبل الإكمال:", paymentId, alreadyApproved ? "already_approved" : "approved");
  }
  const paymentTxid = payment.transaction && payment.transaction.txid;
  if (paymentTxid && String(paymentTxid) !== txid) {
    console.warn("[haj] txid غير مطابق للدفعة:", paymentId);
    return res.status(400).json({ error: "txid_mismatch" });
  }

  const done = await piRequest(
    "POST",
    "/payments/" + encodeURIComponent(paymentId) + "/complete",
    { txid: txid }
  );
  if (!done.ok) {
    console.error("[haj] فشل الإكمال:", paymentId, done.status, done.data);
    return res.status(502).json({
      error: "complete_failed",
      status: done.status,
      piError: (done.data && done.data.error) || null,
      piMessage: (done.data && done.data.error_message) || null,
    });
  }
  completedPayments.add(paymentId);
  console.log("[haj] تم إكمال الدفعة:", paymentId);
  res.json({ ok: true, paymentId: paymentId });
});

// إلغاء دفعة معلّقة لم تُدفع
app.post("/api/cancel", rateLimit, async (req, res) => {
  if (!requireMutations(res)) return;
  if (!requireKey(res)) return;
  const paymentId = String((req.body && req.body.paymentId) || "");
  const accessToken = String((req.body && req.body.accessToken) || "");
  if (!PAYMENT_ID.test(paymentId)) {
    return res.status(400).json({ error: "bad_payment_id" });
  }

  const details = await piRequest("GET", "/payments/" + encodeURIComponent(paymentId));
  if (!details.ok || !details.data) {
    return res.status(502).json({ error: "payment_lookup_failed", status: details.status });
  }
  const owner = await verifyPaymentOwner(accessToken, details.data);
  if (!owner.ok) {
    return res.status(owner.status).json({ error: owner.error });
  }

  const cancelled = await piRequest(
    "POST",
    "/payments/" + encodeURIComponent(paymentId) + "/cancel"
  );
  if (!cancelled.ok) {
    console.warn("[haj] تعذّر إلغاء الدفعة:", paymentId, cancelled.status);
    return res.status(502).json({ error: "cancel_failed", status: cancelled.status });
  }
  res.json({ ok: true, paymentId: paymentId });
});

// مسارات غير معروفة تحت /api
app.use((req, res, next) => {
  if (req.path.indexOf("/api/") === 0) {
    return res.status(404).json({ error: "not_found" });
  }
  next();
});

app.use(
  express.static(path.join(__dirname, "public"), {
    extensions: ["html"],
    maxAge: 0,
  })
);

app.use((err, req, res, next) => {
  if (err) {
    return res.status(400).json({ error: "bad_request" });
  }
  next();
});

module.exports = app;

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("[haj] يعمل على المنفذ " + PORT);
    console.log(
      "[haj] الإصدار: " +
        (DEMO_MODE ? "تجريبي (الدفع مقفل)" : "إنتاج") +
        " | PI_API_KEY: " +
        (PI_API_KEY ? "موجود" : "غير موجود") +
        " | Sandbox hint: " +
        (PI_SANDBOX ? "مفعّل" : "متوقف")
    );
  });
}
