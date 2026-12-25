# پیشنهادهای توسعه و ارتقای سامانه پایش ایستگاه پمپاژ (برای نسخهٔ ۱.۴.۵۳ و بعدی)

تاریخ ثبت: ۱۴۰۵/۰۸/۱۳ (2026-11-04)  
وضعیت فعلی سامانه: نسخهٔ `1.4.52`

این سند بر پایهٔ بررسی استانداردهای صنعتی مانیتورینگ ایستگاه‌های پمپاژ آب (**ISA-101 High-Performance HMI**، **ISA-18.2 Alarm Management**، **ISO 10816-7 / ISO 20816-3** و الگوهای **SCADA 2.0**) و تطبیق آن‌ها با ساختار فعلی مخزن (`pumpstation-v1.2/`) تدوین شده است.

---

## فهرست پیشنهادها (به ترتیب اولویت عملیاتی)

### ۱) شاخص‌های انرژی ویژه (`kWh / m³`)، توان تخمینی و هشدار افت راندمان پمپ
- **مبنای استاندارد:** سامانه‌های بهره‌وری انرژی ایستگاه‌های پمپاژ (`Specific Energy` و `Specific Power`).
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - استفاده از جریان سه‌فاز (`I1..I3`) موتورهای روشن، ولتاژ نامی `6600V` و دبی ثبت‌شده (`FIT-001` / `TOTAL-FIT`) برای محاسبهٔ توان مصرفی تخمینی (`kW`)، انرژی روزانه/ماهانه (`kWh`) و **شاخص انرژی ویژه (`kWh/m³`)**.
  - مقایسهٔ جریان/توان مصرفی نسبت به دبی و هشدار «افت راندمان پمپ» در صورت افزایش مصرف برق برای همان دبی (نشانهٔ سایش رینگ‌ها، گرفتگی پروانه یا کارکرد خارج از نقطهٔ بهینه).
- **مسیرهای پیشنهادی در کد:** `src/lib/domain.ts`، `src/lib/reporting.ts`، `src/components/Dashboard.tsx`، `src/components/MotorDetail.tsx` و مرکز گزارش‌ها.

### ۲) توازن ساعت کارکرد و مشاور نوبت پمپ‌ها (`Duty / Standby Advisor`)
- **مبنای استاندارد:** الگوریتم‌های متوازن‌سازی کارکرد پمپ (`Pump Alternation`) و پایش تعداد استارت در ساعت/روز.
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - نمایش کارت «اولویت روشن‌کردن پمپ بعدی» روی داشبورد بر اساس کمترین ساعت کارکرد، نداشتن هشدار باز، فاصلهٔ زمانی تا سرویس دوره‌ای (`PM`) بعدی و نبود محدودیت تعمیراتی.
  - ثبت و نمایش تعداد دفعات روشن/خاموش شدن هر پمپ در روز و ماه از روی `motor_state_logs` برای جلوگیری از استهلاک ناشی از استارت‌های پیاپی.
- **مسیرهای پیشنهادی در کد:** `src/lib/motor-hours.ts`، `src/lib/state.ts` و `src/components/Dashboard.tsx`.

### ۳) تحلیل استاندارد لرزش طبق **ISO 10816-7 / ISO 20816-3** و هشدار شیب صعودی (PdM)
- **مبنای استاندارد:** طبقه‌بندی نواحی لرزش `Zone A/B/C/D` برای پمپ‌های گریزازمرکز بالای ۲۰۰ کیلووات (`ISO 10816-7`) و تشخیص زودهنگام خرابی با نرخ رشد خطی (`Slope Detection`).
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - نمایش ناحیهٔ استاندارد (`A: مطلوب`, `B: مجاز مداوم`, `C: احتیاط/محدود`, `D: خطر آسیب`) در کنار مقدار لرزش `VibPDE` / `VibMDE`.
  - محاسبهٔ شیب افزایش لرزش و دمای یاتاقان (`DE`/`NDE`) در چند اندازه‌گیری متوالی؛ اگر شیب صعودی تند باشد حتی پیش از عبور از آستانهٔ قرمز، هشدار پیش‌نگهداری صادر شود.
