import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRepairRequest } from '../src/lib/repair-request.ts';
import { renderChannelReport } from '../src/lib/channel-report.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const input = {
  label: 'موتور شماره ۲', equipmentTag: 'M-02', requestDate: '1405/08/13', requesterName: 'اپراتور نمونه',
  requestDescription: 'صدای غیرعادی <script>alert(1)</script> در زمان راه‌اندازی',
  categories: ['mechanical', 'electrical', 'mechanical'], otherCategory: '',
};
const report = makeRepairRequest(input, '1405/08/12');
assert.equal(report.kind, 'repair_request');
assert.equal(report.title, 'فرم تعمیرات — موتور شماره ۲');
assert.equal(report.payload.equipmentTag, 'M-02');
assert.equal(report.payload.status, 'open');
assert.equal(makeRepairRequest({ ...input, status: 'closed' }, '1405/08/12').payload.status, 'closed');
assert.equal(makeRepairRequest({ ...input, status: 'invalid' }, '1405/08/12').payload.status, 'open');
assert.throws(() => makeRepairRequest({ ...input, equipmentTag: 'UNKNOWN' }, '1405/08/12'), /تجهیز مرتبط/);
assert.deepEqual(report.payload.categories, ['mechanical', 'electrical']);
assert.equal('repairDescription' in report.payload, false, 'the app never stores the handwritten maintenance section');
assert.throws(() => makeRepairRequest({ ...input, label: ' ' }, '1405/08/12'), /نام دلخواه/);
assert.throws(() => makeRepairRequest({ ...input, requestDate: '1405/13/45' }, '1405/08/12'), /تاریخ/);
assert.throws(() => makeRepairRequest({ ...input, requesterName: ' ' }, '1405/08/12'), /نام درخواست‌کننده/);
assert.throws(() => makeRepairRequest({ ...input, requestDescription: ' ' }, '1405/08/12'), /شرح درخواست/);
assert.throws(() => makeRepairRequest({ ...input, categories: [] }, '1405/08/12'), /بخش موردنیاز/);
assert.throws(() => makeRepairRequest({ ...input, categories: ['other'], otherCategory: '' }, '1405/08/12'), /سایر/);
assert.equal(makeRepairRequest({ ...input, requestDate: '' }, '1405/08/12').day, '1405/08/12');

const html = renderChannelReport({
  id: 42, kind: report.kind, title: report.title, day: report.day,
  operators: 'شیفت نمونه', createdAt: '1405/08/13 12:30:00', payload: report.payload,
});
assert.match(html, /size:A5 landscape/);
assert.match(html, /شرح درخواست/);
assert.match(html, /شرح تعمیرات — تکمیل توسط واحد تعمیرات/);
assert.match(html, /تجهیز مرتبط/);
assert.doesNotMatch(html, /عنوان فرم/);
assert.match(html, /<div class="small">تجهیز مرتبط: P-02 — [^<]+<\/div>/);
assert.match(html, /ایستگاه پمپاژ زیرزمینی/);
assert.match(html, /img-src 'self'/);
assert.match(html, /صدای غیرعادی &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
assert.doesNotMatch(html, /شرح تعمیرات[^<]*<[^/]/, 'handwritten section must not be populated with requester data');

const [ui, page, css, action, route, shell] = await Promise.all([
  readFile(path.join(root, 'src/components/ReportsHub.tsx'), 'utf8'),
  readFile(path.join(root, 'src/app/report/[id]/page.tsx'), 'utf8'),
  readFile(path.join(root, 'src/app/globals.css'), 'utf8'),
  readFile(path.join(root, 'src/app/api/actions/route.ts'), 'utf8'),
  readFile(path.join(root, 'src/app/api/report-files/route.ts'), 'utf8'),
  readFile(path.join(root, 'src/components/AppShell.tsx'), 'utf8'),
]);
assert.match(ui, /فرم تعمیرات/);
const repairPanel = ui.slice(ui.indexOf('function RepairFormsPanel'), ui.indexOf('export default function ReportsHub'));
assert.match(repairPanel, /عنوان فرم \(نام دلخواه\)/);
assert.match(repairPanel, /وضعیت پیگیری تعمیرات/);
assert.match(repairPanel, /وضعیت تعمیرات/);
assert.match(repairPanel, /انجام شد \(بستن\)/);
assert.match(repairPanel, /بازگشایی/);
assert.match(repairPanel, /repair\.status/);
assert.match(repairPanel, /جست‌وجو با نامی که ذخیره کرده‌اید/);
assert.match(repairPanel, /params\.set\("q"/);
assert.match(html, /وضعیت: باز \(انجام نشده\)/);
assert.doesNotMatch(shell, /جستجوی سراسری|جستجو در تجهیزات، گزارش‌ها و هشدارها/);
assert.match(shell, /state\.shift\.members/);
assert.match(ui, /EQUIPMENT_SEED\.map/);
assert.match(ui, /بازکردن \/ چاپ A5/);
assert.match(page, /row\.kind === "repair_request"/);
assert.doesNotMatch(page, /نام دلخواه برای جست‌وجو|ایستگاه پمپاژ زیرزمینی — طرح انتقال آب زاینده‌رود به کاشان/);
assert.match(page, /repair-request-requester-signature/);
assert.match(css, /repair-request-header \.print-head \{ grid-template-columns: 1fr 1fr 1fr/);
assert.match(css, /repair-request-requester-signature > span:first-child \{ grid-column: 1 \/ -1; white-space: nowrap; \}/);
assert.match(css, /@page repairFormLandscape\s*\{\s*size: A5 landscape/);
assert.match(action, /makeRepairRequest\(p, op\.day\)/);
assert.match(action, /case "repair\.status"/);
assert.match(route, /kind\s*=.*searchParams\.get\("kind"/);
assert.match(route, /repairStatus/);
console.log('PASS | repair request form validation, A5 landscape HTML, HTML escaping, blank maintenance section, repair-form search retained and topbar search removed');
