# Basira – IQField Planner PRO (Full)
- واجهة: index.html (يدعم PDF/Excel/صور/نص)
- محرك قاعدي أوفلاين في المتصفح
- ربط GPT عبر Netlify Functions (`/netlify/functions/analyze`)

## النشر على Netlify
1) اربط هذا المجلد بموقعك على Netlify (Git أو Upload).
2) أضف متغيّر بيئة: `OPENAI_API_KEY` في Site settings → Environment variables.
3) Deploys → Clear cache and deploy site.
4) اختبر: `/.netlify/functions/ping`

## ملاحظات
- Excel: مدعوم عبر SheetJS في الواجهة.
- DOCX: حوّله PDF أو الصق نص.
- إذا ما تحب GPT: اختر وضع rules فقط.