- **مسیرهای پیشنهادی در کد:** `src/lib/periodic-alert-rules.ts`، `src/lib/periodic-alerts.ts` و `src/components/MotorDetail.tsx`.

### ۴) مدیریت هوشمند آلارم‌ها طبق **ISA-18.2** (جلوگیری از آلارم کاذب و تعلیق موقت)
- **مبنای استاندارد:** `ANSI/ISA-18.2` برای کنترل بار ذهنی اپراتور (`Alarm Fatigue`).
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - **هشدار وابسته به وضعیت (State-Based Alarming):** عدم ثبت برخی هشدارهای فرآیندی هنگام خاموش‌بودن یا در سرویس بودن تجهیز.
  - **تعلیق موقت زمان‌دار (Alarm Shelving):** امکان تعلیق یک هشدار برای بازهٔ مشخص (مثلاً ۲ یا ۸ ساعت) با ثبت نام کاربر و دلیل، و بازگشت خودکار پس از پایان زمان.
  - **هیسترزیس (Hysteresis):** جداسازی آستانهٔ فعال‌شدن از آستانهٔ رفع هشدار برای جلوگیری از نوسان در مرز حد مجاز.
- **مسیرهای پیشنهادی در کد:** `src/db/schema.ts`، `src/app/api/actions/route.ts`، `src/components/AlertsTab.tsx` و `src/components/Dashboard.tsx`.

### ۵) نوار بازهٔ نرمال و مینی‌نمودار ۲۴ ساعته طبق **High-Performance HMI (ISA-101)**
- **مبنای استاندارد:** `ANSI/ISA-101.01-2015` (نمایش عددی همراه با بازهٔ مجاز نرمال و روند لحظه‌ای بدون شلوغ‌کردن صفحه).
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - افزودن یک نوار افقی کوچک زیر مقدار کارت‌های فرآیندی (`PIT-001`, `PIT-002`, `FIT-001`, `LT-01`, `LT-02`) و کارت موتورها که بازهٔ نرمال و موقعیت مقدار فعلی + یک مینی‌نمودار (`Sparkline`) ۲۴ ساعته را نشان دهد.
- **مسیرهای پیشنهادی در کد:** `src/components/Dashboard.tsx`، `src/components/MotorCard.tsx` و `src/lib/state.ts`.

### ۶) حاشیه‌نویسی رویداد (`Annotation`) اپراتور روی نقاط نمودار روند
- **مبنای استاندارد:** قابلیت ثبت یادداشت زمینه‌ای روی سری زمانی در پلتفرم‌های Historian صنعتی.
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - امکان کلیک روی هر نقطهٔ زمانی در `ChartModal.tsx` و ثبت یادداشت کوتاه (مثلاً «تغییر پمپ»، «شست‌وشوی صافی»، «نوسان برق») تا شیفت بعدی روی نمودار علت افت‌وخیز را ببیند.
- **مسیرهای پیشنهادی در کد:** `src/db/schema.ts` (یا `operatorNotes`)، `src/app/api/history/route.ts` و `src/components/ChartModal.tsx`.

### ۷) نمای جریان شماتیک ایستگاه (Level 1/2 Process Mimic)
- **مبنای استاندارد:** معماری ۴ سطحی نمایشگرهای `ISA-101`.
- **نحوهٔ اجرا در برنامهٔ فعلی:**
  - نمایش نقشهٔ سادهٔ مسیر جریان آب: تانک مکش (`LT-01/LT-02`) ← هدر مکش (`PIT-001`) ← ۸ پمپ موازی (`P-01..P-08`) ← هدر رانش (`PIT-002`) ← دبی‌سنج (`FIT-001` / `TOTAL-FIT`)، با کلیک مستقیم به صفحهٔ جزئیات هر پمپ.
