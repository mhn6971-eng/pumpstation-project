"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "./ui";

type SendTarget =
  | { reportId: number }
  | { kind: "monthly_totals"; year: number; month: number };

export default function PrintBar({
  title,
  reportId,
  totalsMonth,
}: {
  title: string;
  reportId?: number;
  totalsMonth?: { year: number; month: number };
}) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "err" } | null>(null);

  async function sendReport() {
    if (sending) return;
    const payload: SendTarget | null = typeof reportId === "number"
      ? { reportId }
      : totalsMonth
        ? { kind: "monthly_totals", year: totalsMonth.year, month: totalsMonth.month }
        : null;
    if (!payload) return;
    setSending(true);
    setNotice(null);
    try {
      const response = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "report.send", payload }),
      });
      const data = await response.json() as { ok?: boolean; message?: string; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "ارسال فایل گزارش ناموفق بود");
      setNotice({ text: data.message ?? "فایل گزارش به کانال ارسال شد", tone: "ok" });
    } catch (cause) {
      setNotice({ text: cause instanceof Error ? cause.message : "ارسال فایل گزارش ناموفق بود", tone: "err" });
    } finally {
      setSending(false);
    }
  }

  const canSend = typeof reportId === "number" || Boolean(totalsMonth);

  return (
    <div className="report-toolbar no-print">
      <div className="row" style={{ gap: 8 }}>
        <Link className="btn" href="/">
          <Icon name="arrow" size={14} /> بازگشت به سامانه
        </Link>
        <span className="chip muted" style={{ maxWidth: "100%" }}>{title}</span>
      </div>
      <div className="row" style={{ gap: 8 }}>
        {notice && (
          <span className={`chip ${notice.tone === "ok" ? "live" : "warn"}`} role="status">
            {notice.text}
          </span>
        )}
        {canSend && (
          <button type="button" className="btn" disabled={sending} onClick={() => void sendReport()}>
            <Icon name="bolt" size={14} /> {sending ? "در حال ارسال…" : "ارسال فایل گزارش"}
          </button>
        )}
        <button type="button" className="btn primary" onClick={() => window.print()}>
          <Icon name="download" size={14} /> چاپ / ذخیره PDF
        </button>
      </div>
    </div>
  );
}
