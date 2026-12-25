"use client";

import type { OutboxEvent } from "@/lib/offline-outbox";

export default function SyncConflictReview({ events, onRetry, onDiscard }: {
  events: OutboxEvent[];
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
}) {
  if (!events.length) return <div className="empty">موردی برای بررسی وجود ندارد.</div>;
  return <div>
    <div className="note warn-note">این ثبت‌ها روی سیستم دوم نگه داشته شده‌اند، اما سیستم اصلی آن‌ها را نپذیرفته است. تا انتخاب شما خودکار دوباره ارسال نمی‌شوند و دادهٔ محلی حذف نشده است.</div>
    {events.map((event) => <section key={event.id} className="panel" style={{ marginTop: 10 }}>
      <div className="panel-title">{event.action} — شیفت {event.shiftKey} — {new Date(event.createdAt).toLocaleString("fa-IR")}</div>
      <p className="small" role="alert">{event.lastError || "علت ردشدن ثبت نامشخص است؛ وضعیت سیستم اصلی را بررسی کنید."}</p>
      <div className="row"><button type="button" className="btn tiny" onClick={() => onRetry(event.id)}>تلاش دوباره</button><button type="button" className="btn tiny danger" onClick={() => onDiscard(event.id)}>برداشتن از صف</button></div>
    </section>)}
  </div>;
}
