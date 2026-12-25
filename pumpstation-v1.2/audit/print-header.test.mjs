import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const header = read("../src/components/PrintHeader.tsx");
const css = read("../src/app/globals.css");
for (const text of ["امور بهره برداری و نگهداری", "طرح انتقال آب زاینده رود به کاشان", "پمپاژخانه زیر زمینی - تونل گلاب", "ORG_NAME", "APP_NAME", "APP_SUBTITLE", "/brand/logo.jpg"]) assert.ok(header.includes(text), `missing ${text}`);
assert.match(css, /\.print-head\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1\.35fr\) minmax\(0, 1fr\)/);
assert.match(css, /\.print-head-center\s*\{[^}]*text-align:\s*center/);
for (const page of ["../src/app/report/[id]/page.tsx", "../src/app/totals/page.tsx"]) assert.match(read(page), /<PrintHeader(?:\s+[\s\S]*?)?\s*\/>/);
assert.match(header, /شماره :/);
assert.match(header, /تاریخ :/);
assert.match(header, /به :/);
assert.match(header, /موضوع :/);
assert.doesNotMatch(read("../src/app/report/[id]/page.tsx"), /طرح آبرسانی به کاشان/);
console.log("PASS | shared centered print header and official letter numbering on all printable report routes");