- **مسیرهای پیشنهادی در کد:** کامپوننت جدید در `src/components/StationMimic.tsx` قابل نمایش در بالای `Dashboard.tsx`.

### ۸) ورود سریع صفحه‌کلیدی جدول و خروجی رسمی اکسل (`.xlsx`)
- **کاربرد عملیاتی:**
  - جابه‌جایی سریع با کلیدهای `ArrowUp / ArrowDown / ArrowLeft / ArrowRight` و `Enter` بین خانه‌های جدول ثبت ساعتی در `Dashboard.tsx`.
  - افزودن دکمهٔ خروجی Excel (`.xlsx`) در کنار چاپ/PDF در مرکز گزارش‌ها (`ReportsHub.tsx`) و کارکرد ماهانه موتورها.

### ۹) زمان‌بندی خودکار ارسال گزارش پایان روز/ماه و خلاصهٔ آلارم‌ها
- **کاربرد عملیاتی:**
  - اجرای زمان‌بندی خودکار ساخت گزارش روزانه/تحویل شیفت و قرارگیری در صف ارسال کانال در ساعت‌های مشخص (مثلاً `۰۶:۱۵` پایان شبانه‌روز عملیاتی) در گرهٔ `primary` بدون نیاز به کلیک دستی.

---

## اولویت پیشنهادی برای پیاده‌سازی در نسخهٔ ۱.۴.۵۳
1. **شاخص انرژی ویژه (`kWh/m³`) + هشدار افت راندمان پمپ**
2. **مشاور توازن کارکرد و نوبت پمپ‌ها (`Duty/Standby`) + شمارش استارت روزانه**
3. **نواحی استاندارد لرزش `ISO 10816-7` + هشدار شیب صعودی و تعلیق موقت آلارم (`Alarm Shelving`)**
4. **نوار بازهٔ نرمال + مینی‌نمودار ۲۴ ساعته (`ISA-101 Sparklines`) و حاشیه‌نویسی روی نقاط نمودار (`ChartModal`)**

---

## منابع مرجع مطالعه‌شده
- Top OEMs for SCADA & HMI Platforms for Water Utilities (ISA-101 & ISA-18.2): https://www.waterandwastewater.com/top-oems-for-scada-hmi-platforms-for-water-utilities/
- Pump Station Upgrades Enhance Municipal Water Supply Efficiency: https://www.waterandwastewater.com/pump-station-upgrades-enhance-municipal-water-supply-efficiency/
- Utah DEQ — Technology & SCADA Efficiencies (Specific Energy / Specific Power): https://deq.utah.gov/drinking-water/technology-scada-efficiencies-energy-saving-investigation-process
- SCADA Monitoring of Pumping Stations & Wells (LK Energy): https://lk-energy.com.ua/en/scada-monitoring-pumping-stations-wells/
- Vibration in Centrifugal Pumps: ISO 10816-7 Limits: https://www.fbbombas.com.br/en/resources/articles/centrifugal-pump-vibration-iso-10816
- Vibration Sensor PdM & Hysteresis Reference: https://industrialmonitordirect.com/blogs/knowledgebase/predictive-maintenance-with-vibration-sensors-pdm-field-reference
- Predictive Maintenance for Pumps (Slope & Energy Signature): https://semhys.com/blog/en/iot-mantenimiento-predictivo-bombas.html
- High-Performance HMI and ISA-101: https://wartens.com/us/news/high-performance-hmi-isa-101
- GE Digital / Operations Hub Trend Annotations & ISA-101: https://www.tpomag.com/editorial/2020/02/new-hmi-scada-version-uses-simpler-graphics-to-help-improve-operator-performance
- ISA-101 HMI Design Best Practices: https://field-service-engineers.com/knowledge/hmi-design-isa101
