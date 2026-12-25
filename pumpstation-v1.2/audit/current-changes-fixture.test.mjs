// DESTRUCTIVE: run only against an isolated disposable synthetic server.
import assert from 'node:assert/strict';
if (process.env.SYNTHETIC_ONLY !== 'yes') throw new Error('Synthetic-only consent required');
const base = 'http://127.0.0.1:3192';
const login = await fetch(`${base}/api/auth`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({key:'admin',pin:'9009'}) });
assert.equal(login.status, 200);
const cookie = login.headers.get('set-cookie').split(';')[0];
async function state() { const r = await fetch(`${base}/api/state`,{headers:{cookie}}); assert.equal(r.status,200); return r.json(); }
async function action(name,payload={},status=200) { const r=await fetch(`${base}/api/actions`,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({action:name,payload})}); const data=await r.json(); assert.equal(r.status,status, `${name}: ${JSON.stringify(data)}`); return data; }
const before = await state();
for (const tag of ['PIT-003','PIT-004']) {
  for (const value of [0,22,24,30]) await action('process.set',{tag,value});
  for (const value of [-1,31]) await action('process.set',{tag,value},400);
}
await action('process.set',{tag:'PIT-003',value:3}); // resolves the earlier critical alert
const unauthHistory = await fetch(`${base}/api/alerts/history`); assert.equal(unauthHistory.status,401);
const history = await fetch(`${base}/api/alerts/history?q=PIT-003`,{headers:{cookie}}).then(r=>r.json());
assert(history.rows.some(a=>a.tag==='PIT-003' && a.resolvedAt));
await action('admin.setpoints',{tag:'PIT-003',critMin:0,warnMin:1,warnMax:24,critMax:30});
await action('admin.setpoints',{tag:'PIT-003',critMin:0,warnMin:1,warnMax:24,critMax:31},400);
await action('admin.setpoints',{tag:'PIT-003',critMin:0,warnMin:25,warnMax:20,critMax:30},400);
const thresholds=(await state()).process.find(p=>p.tag==='PIT-003'); assert.equal(thresholds.warnMax,24); assert.equal(thresholds.critMax,30);
await action('process.set',{tag:'PIT-003',value:30});
const old = await action('report.create',{kind:'daily'});
await action('shift.temporaryMembers',{members:['اپراتور آزمایش یک','اپراتور آزمایش دو'],opDay:'1400/01/01',shiftKey:before.shift.key},400);
await action('shift.temporaryMembers',{members:['اپراتور آزمایش یک','اپراتور آزمایش دو'],opDay:before.now.operationalDay,shiftKey:before.shift.key});
const updated = await state();
assert.deepEqual(updated.shift.members,['اپراتور آزمایش یک','اپراتور آزمایش دو']);
assert.deepEqual(updated.roster.find(r=>r.key===updated.shift.key).members, before.roster.find(r=>r.key===updated.shift.key).members);
const fresh = await action('report.create',{kind:'daily'});
const report = await fetch(`${base}/report/${fresh.id}`,{headers:{cookie}}).then(r=>r.text());
assert(report.includes('اپراتور آزمایش یک')); assert(report.includes('ساعت ۰۶:۰۰')); assert(report.includes('گزارش دستی اپراتور')); assert(!report.includes('عیب‌ها و موارد نیازمند پیگیری'));
const oldReport = await fetch(`${base}/report/${old.id}`,{headers:{cookie}}).then(r=>r.text());
assert(!oldReport.includes('اپراتور آزمایش یک'));
await action('report.visibility',{id:fresh.id,hidden:true,reason:'گزارش آزمایشی اشتباه'});
const hidden = await state(); assert(!hidden.reports.some(r=>r.id===fresh.id)); assert(hidden.hiddenReports.some(r=>r.id===fresh.id));
assert.equal((await fetch(`${base}/report/${fresh.id}`,{headers:{cookie}})).status,200);
await action('report.send',{reportId:fresh.id},400);
await action('report.visibility',{id:fresh.id,hidden:false});
assert((await state()).reports.some(r=>r.id===fresh.id));
await action('equipment.save',{tag:'SYNTHETIC-TEST',name:'تجهیز آزمایشی',category:'ابزار دقیق'});
await action('motor.hours',{tag:'M-01',hours:100});
await action('motor.state',{tag:'M-01',state:'on'});
const final = await state(); assert(final.equipment.some(e=>e.tag==='SYNTHETIC-TEST')); assert(final.motors.find(m=>m.tag==='M-01').totalHours >= 100);
await action('motor.state',{tag:'M-01',state:'service',reason:'بازدید آزمایشی یاتاقان'});
const statusState=await state(); const statusReport=statusState.reports.find(r=>r.kind==='motor_state' && r.title.includes('M-01'));
assert(statusReport); const statusHtml=await fetch(`${base}/report/${statusReport.id}`,{headers:{cookie}}).then(r=>r.text()); assert(statusHtml.includes('بازدید آزمایشی یاتاقان'));
const serviceSaved=await action('motor.service',{tag:'M-01',hours:102,note:'سرویس آزمایشی',brush:{U1:5}});
const serviceState=await state(); const serviceRow=serviceState.motorServices.find(r=>r.reportId===serviceSaved.id); assert(serviceRow); assert(serviceState.reports.some(r=>r.id===serviceSaved.id && r.kind==='motor_service'));
await action('report.send',{reportId:serviceSaved.id});
const queuedState=await state(); assert(queuedState.queue.some(q=>q.reportId===serviceSaved.id && q.status==='pending'));
console.log('PASS: synthetic actions save status/service history, link to printable reports and queue service reports for Eitaa');
