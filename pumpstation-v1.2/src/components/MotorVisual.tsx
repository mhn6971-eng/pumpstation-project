"use client";

import { MOTOR_BRAND, MOTOR_POWER_KW } from "@/lib/domain";

/**
 * شماتیک سه‌رخ صنعتی موتور ولتاژبالای زیمنس (محفظهٔ کولر هوا-به-هوای بالایی، دریچهٔ خنک‌کننده با دو ولوم،
 * جعبه ترمینال کناری با ۴ گلند برنجی، پلاک 1800 kW و اتصال مستقیم کوپلینگ به پمپ سانتریفیوژ روی ریل مشترک).
 * رنگ‌ها و انیمیشن‌ها از متغیرهای وضعیت کارت (خاموش / روشن / زرد / قرمز / سرویس) خوانده می‌شوند.
 */
export default function MotorVisual({ tag, pumpTag, on, hot, smoke }: { tag: string; pumpTag: string; on: boolean; hot: boolean; smoke: boolean }) {
  const id = tag.replace(/[^a-z0-9]/gi, "");
  const brandLabel = MOTOR_BRAND.toUpperCase();
  const pumpBolts = [15, 60, 105, 150, 195, 240, 285, 330];

  return (
    <svg viewBox="0 0 360 200" role="img" aria-label={`شماتیک موتور ${tag} و پمپ ${pumpTag} — ${MOTOR_POWER_KW}kW ${MOTOR_BRAND}`}>
      <defs>
        <linearGradient id={`mb-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--m-light)" />
          <stop offset="0.55" stopColor="var(--m-mid)" />
          <stop offset="1" stopColor="var(--m-dark)" />
        </linearGradient>
        <linearGradient id={`hood-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--m-hood-top)" />
          <stop offset="0.45" stopColor="var(--m-hood-front)" />
          <stop offset="1" stopColor="var(--m-mid)" />
        </linearGradient>
        <linearGradient id={`pb-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--p-light)" />
          <stop offset="1" stopColor="var(--p-dark)" />
        </linearGradient>
        <linearGradient id={`shaft-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f1f5f9" />
          <stop offset="0.45" stopColor="#cbd5e1" />
          <stop offset="1" stopColor="#64748b" />
        </linearGradient>
        <linearGradient id={`brass-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#eab308" />
          <stop offset="0.5" stopColor="#fde047" />
          <stop offset="1" stopColor="#a16207" />
        </linearGradient>
        <filter id={`glow-${id}`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>

      {/* سایه و ریل مشترک */}
      <ellipse cx="182" cy="184" rx="160" ry="7.5" fill="#000" opacity="0.16" />
      {on && <ellipse cx="182" cy="171" rx="148" ry="12" fill="var(--glow)" opacity="0.52" filter={`url(#glow-${id})`} />}
      <rect x="20" y="161" width="322" height="10" rx="3" fill="#232e3c" stroke="#0f172a" strokeWidth="0.9" />
      <rect x="22" y="162" width="318" height="2.2" rx="1" fill="#475569" opacity="0.55" />
      {[36, 86, 136, 192, 246, 304, 330].map((x) => (
        <circle key={x} cx={x} cy="166" r="1.7" fill="#94a3b8" />
      ))}

      <g className="machine">
        {/* ----- الکتروموتور زیمنس ۱۸۰۰ کیلووات ----- */}
        <g className="motor-body">
          {/* پایه‌های نصب روی شاسی */}
          <polygon points="30,147 52,147 52,161 26,161" fill="var(--m-dark)" stroke="var(--m-line)" strokeWidth="0.9" />
          <polygon points="154,149 178,149 180,161 152,161" fill="var(--m-dark)" stroke="var(--m-line)" strokeWidth="0.9" />

          {/* نمای عمق سمت چپ بدنه */}
          <polygon points="24,50 38,38 38,149 24,149" fill="var(--m-dark)" stroke="var(--m-line)" strokeWidth="1" strokeLinejoin="round" />

          {/* محفظهٔ کولر هوا-به-هوای بالایی با پخ سقفی */}
          <polygon points="38,38 164,38 178,50 24,50" fill="var(--m-hood-top)" stroke="var(--m-line)" strokeWidth="1" strokeLinejoin="round" />
          <rect x="38" y="50" width="140" height="39" rx="1.5" fill={`url(#hood-${id})`} stroke="var(--m-line)" strokeWidth="1.1" />
          <line x1="39" y1="50.5" x2="177" y2="50.5" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.9" />

          {/* درز میانی کولر و استاتور به‌همراه قفل‌های عمودی */}
          <rect x="37" y="88" width="142" height="4.5" rx="1" fill="var(--m-dark)" stroke="var(--m-line)" strokeWidth="0.8" />
          {[48, 76, 104, 132, 160].map((x) => (
            <rect key={x} x={x} y="86.5" width="3.5" height="7" rx="0.8" fill="#cbd5e1" stroke="var(--m-line)" strokeWidth="0.6" />
          ))}

          {/* بدنهٔ اصلی استاتور */}
          <rect x="38" y="92.5" width="140" height="57.5" rx="2.5" fill={`url(#mb-${id})`} stroke="var(--m-line)" strokeWidth="1.15" />
          <line x1="42" y1="103" x2="172" y2="103" stroke="var(--m-line)" strokeWidth="0.8" opacity="0.35" />
          <line x1="42" y1="142" x2="172" y2="142" stroke="var(--m-line)" strokeWidth="0.9" opacity="0.45" />

          {/* شانهٔ بسته و تمیز خروجی سمت کوپلینگ */}
          <rect x="176" y="102" width="9" height="36" rx="3" fill="var(--m-dark)" stroke="var(--m-line)" strokeWidth="1" />
          <rect x="183" y="110" width="5" height="20" rx="1.5" fill="var(--m-mid)" stroke="var(--m-line)" strokeWidth="0.9" />

          {/* پلاک SIEMENS روی محفظهٔ بالایی */}
          <rect x="47" y="57" width="32" height="10" rx="1.2" fill="#0d6e6e" stroke="#084c4c" strokeWidth="0.6" />
          <text x="63" y="64" textAnchor="middle" fontFamily="sans-serif" fontSize="5.5" fontWeight="800" fill="#e6fffa" letterSpacing="0.4">
            {brandLabel}
          </text>

          {/* دریچهٔ افقی کولر بالایی + دو ولوم چرخان */}
          <rect x="86" y="60" width="80" height="15" rx="2" fill="#9a7b56" fillOpacity="0.32" stroke="var(--m-line)" strokeWidth="0.8" />
          <rect x="89" y="62.5" width="74" height="10" rx="1.2" fill="#1e293b" stroke="#334155" strokeWidth="0.7" />
          {[103, 110, 117, 124, 131, 138, 145, 152].map((x) => (
            <line
              key={x}
              className="louver-slot"
              x1={x}
              y1="64"
              x2={x}
              y2="71"
              stroke={on ? "#38bdf8" : "#64748b"}
              strokeWidth="1.4"
              opacity={on ? 0.85 : 0.45}
            />
          ))}
          <circle cx="95.5" cy="67.5" r="4.5" fill="#cbd5e1" stroke="#334155" strokeWidth="0.9" />
          <circle cx="95.5" cy="67.5" r="2" fill="#475569" />
          <circle cx="157" cy="67.5" r="4.5" fill="#cbd5e1" stroke="#334155" strokeWidth="0.9" />
          <circle cx="157" cy="67.5" r="2" fill="#475569" />

          {/* دریچهٔ بازدید و پلاک مشخصات 1800 kW + تگ موتور */}
          <rect x="96" y="102" width="46" height="14" rx="1.5" fill="var(--m-hood-top)" stroke="var(--m-line)" strokeWidth="0.8" />
          <circle cx="99.5" cy="105" r="0.9" fill="#475569" />
          <circle cx="138.5" cy="105" r="0.9" fill="#475569" />
          <rect x="96" y="120" width="46" height="19" rx="2" fill="#e2e8f0" stroke="#475569" strokeWidth="0.85" />
          <text x="119" y="128.5" textAnchor="middle" fontFamily="sans-serif" fontSize="7.2" fontWeight="800" fill="#0f172a">
            {MOTOR_POWER_KW} kW
          </text>
          <text x="119" y="136.5" textAnchor="middle" fontFamily="monospace" fontSize="6.8" fontWeight="700" fill="#0f766e">
            {tag}
          </text>

          {/* جعبه ترمینال کناری + ۴ گلند برنجی کابل */}
          <polygon points="34,104 42,98 42,143 34,146" fill="var(--m-dark)" stroke="var(--m-line)" strokeWidth="0.8" />
          <rect x="42" y="98" width="40" height="45" rx="2" fill={`url(#mb-${id})`} stroke="var(--m-line)" strokeWidth="1" />
          <rect x="45" y="101" width="34" height="39" rx="1" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="0.7" />
          <rect x="52" y="109" width="20" height="5.8" rx="0.8" fill="#0d6e6e" />
          <text x="62" y="113.4" textAnchor="middle" fontFamily="sans-serif" fontSize="3.8" fontWeight="800" fill="#ffffff">
            {brandLabel}
          </text>
          {[48, 55.5, 63, 70.5].map((gx) => (
            <g key={gx}>
              <rect x={gx} y="143" width="4.5" height="6.5" rx="0.8" fill={`url(#brass-${id})`} stroke="#713f12" strokeWidth="0.6" />
              <rect x={gx + 0.7} y="149.5" width="3.1" height="2.5" rx="0.5" fill="#78350f" />
            </g>
          ))}

          {/* محور خروجی چرخان متصل به کوپلینگ */}
          <rect x="188" y="114" width="16" height="12" rx="1.5" fill={`url(#shaft-${id})`} stroke="#475569" strokeWidth="0.9" />
          <line
            className="shaft-stripe"
            x1="188"
            y1="120"
            x2="204"
            y2="120"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeDasharray="4 4"
            opacity={on ? 0.85 : 0}
          />
        </g>

        {/* ----- کوپلینگ ----- */}
        <g className="coupling">
          <rect x="202" y="107" width="24" height="26" rx="5.5" fill="var(--c-body)" stroke="var(--c-line)" strokeWidth="1.1" />
          <line x1="208" y1="108" x2="208" y2="132" stroke="#93c5fd" strokeWidth="1" opacity="0.45" />
          <line x1="220" y1="108" x2="220" y2="132" stroke="#93c5fd" strokeWidth="1" opacity="0.45" />
          <circle cx="214" cy="120" r="6.5" fill="#0f2547" stroke="#60a5fa" strokeWidth="0.8" />
          <circle cx="214" cy="120" r="2.6" fill={on ? "#4ade80" : "#93c5fd"} />
          <rect x="225" y="115" width="11" height="10" fill={`url(#shaft-${id})`} stroke="#475569" strokeWidth="0.8" />
        </g>

        {/* ----- پمپ سانتریفیوژ ----- */}
        <g className="pump">
          <rect x="250" y="149" width="50" height="12" rx="2" fill="var(--p-dark)" stroke="var(--p-line)" strokeWidth="0.9" />
          <rect x="266" y="45" width="19" height="32" rx="2" fill={`url(#pb-${id})`} stroke="var(--p-line)" strokeWidth="1" />
          <rect x="258" y="36" width="35" height="9" rx="2" fill="var(--p-light)" stroke="var(--p-line)" strokeWidth="1" />
          <path className="flow-arrow" d="M275.5 14 l10 13 h-20 Z" fill={on ? "#4ade80" : "#bfdbfe"} stroke="var(--p-line)" strokeWidth="1" strokeLinejoin="round" />
          <rect x="313" y="106" width="19" height="16" rx="2" fill={`url(#pb-${id})`} stroke="var(--p-line)" strokeWidth="1" />
          <rect x="330" y="98" width="9" height="32" rx="2" fill="var(--p-light)" stroke="var(--p-line)" strokeWidth="1" />
          <circle cx="275.5" cy="114" r="42" fill={`url(#pb-${id})`} stroke="var(--p-line)" strokeWidth="1.6" />
          <circle cx="275.5" cy="114" r="29" fill="#0b1f3a" opacity="0.58" />
          {pumpBolts.map((a) => (
            <circle key={a} cx={275.5 + 36 * Math.cos((a * Math.PI) / 180)} cy={114 + 36 * Math.sin((a * Math.PI) / 180)} r="1.9" fill="#dbeafe" opacity="0.85" />
          ))}
          <g className="impeller" style={{ transformOrigin: "275.5px 114px" }}>
            {[0, 120, 240].map((a) => (
              <path key={a} d="M275.5 114 C 285 108, 289 100, 285 93" fill="none" stroke="#f1f8ff" strokeWidth="5.5" strokeLinecap="round" transform={`rotate(${a} 275.5 114)`} />
            ))}
            <circle cx="275.5" cy="114" r="6" fill="#e0f2fe" stroke="var(--p-line)" strokeWidth="1" />
          </g>
          <rect x="249" y="140" width="53" height="16" rx="2.8" fill="#0f172a" stroke="#020617" strokeWidth="0.8" />
          <text x="275.5" y="151.5" textAnchor="middle" fontFamily="monospace" fontSize="10" fontWeight="700" fill="#7dd3fc">
            {pumpTag}
          </text>
        </g>

        {/* امواج حرارت */}
        <g className="heat-waves" opacity={hot ? 1 : 0}>
          <path className="heat-wave" d="M74 28 q6-9 12 0 t12 0" fill="none" stroke="#ef4444" strokeWidth="2.4" strokeLinecap="round" />
          <path className="heat-wave" d="M102 22 q6-9 12 0 t12 0" fill="none" stroke="#f97316" strokeWidth="2.2" strokeLinecap="round" />
          <path className="heat-wave" d="M130 27 q5-8 10 0 t10 0" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" />
        </g>

        {/* دود */}
        <g className="smoke-group" opacity={smoke ? 1 : 0}>
          <circle className="smoke-puff" cx="136" cy="28" r="7.5" fill="#64748b" />
          <circle className="smoke-puff" cx="150" cy="20" r="9" fill="#94a3b8" />
          <circle className="smoke-puff" cx="163" cy="12" r="6.5" fill="#475569" />
        </g>
      </g>
    </svg>
  );
}
