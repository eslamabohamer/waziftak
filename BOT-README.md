# Waziftak Bot — كود بوت وظيفتك

محرك تجميع وظائف مستمر يعمل على InstaBox ويرسل إلى موقع وظيفتك.

## التشغيل
```bash
cd ~/waziftak
npm i playwright
npx playwright install chromium
cp .env.example .env   # ضع INGEST_URL وINGEST_TOKEN بنفسك، لا تشارك التوكن
set -a; . ~/.waziftak-aggregator.env; set +a
node aggregator/run.mjs --only=telegram --force   # خفيف
node aggregator/run.mjs --only=browser --force    # بوت متصفح Playwright
node aggregator/run.mjs --force                   # كامل
node aggregator/daemon.mjs                        # محرك تكيفي مستمر
```

## البنية
- `aggregator/sources.config.json`: سجل المصادر والشركات والقنوات والمواقع والأولويات والفواصل. إضافة مصدر غالبًا إعدادات فقط.
- `aggregator/sources.mjs`: APIs/RSS/ATS/Telegram.
- `aggregator/browser-bot.mjs`: Playwright/Chromium لصفحات علنية، robots، تأخير، كاش، قاطع دائرة.
- `aggregator/social.mjs`: استخراج وظائف تيليجرام العربية/الإنجليزية.
- `aggregator/normalize.mjs`: توحيد، مهارات، راتب، إزالة تكرار.
- `aggregator/resilience.mjs`: إعادة محاولة، صحة، تنبيهات.
- `aggregator/daemon.mjs`: جدولة تكيفية وheartbeat.
- `aggregator/run.mjs`: تشغيل واحد وإرسال ingest بدفعات.

## الجدولة على InstaBox
خدمات systemd متوازية بملفات حالة منفصلة:
- خفيف Telegram كل دقيقتين.
- بوت متصفح كل 30 دقيقة.
- كامل APIs/ATS كل 30 دقيقة.
- watchdog وإعادة تشغيل ذاتي، وإيقاظ خارجي عبر InstaBox API عند الإيقاف المؤقت.

## الأمان والقواعد
لا توكنات في الكود أو zip. المصادر المفعلة علنية ومسموحة؛ ما يمنع الجمع الآلي يبقى معطلًا في السجل مع سبب. لا تجاوز CAPTCHA أو تسجيل دخول أو paywall.
