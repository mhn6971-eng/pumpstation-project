# نقشهٔ سریع کد Pumpstation

این فایل برای پیدا کردن محل تغییر هر تجهیز است؛ برای اصلاح یک مورد، لازم نیست کل پروژه را بخوانید. مسیرها نسبت به پوشهٔ `pumpstation-v1.2` هستند.

**شروع عیب‌یابی با دستیار دیگر:** `docs/AI_MAINTENANCE_GUIDE_FA.md` شامل پرامپت آماده، فهرست موضوعی کامل، الگوریتم‌ها و مراحل ایمن رفع مشکل است؛ متن آن در `CODE_ALL_FA.txt` نیز درج می‌شود. طرح آزمایشی روش جایگزین به‌روزرسانی در `docs/UPDATE_REDESIGN_FA.md` است و هنوز به updater عملیاتی وصل نشده است. تغییر ظاهر سربرگ همهٔ گزارش‌ها از `src/components/PrintHeader.tsx` و `src/app/globals.css` شروع می‌شود؛ صفحات چاپی `src/app/report/[id]/page.tsx` و `src/app/totals/page.tsx` هستند.

## موتور و پمپ‌های اصلی

| چه چیزی را می‌خواهید تغییر دهید؟ | فایل اصلی | محل/راهنما |
|---|---|---|
| اتصال موتور به پمپ و شناسه‌های `M-01` / `P-01` | `src/lib/domain.ts` | آرایهٔ `MOTORS`؛ ردیف هر تجهیز همین‌جاست. |
| توان و سازندهٔ درج‌شده روی پلاک شماتیک | `src/lib/domain.ts` و `src/components/MotorVisual.tsx` | `MOTOR_POWER_KW` و `MOTOR_BRAND` را در domain عوض کنید؛ جای متن و ظاهر پلاک در `MotorVisual` است. |
| عنوان و خلاصهٔ وضعیت پمپ‌ها در داشبورد | `src/components/Dashboard.tsx` | عنوان پنل، روشن/خاموش/سرویس و شناسه‌هایی که در خلاصه نشان داده می‌شوند. |
| سربرگ هر کارت پمپ و دکمه‌های همان کارت | `src/components/MotorCard.tsx` | نمایش شناسهٔ `P-xx` و ظاهر کارت. |
| شکل SVG موتور و پمپ | `src/components/MotorVisual.tsx` | اجزای تصویر، رنگ‌ها و پلاک؛ این فایل فقط مسئول شماتیک است. |
| فرم جزئیات، دما، جریان و مقادیر موتور | `src/components/MotorDetail.tsx` | رابط ورود و مشاهدهٔ اندازه‌گیری‌ها. |
| پارامترها و گروه‌بندی آن‌ها | `src/lib/domain.ts` | `MOTOR_PARAMS` و `MOTOR_PARAM_GROUPS`. |
| مقدارهای اولیهٔ دیتابیس خالی | `src/db/seed.ts` | دادهٔ آغازین؛ تغییر این فایل دیتابیس‌های از قبل مقداردهی‌شده را بازنویسی نمی‌کند. |
| جدول‌ها و ساختار ذخیره‌سازی | `src/db/schema.ts` و پوشهٔ `drizzle/` | تغییر ساختار ذخیره‌سازی نیازمند migration است؛ برای تغییر متن داشبورد این بخش را دست نزنید. |
| ثبت مقدارها و تغییر وضعیت از API | `src/app/api/actions/route.ts` | شناسهٔ داخلی موتور در درخواست‌ها و دیتابیس همچنان `M-xx` است. |

## دیتابیس و نصب Windows

- `src/db/index.ts` در زمان `next build` از PGlite حافظه‌ای استفاده می‌کند و به مسیر واقعی `PGLITE_DATA_DIR` دست نمی‌زند؛ نصاب migration را بعد از build در پردازهٔ جدا روی مسیر واقعی اجرا می‌کند.
- `install-windows.ps1` نسخهٔ Node/npm را پیش از دانلود بررسی می‌کند و dependencyهای منطبق با نصب قبلی را با fingerprint lockfile بازیافت می‌کند؛ `offline-vendor` کنار نصاب برای نصب بدون اینترنت است.
- راهنمای کامل نصب در `docs/INSTALL-WINDOWS-FA.md` داخل برنامه و در `INSTALL-WINDOWS-FA.md` کنار نصاب قرار دارد؛ اسکریپت ساخت بسته در `package-windows.ps1` است.
- اسکریپت migration در `scripts/init-db.mjs` است؛ برای عیب‌یابی نصب، ابتدا گزارش نصاب و مسیر دیتابیس را بررسی کنید و روی کپی آزمایشی کار کنید.

## نسخهٔ دوم، ثبت آفلاین و همگام‌سازی

- نقش و مقصد نسخهٔ دوم در launcher/install script به `PUMPSTATION_NODE_ROLE=secondary` و `PUMPSTATION_PRIMARY_URL` می‌آیند؛ مقصد فقط HTTPS با IPv4 خصوصی پذیرفته می‌شود (`src/lib/peer-target.ts`, `src/app/api/sync/status/route.ts`).
- ثبت تغییردهنده ابتدا در صف رمزگذاری‌شدهٔ مرورگر قرار می‌گیرد (`src/lib/offline-outbox.ts`)، سپس روی دیتابیس محلی اجرا می‌شود؛ ارتباط با سیستم اصلی از `AppShell.tsx`, `sync/connect`, و `sync/push` پیاده شده است.
- نشست upstream با راز دستگاه رمزگذاری می‌شود (`src/lib/central-session.ts`); پاسخ‌های تکراری همان idempotency key را به‌صورت ترتیبی پردازش می‌کنند (`src/lib/idempotency-lock.ts`).
- قالب و محدودیت حجم درخواست‌های همگام‌سازی در `src/lib/sync-protocol.ts` است؛ ممیزی‌های مربوط در `audit/central-session.test.mjs`, `audit/idempotency-lock.test.mjs` و `audit/sync-protocol.test.mjs` هستند.
- همگام‌سازی فعلی یک‌طرفه از سیستم دوم به اصلی است؛ snapshot برگشتی و بازیابی bundle از API فعال نشده‌اند. پیش از کاربرد عملی، آزمون کنترل‌شدهٔ دو رایانه و HTTPS معتبر لازم است.
- `CODE_ALL_FA.txt` بستهٔ منبع مورد استفادهٔ آزمون نصب تازه است؛ `scripts/generate-code-all.mjs` اکنون همهٔ فایل‌های منبع `src/` و migrationهای SQL را خودکار هم در آن می‌گنجاند.

## قاعدهٔ شناسه‌ها

- در **داشبورد**، موتورهای کوپل‌شده به‌صورت پمپ با شناسهٔ `P-01` تا `P-08` نمایش داده می‌شوند.
- داخل برنامه، API، دیتابیس و سابقهٔ گزارش‌ها شناسهٔ موتور `M-01` تا `M-08` حفظ می‌شود؛ نگاشت هر موتور به پمپ در آرایهٔ `MOTORS` و تابع `pumpTagOf` در `src/lib/domain.ts` است.
- در شماتیک، پلاک بدنه شناسهٔ خود موتور را نشان می‌دهد؛ پلاک پمپ شناسهٔ `P-xx` را. توان و سازنده از ثابت‌های مرکزی `MOTOR_POWER_KW` و `MOTOR_BRAND` می‌آیند.
- بنابراین برای عوض‌کردن شناسهٔ نمایشی داشبورد، از تغییر دیتابیس یا migration شروع نکنید؛ ابتدا `Dashboard.tsx` و `MotorCard.tsx` را بررسی کنید.

## جست‌وجوی سریع در ترمینال

از پوشهٔ `pumpstation-v1.2` اجرا کنید:

```sh
rg -n "MOTORS|MOTOR_POWER_KW|MOTOR_BRAND|MOTOR_PARAMS|MOTOR_PARAM_GROUPS" src/lib/domain.ts
rg -n "پمپ‌های اصلی|pumpTag|onOpen|onService|onChart" src/components/Dashboard.tsx src/components/MotorCard.tsx
rg -n "پلاک موتور|MOTOR_BRAND|1800" src/components/MotorVisual.tsx src/lib/domain.ts
```

## سایر بخش‌های رابط

- ورود و صفحهٔ اصلی: `src/components/Login.tsx` و `src/components/AppShell.tsx`
- تجهیزات جانبی و فهرست تجهیزات: `src/components/AuxTab.tsx` و `src/components/RegistryTab.tsx`
- آلارم‌ها و مشکلات: `src/components/AlertsTab.tsx` و `src/components/ProblemsTab.tsx`؛ نشانگر اختیاری مرورگر اتاق دوم در `src/app/api/remote-browser/route.ts` و `AlertsTab.tsx` فقط پیام اخیر مرورگر معرفی‌شده است؛ تأیید هویت دستگاه یا اتصال PLC نیست. راه‌اندازی امن در `docs/SECOND_ROOM_DRAFT_FA.md` هنوز نیازمند آزمون واقعی است.
- تقویم و مرخصی: `src/lib/shift-calendar.ts`، `src/components/ShiftCalendar.tsx`، `src/app/api/shift-calendar/route.ts` و `shift.leave` در actions؛ مرخصی در settings بک‌آپ می‌شود، برنامهٔ شیفت گواه حضور واقعی نیست.
- ساخت بک‌آپ: `src/lib/backup.ts` برای snapshot سازگار، `src/lib/backup-file.ts` برای انتشار بدون بازنویسی و تأیید هش، `backup.create` در actions و `BackupCreateButton` در AdminTab برای نمایش پایدار موفقیت جزئی. بک‌آپ روزانه زمان‌بند مستقل ندارد و به فعالیت وابسته است.
- انتخاب، آزمون و بازیابی JSON: `src/components/BackupInspection.tsx`، `src/app/api/backups/selected/route.ts`، `src/app/api/backups/safety/route.ts` و `src/lib/selected-backup.ts`. آزمون پایگاه‌دادهٔ موقت، محدودیت ۲۵ مگابایت، حفاظت PIN محلی و نسخهٔ ایمنی جدول‌های جایگزین‌شده؛ JSON آرشیو و فایل‌های جانبی ندارد و تضمین بازیابی همهٔ انواع بک‌آپ نیست.
- راهنمای آموزشی مگر و لرزش: `src/components/TechnicalGuides.tsx`؛ حدود وابسته به مشخصات سازنده‌اند و دستور کار میدانی نیست.
- گزارش‌ها: `src/components/ReportsHub.tsx`, `src/components/ReportsTab.tsx` و `src/app/report/[id]/page.tsx`
- پنل مدیریت: `src/components/AdminTab.tsx`
- رنگ‌ها و چیدمان سراسری: `src/app/globals.css`
- آزمون‌های خودکار: `audit/`؛ دستور کامل پروژه `npm test` است.

- گزارش دستی و چک‌لیست بازدید روزانهٔ هشت پمپ: `src/lib/manual-report.ts`, `src/components/Dashboard.tsx`, `src/app/report/[id]/page.tsx` و `src/lib/channel-report.ts`. تیک بازدید به معنای سالم‌بودن نیست.
- مرخصی و جایگزینی دو نفر شیفت: `shift.person` در actions، `withTemporaryMembers` و `ShiftCalendar.tsx`؛ مختص روز عملیاتی، روستر دائم بدون تغییر.
