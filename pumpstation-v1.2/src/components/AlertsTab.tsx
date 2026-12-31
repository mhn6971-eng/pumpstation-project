"use client";

import { useEffect, useRef, useState } from "react";
import type { AlertView } from "@/lib/types";
import { pumpTagOf } from "@/lib/domain";
import { useApp } from "./context";
import MotorDetail from "./MotorDetail";
import PeerChatBox from "./PeerChatBox";
import { Icon, Panel } from "./ui";

type HistoryPage = { rows: AlertView[]; nextBefore: number | null };

type ReconcileCollection = { collection: string; localCount: number; peerCount: number; equal: boolean };
type ReconcileResult = {
  ok: boolean;
  verdict?: string;
  repaired?: boolean;
  code?: string;
  error?: string;
  peerVersion?: string;
  localVersion?: string;
  received?: Record<string, number>;
  sent?: Record<string, number>;
  collections?: ReconcileCollection[];
  verifyError?: string;
};

const RECONCILE_LABELS: Record<string, string> = {
  shifts: "شیفت‌ها و اعضا",
  settings: "تنظیمات مشترک",
  equipment: "تجهیزات",
  motors: "موتورها",
  motorStateLogs: "سوابق روشن/خاموش موتور",
  processReadings: "خوانده‌های فرایندی",
  dailyTotals: "جمع‌های روزانه",
  motorReadings: "خوانده‌های موتور",
  operatorNotes: "یادداشت اپراتور",
  alerts: "هشدارها",
  motorServices: "سرویس موتور",
  meggerTests: "تست‌های مگر",
  oilChanges: "تعویض روغن‌ها",
  equipmentReports: "گزارش‌های خرابی تجهیزات",
  pmTemplates: "قالب‌های PM",
  pmRecords: "سوابق PM",
  problems: "مشکلات ثبت‌شده",
  reports: "گزارش‌ها",
};

function sumCounts(counts?: Record<string, number>): number {
  return counts ? Object.values(counts).reduce((acc, n) => acc + n, 0) : 0;
}

export default function AlertsTab() {
  const { state, act, busy, toast, openModal, refresh } = useApp();
  const [view, setView] = useState<"active" | "history">("active");
  const [severityFilter, setSeverityFilter] = useState<"all" | "critical" | "warning" | "periodic" | "unseen">("all");
  const [shelvingId, setShelvingId] = useState<number | null>(null);
  const [shelveHours, setShelveHours] = useState(2);
  const [shelveReason, setShelveReason] = useState("");
  const [q, setQ] = useState("");
  const [history, setHistory] = useState<AlertView[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const [remote, setRemote] = useState<{ status: "unknown" | "recent" | "stale"; ageSeconds: number | null }>({ status: "unknown", ageSeconds: null });
  const [secondBrowser, setSecondBrowser] = useState(false);
  const [peerAddresses, setPeerAddresses] = useState({ system1Address: state.settings.system1Address, system2Address: state.settings.system2Address });
  const [peerStatus, setPeerStatus] = useState<{ status: string; target?: string; role?: string; serverVersion?: string; sessionReady?: boolean; updateAvailable?: boolean; peerUpdateAttempt?: { version: string; at: number; failed: boolean } | null }>({ status: "unknown" });
  const [peerChecking, setPeerChecking] = useState(false);
  const [applyingPeerUpdate, setApplyingPeerUpdate] = useState(false);
  const [localInfo, setLocalInfo] = useState<{ role: "primary" | "secondary"; httpsPort: number; ips: string[]; addresses: string[] } | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredPeers, setDiscoveredPeers] = useState<{ origin: string; ip: string; port: number; version: string; matchesVersion: boolean }[]>([]);
  const [quickIp, setQuickIp] = useState("");
  const [pairing, setPairing] = useState(false);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<ReconcileResult | null>(null);
  const [reconcileError, setReconcileError] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => {
      setPeerAddresses({ system1Address: state.settings.system1Address, system2Address: state.settings.system2Address });
    }, 0);
    return () => window.clearTimeout(t);
  }, [state.settings.system1Address, state.settings.system2Address]);
  useEffect(() => {
    let alive = true;
    fetch("/api/sync/local-info", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.ok) setLocalInfo(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  async function checkPeer() {
    setPeerChecking(true);
    try {
      const response = await fetch("/api/sync/status", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(6000) });
      const result = await response.json() as { status: string; target?: string; role?: string; serverVersion?: string; sessionReady?: boolean; updateAvailable?: boolean };
      setPeerStatus(result);
      if (result.status === "connected") {
        toast(`ارتباط ${result.role === "secondary" ? "سیستم اصلی" : "سیستم دوم"} برقرار است: ${result.target ?? ""}`);
        if (result.sessionReady) window.dispatchEvent(new Event("ps-sync-trigger"));
      }
      else if (result.status === "version_mismatch") toast(`IP در دسترس است اما نسخه‌ها یکسان نیستند (${result.serverVersion ?? "نامشخص"})`, "error");
      else toast(result.status === "not_configured" ? "IP سیستم مقابل هنوز تنظیم نشده است" : result.status === "insecure_target" ? "نشانی معتبر نیست؛ IP خصوصی و HTTPS را وارد کنید" : "پاسخی از سیستم مقابل دریافت نشد؛ برنامهٔ سیستم مقابل باید باز باشد", "error");
    } catch {
      setPeerStatus({ status: "disconnected" });
      toast("آزمون اتصال ناموفق بود؛ دوباره بررسی کنید", "error");
    } finally { setPeerChecking(false); }
  }
  async function discoverPeers() {
    setDiscovering(true);
    try {
      const response = await fetch("/api/sync/discover", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(20000) });
      const result = await response.json() as { ok?: boolean; error?: string; peers?: typeof discoveredPeers };
      if (!response.ok || !result.ok) {
        toast(result.error ?? "جستجوی شبکه ناموفق بود", "error");
        return;
      }
      setDiscoveredPeers(result.peers ?? []);
      if (!(result.peers?.length)) toast("سیستم دیگری در شبکهٔ محلی پیدا نشد؛ مطمئن شوید برنامهٔ سیستم ۱ باز است", "error");
      else toast(`${result.peers.length} سیستم در شبکهٔ محلی پیدا شد`);
    } catch {
      toast("جستجوی شبکه ناموفق بود", "error");
    } finally { setDiscovering(false); }
  }
  async function pairWithAddress(address: string) {
    setPairing(true);
    try {
      const response = await fetch("/api/sync/pair", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
        signal: AbortSignal.timeout(12000),
      });
      const result = await response.json() as { ok?: boolean; error?: string; origin?: string; matchesVersion?: boolean };
      if (!response.ok || !result.ok) {
        toast(result.error ?? "اتصال و جفت‌سازی ناموفق بود", "error");
        return;
      }
      toast(result.matchesVersion ? `اتصال امن به ${result.origin} ذخیره و تأیید شد` : `به ${result.origin} متصل شد، اما نسخهٔ دو سیستم متفاوت است`, result.matchesVersion ? "ok" : "error");
      await refresh();
      await checkPeer();
    } catch {
      toast("خطا در برقراری اتصال خودکار", "error");
    } finally { setPairing(false); }
  }
  async function applyPeerUpdateNow() {
    setApplyingPeerUpdate(true);
    try {
      const response = await fetch("/api/sync/update/apply", {
        method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: true }), signal: AbortSignal.timeout(180_000),
      });
      const data = await response.json().catch(() => null) as { ok?: boolean; outcome?: string; version?: string; error?: string } | null;
      if (!response.ok || !data?.ok) toast(data?.error ?? "دریافت بروزرسانی از سیستم مقابل ناموفق بود", "error");
      else if (data.outcome === "restarting") toast(`نسخهٔ ${data.version} دریافت شد؛ سامانه در حال بروزرسانی و راه‌اندازی مجدد است…`);
      else if (data.outcome === "staged") toast(`نسخهٔ ${data.version} دریافت و بررسی شد (اعمال خودکار در این محیط فعال نیست).`);
      else if (data.outcome === "up-to-date") toast("سیستم مقابل نسخهٔ جدیدتری ندارد");
      else if (data.outcome === "deferred") toast("بروزرسانی جدید به‌تازگی ناموفق بوده است؛ کمی بعد دوباره تلاش می‌شود");
      else if (data.outcome === "busy") toast("یک بروزرسانی در حال انجام است");
      else toast("وضعیت بروزرسانی بررسی شد");
    } catch {
      toast("دریافت بروزرسانی از سیستم مقابل ناموفق بود", "error");
    } finally { setApplyingPeerUpdate(false); }
  }
  async function runFullReconcile() {
    setReconcileBusy(true);
    setReconcileResult(null);
    setReconcileError("");
    try {
      const response = await fetch("/api/sync/reconcile", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(600_000) });
      const data = await response.json().catch(() => null) as ReconcileResult | null;
      if (!data) throw new Error("empty response");
      setReconcileResult(data);
      if (!response.ok || !data.ok) {
        const message = data.error ?? "بررسی کامل و یکسان‌سازی ناموفق بود";
        setReconcileError(message);
        toast(message, "error");
        return;
      }
      if (data.verdict === "in_sync") {
        toast(data.repaired ? "یکسان‌سازی کامل انجام شد؛ همهٔ موارد دو سیستم یکسان‌اند" : "همهٔ موارد دو سیستم از قبل یکسان بودند");
      } else if (data.verdict === "residual_diffs") {
        toast("یکسان‌سازی انجام شد اما هنوز در بعضی مجموعه‌ها اختلاف باقی است؛ جدول نتیجه را ببینید و دوباره بررسی کنید", "error");
      } else {
        toast("داده‌های دو سیستم ردوبدل شد اما راستی‌آزمایی نهایی ناموفق بود؛ دوباره بررسی کامل را بزنید", "error");
      }
      await refresh();
      void checkPeer();
    } catch {
      const message = "بررسی کامل و یکسان‌سازی تمام نشد؛ شبکه و باز بودن برنامهٔ سیستم مقابل را بررسی کنید و دوباره تلاش کنید";
      setReconcileError(message);
      toast(message, "error");
    } finally { setReconcileBusy(false); }
  }
  async function savePeerAddresses() {
    const ok = await act("admin.settings", { settings: peerAddresses });
    if (!ok) return;
    const peerTarget = (localInfo?.role === "secondary" ? peerAddresses.system1Address : peerAddresses.system2Address).trim();
    if (peerTarget) {
      await pairWithAddress(peerTarget);
    } else {
      toast("نشانی سیستم‌های ۱ و ۲ ذخیره شد");
      await refresh();
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    async function poll() {
      try {
        const r = await fetch("/api/remote-browser", { cache: "no-store", signal: controller.signal });
        if (!r.ok) throw new Error("status unavailable");
        const data = await r.json() as { status: "unknown" | "recent" | "stale"; ageSeconds: number | null };
        if (!controller.signal.aborted) setRemote(data);
      } catch { if (!controller.signal.aborted) setRemote({ status: "unknown", ageSeconds: null }); }
    }
    const initTimer = window.setTimeout(() => {
      try { setSecondBrowser(localStorage.getItem("ps_second_room_browser") === "1"); } catch { /* unavailable storage */ }
      void poll();
    }, 0);
    const timer = window.setInterval(() => { void poll(); }, 15000);
    return () => { window.clearTimeout(initTimer); controller.abort(); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    generation.current += 1;
    if (view !== "history") {
      const resetTimer = window.setTimeout(() => { setLoading(false); setError(""); }, 0);
      return () => window.clearTimeout(resetTimer);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError(""); setHistory([]); setNextBefore(null);
      try {
        const res = await fetch(`/api/alerts/history?q=${encodeURIComponent(q)}`, { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error("دریافت تاریخچهٔ هشدار ناموفق بود");
        const page = await res.json() as HistoryPage;
        if (!controller.signal.aborted) { setHistory(page.rows); setNextBefore(page.nextBefore); }
      } catch {
        if (!controller.signal.aborted) setError("دریافت تاریخچهٔ هشدار ناموفق بود؛ اتصال را بررسی کنید.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [view, q, revision]);

  async function more() {
    if (!nextBefore || loading) return;
    const cursor = nextBefore;
    const search = q;
    const currentGeneration = generation.current;
    setLoading(true); setError("");
    try {
      const res = await fetch(`/api/alerts/history?before=${cursor}&q=${encodeURIComponent(search)}`, { cache: "no-store" });
      if (!res.ok) throw new Error("history failed");
      const page = await res.json() as HistoryPage;
      // Ignore a result from an earlier search/view.
      if (currentGeneration === generation.current) {
        setHistory((old) => [...old, ...page.rows]); setNextBefore(page.nextBefore);
      }
    } catch { if (currentGeneration === generation.current) setError("دریافت صفحهٔ بعد ناموفق بود؛ دوباره تلاش کنید."); }
    finally { if (currentGeneration === generation.current) setLoading(false); }
  }
  const baseRows = view === "history" ? history : state.alerts
    .filter((a) => !a.actedAt && !a.resolvedAt)
    .filter((a) => {
      if (severityFilter === "critical") return a.severity === "critical";
      if (severityFilter === "warning") return a.severity === "warning";
      if (severityFilter === "periodic") return a.param === "MEGGER_DUE" || a.param === "VIB_DUE";
      if (severityFilter === "unseen") return !a.seenAt;
      return true;
    });
  const rows = baseRows.filter((a) => (q ? a.message.includes(q) || a.tag.toLowerCase().includes(q.toLowerCase()) || a.day.includes(q) : true));
  const shelvedAlerts = state.shelvedAlerts ?? [];
  async function ack(id: number, kind: "seen" | "acted") {
    if (await act("alert.ack", { id, kind }) && view === "history") setRevision((n) => n + 1);
  }
  async function ackBatch(kind: "seen" | "acted") {
    const targets = rows.filter((a) => (kind === "seen" ? !a.seenAt : !a.actedAt)).map((a) => a.id);
    if (!targets.length) return;
    if (kind === "acted" && !window.confirm(`همهٔ ${targets.length} هشدار فیلترشده به حالت «اقدام کردم» تغییر یابد؟`)) return;
    await act("alert.ackBatch", { ids: targets, kind });
  }
  async function confirmShelve(id: number) {
    const ok = await act("alert.shelve", { id, hours: shelveHours, reason: shelveReason.trim() });
    if (ok) {
      setShelvingId(null);
      setShelveReason("");
      setShelveHours(2);
    }
  }
  return (
    <div className="grid">
      <div className="kpi-grid">
        <div className="kpi"><div className="v" style={{ color: "var(--red)" }}>{state.alerts.filter((a) => !a.actedAt && !a.resolvedAt && a.severity === "critical").length}</div><div className="l">بحرانی فعال (تا ۲۰۰ مورد)</div></div>
        <div className="kpi"><div className="v" style={{ color: "var(--amber)" }}>{state.alerts.filter((a) => !a.actedAt && !a.resolvedAt && a.severity === "warning").length}</div><div className="l">هشدار فعال (تا ۲۰۰ مورد)</div></div>
        <div className="kpi"><div className="v">{state.counts.alerts}</div><div className="l">کل هشدارهای ثبت‌شده</div></div>
      </div>
      <PeerChatBox secondRoomBrowser={secondBrowser} />
      <Panel title="اتصال برنامهٔ سیستم ۱ و سیستم ۲" icon="wave" hint="جستجو، جفت‌سازی و همگام‌سازی خودکار دو سیستم در شبکهٔ محلی">
        <div className="row" style={{ gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          <span className="chip" role="status" aria-live="polite">
            <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "50%", background: peerStatus.status === "connected" ? "#16a34a" : peerStatus.status === "unknown" || peerStatus.status === "not_configured" ? "#94a3b8" : "#dc2626", boxShadow: peerStatus.status === "connected" ? "0 0 0 4px rgba(22,163,74,.16)" : "none" }} />
            {peerStatus.status === "connected" ? `اتصال برقرار — ${peerStatus.role === "secondary" ? "سیستم ۱ اصلی" : "سیستم ۲"}` : peerStatus.status === "version_mismatch" ? "IP پاسخ می‌دهد؛ نسخه‌ها متفاوت است" : peerStatus.status === "disconnected" ? "اتصال برقرار نیست" : peerStatus.status === "not_configured" ? "IP سیستم مقابل تنظیم نشده" : peerStatus.status === "insecure_target" ? "نشانی ناامن یا نامعتبر" : "وضعیت هنوز بررسی نشده"}
          </span>
          {peerStatus.target && <span className="chip muted mono" dir="ltr">{peerStatus.target}</span>}
          <button type="button" className="btn tiny" disabled={peerChecking} onClick={() => void checkPeer()}><Icon name="refresh" size={13} /> {peerChecking ? "در حال بررسی…" : "به‌روزرسانی اتصال"}</button>
          {localInfo && (
            <button type="button" className="btn tiny green" onClick={() => window.dispatchEvent(new Event("ps-sync-trigger"))}>همگام‌سازی الان</button>
          )}
          {peerStatus.updateAvailable && (
            <>
              <span className="chip" style={{ background: "rgba(255,180,0,0.2)", color: "#ffd479" }}>نسخهٔ {peerStatus.serverVersion} روی سیستم مقابل آماده است</span>
              {state.me.role === "admin" && <button type="button" className="btn tiny green" disabled={applyingPeerUpdate} onClick={() => void applyPeerUpdateNow()}>{applyingPeerUpdate ? "در حال دریافت…" : "دریافت و بروزرسانی از سیستم مقابل"}</button>}
              {peerStatus.peerUpdateAttempt?.failed && <span className="chip" style={{ background: "rgba(255,180,0,0.2)", color: "#ffd479" }}>آخرین تلاش خودکار آپدیت ناموفق بود؛ برنامه خودش دوباره تلاش می‌کند — اگر ادامه داشت، از دکمهٔ دریافت و بروزرسانی استفاده کنید</span>}
            </>
          )}
        </div>
        {localInfo && localInfo.ips.length > 0 && (
          <div className="note" style={{ marginBottom: 10 }}>
            <b>آدرس این سیستم ({localInfo.role === "primary" ? "سیستم ۱ — اصلی" : "سیستم ۲"}) در شبکهٔ داخلی:</b>{" "}
            <span className="mono" dir="ltr">{localInfo.ips.map((ip) => `${ip}:${localInfo.httpsPort}`).join(" , ")}</span>
            {localInfo.role === "primary" && <span className="small muted"> — کافی است همین IP را در سیستم ۲ وارد کنید یا روی سیستم ۲ دکمهٔ «جستجوی خودکار» را بزنید.</span>}
          </div>
        )}
        {state.me.role === "admin" && localInfo && (
          <div className="note" style={{ marginBottom: 10 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" className="btn primary" disabled={discovering || pairing} onClick={() => void discoverPeers()}>
                {discovering ? "در حال جستجو در شبکه…" : localInfo.role === "secondary" ? "جستجوی خودکار سیستم ۱ در شبکه" : "جستجوی خودکار سیستم ۲ در شبکه"}
              </button>
              <input className="input mono" dir="ltr" style={{ maxWidth: 220 }} placeholder={localInfo.role === "secondary" ? "IP سیستم ۱ (مثلاً 192.168.1.10)" : "IP سیستم ۲ (مثلاً 192.168.1.11)"} value={quickIp} onChange={(e) => setQuickIp(e.target.value)} />
              <button type="button" className="btn" disabled={pairing || !quickIp.trim()} onClick={() => void pairWithAddress(quickIp)}>
                {pairing ? "در حال اتصال…" : "اتصال سریع با IP"}
              </button>
            </div>
            {discoveredPeers.length > 0 && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                {discoveredPeers.map((peer) => (
                  <div key={peer.origin} className="chip" style={{ gap: 8, padding: "6px 10px" }}>
                    <span className="mono" dir="ltr">{peer.ip}:{peer.port}</span>
                    <span className="small">نسخه {peer.version}</span>
                    <button type="button" className="btn tiny primary" disabled={pairing} onClick={() => void pairWithAddress(peer.origin)}>اتصال خودکار</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="form-grid">
          <div className="field"><label htmlFor="peer-system1">IP سیستم ۱ — اصلی</label><input id="peer-system1" className="input mono" dir="ltr" placeholder="https://192.168.1.10:3443" value={peerAddresses.system1Address} disabled={state.me.role !== "admin"} onChange={(e) => setPeerAddresses((old) => ({ ...old, system1Address: e.target.value }))} /></div>
          <div className="field"><label htmlFor="peer-system2">IP سیستم ۲</label><input id="peer-system2" className="input mono" dir="ltr" placeholder="https://192.168.1.11:3443" value={peerAddresses.system2Address} disabled={state.me.role !== "admin"} onChange={(e) => setPeerAddresses((old) => ({ ...old, system2Address: e.target.value }))} /></div>
        </div>
        <div className="row" style={{ justifyContent: "space-between", marginTop: 8 }}>
          <span className="small muted">ثبت‌های هر سیستم به‌صورت خودکار روی سیستم مقابل هم ذخیره می‌شوند و هنگام قطع شبکه در صف امن می‌مانند تا پس از اتصال خودکار همگام شوند.</span>
          {state.me.role === "admin" && <button type="button" className="btn primary" disabled={busy} onClick={() => void savePeerAddresses()}>ذخیرهٔ دستی IPها</button>}
        </div>
        {state.me.role === "admin" ? (
          <div className="note" style={{ marginTop: 10 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" className="btn primary" disabled={reconcileBusy} onClick={() => void runFullReconcile()}>
                <Icon name="refresh" size={13} /> {reconcileBusy ? "در حال بررسی و یکسان‌سازی همهٔ موارد… (ممکن است چند دقیقه طول بکشد)" : "بررسی کامل و یکسان‌سازی همهٔ موارد"}
              </button>
              <span className="small muted">تعداد و هش رمزنگاری‌شدهٔ همهٔ ۱۸ مجموعهٔ دادهٔ دو سیستم (همهٔ تاریخچه) را مقایسه می‌کند؛ اگر اختلافی باشد، موارد گمشده را دوطرفه می‌فرستد و در پایان دوباره راستی‌آزمایی می‌کند. برای شروع، اتصال امن این سیستم باید برقرار باشد.</span>
            </div>
            {reconcileError && <div className="note warn-note" style={{ marginTop: 8 }}>{reconcileError}</div>}
            {reconcileResult?.ok && reconcileResult.collections && (
              <div style={{ marginTop: 10 }}>
                <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  {reconcileResult.verdict === "in_sync" ? (
                    <b style={{ color: "var(--green, #2e7d32)" }}>نتیجه: همهٔ موارد دو سیستم یکسان‌اند</b>
                  ) : reconcileResult.verdict === "residual_diffs" ? (
                    <b style={{ color: "var(--red)" }}>نتیجه: یکسان‌سازی انجام شد ولی هنوز اختلاف باقی است — دوباره بررسی کنید</b>
                  ) : (
                    <b style={{ color: "var(--amber)" }}>نتیجه: داده‌ها دوطرفه ردوبدل شد؛ راستی‌آزمایی نهایی ممکن نشد — دوباره بررسی کنید</b>
                  )}
                  <span className="chip muted">این سیستم: {reconcileResult.localVersion ?? "—"}</span>
                  <span className="chip muted">سیستم مقابل: {reconcileResult.peerVersion ?? "—"}</span>
                  {reconcileResult.repaired && (
                    <>
                      <span className="chip accent">دریافت از سیستم مقابل: {sumCounts(reconcileResult.received)} رکورد</span>
                      <span className="chip accent">ارسال به سیستم مقابل: {sumCounts(reconcileResult.sent)} رکورد</span>
                    </>
                  )}
                </div>
                {reconcileResult.verifyError && <div className="note warn-note" style={{ marginTop: 8 }}>{reconcileResult.verifyError}</div>}
                <div className="table-wrap" style={{ marginTop: 8, maxHeight: 240 }}>
                  <table className="data">
                    <thead>
                      <tr><th>مجموعه</th><th>این سیستم</th><th>سیستم مقابل</th><th>وضعیت</th></tr>
                    </thead>
                    <tbody>
                      {reconcileResult.collections.map((c) => (
                        <tr key={c.collection}>
                          <td>{RECONCILE_LABELS[c.collection] ?? c.collection}</td>
                          <td>{c.localCount.toLocaleString("fa-IR")}</td>
                          <td>{c.peerCount.toLocaleString("fa-IR")}</td>
                          <td>{c.equal ? <span style={{ color: "var(--green, #2e7d32)" }}>یکسان</span> : <b style={{ color: "var(--red)" }}>متفاوت</b>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="tiny muted" style={{ marginTop: 10 }}>بررسی کامل و یکسان‌سازی همهٔ موارد با حساب مدیر انجام می‌شود؛ صف همگام‌سازی و اتصال امن در بالای برنامه مشخص است.</div>
        )}
        {state.me.role === "admin" && (
          <label className="small" style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 10 }}>
            <input type="checkbox" checked={state.settings.peerAutoUpdate !== false} onChange={(e) => { const checked = e.target.checked; void act("admin.settings", { settings: { peerAutoUpdate: checked } }); }} />
            <span>بروزرسانی خودکار برنامه از سیستم مقابل: وقتی سیستم مقابل نسخهٔ جدیدتری دارد، این سیستم بستهٔ بروزرسانی را می‌گیرد، بررسی می‌کند و خودش را بروز می‌کند.</span>
          </label>
        )}
        {state.me.role !== "admin" && <div className="tiny muted" style={{ marginTop: 6 }}>برای ویرایش یا جفت‌سازی IPها با حساب مدیر وارد شوید.</div>}
      </Panel>
      <Panel title="سیستم اتاق کنترل پایین" icon="database" hint="پایش فعالیت مرورگر دستگاه دوم">
        <div className="note"><b>وضعیت مرورگر معرفی‌شده: {remote.status === "recent" ? "ارتباط اخیر" : remote.status === "stale" ? "پیام اخیر دریافت نشده" : "نامشخص"}</b>{remote.ageSeconds !== null ? ` — آخرین پیام حدود ${remote.ageSeconds} ثانیه پیش` : ""}. این فقط فعالیت مرورگر معرفی‌شده است؛ قطع قطعی رایانه، اتصال PLC یا موفقیت ثبت اطلاعات را اثبات نمی‌کند. با راه‌اندازی مجدد سرور وضعیت نامشخص می‌شود.</div>
        <label className="small"><input type="checkbox" checked={secondBrowser} onChange={(e) => { const enabled = e.target.checked; try { if (enabled) localStorage.setItem("ps_second_room_browser", "1"); else localStorage.removeItem("ps_second_room_browser"); setSecondBrowser(enabled); window.dispatchEvent(new Event("ps-second-room-change")); } catch { /* do not claim activation */ } }} /> این مرورگر، مرورگر اتاق کنترل دوم است</label>
        <p className="small">این گزینه را فقط در مرورگر اتاق دوم، پس از ورود و اتصال امن به سرور اصلی فعال کنید. با بستن صفحه یا پایان نشست، پیام متوقف می‌شود. اتصال واقعی دو رایانه و تنظیم شبکه باید جداگانه آزموده شود.</p>
      </Panel>
      <Panel title="هشدارها و آلارم‌ها" icon="alert" hint="تاریخچه شامل موارد برطرف‌شده و اقدام‌شده است؛ هر صفحه ۱۰۰ مورد">
        <div className="row" style={{ marginBottom: 10, justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button type="button" className={`btn tiny ${view === "active" ? "active" : ""}`} onClick={() => setView("active")}>فعال</button>
            <button type="button" className={`btn tiny ${view === "history" ? "active" : ""}`} onClick={() => setView("history")}>تاریخچه</button>
            {view === "active" && (
              <>
                <span style={{ opacity: 0.35 }}>|</span>
                {([
                  ["all", "همه"],
                  ["critical", "بحرانی"],
                  ["warning", "هشدار"],
                  ["periodic", "مگر و لرزش"],
                  ["unseen", "دیده‌نشده"],
                ] as const).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className={`btn tiny ${severityFilter === k ? "primary" : "ghost"}`}
                    onClick={() => setSeverityFilter(k)}
                  >
                    {lbl}
                  </button>
                ))}
              </>
            )}
          </div>
          {view === "active" && rows.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn tiny"
                disabled={busy || !rows.some((r) => !r.seenAt)}
                onClick={() => void ackBatch("seen")}
              >
                دیدم همه ({rows.filter((r) => !r.seenAt).length})
              </button>
              <button
                type="button"
                className="btn tiny green"
                disabled={busy || !rows.some((r) => !r.actedAt)}
                onClick={() => void ackBatch("acted")}
              >
                اقدام کردم همه ({rows.filter((r) => !r.actedAt).length})
              </button>
            </div>
          )}
        </div>
        <div className="search-wrap" style={{ maxWidth: 360, marginBottom: 10 }}>
          <input style={{ background: "var(--panel)", color: "var(--text)", borderColor: "var(--line)" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجو بر اساس تگ، پیام یا تاریخ…" />
          <span className="search-icon" style={{ color: "var(--dim)" }}><Icon name="search" size={15} /></span>
        </div>
        {error && <div className="note" role="alert">{error}</div>}
        {loading && <div className="small muted">در حال دریافت…</div>}
        {!loading && !error && rows.length === 0 ? <div className="empty">موردی وجود ندارد.</div> : rows.length > 0 && (
          <div className="table-wrap" style={{ maxHeight: 600 }}>
            <table className="data">
              <thead><tr><th>زمان</th><th>تگ</th><th>پیام</th><th>مقدار</th><th>شدت</th><th>شیفت</th><th>وضعیت</th><th>دیدم</th><th>اقدام کردم</th>{view === "active" && <th>تعلیق (ISA-18.2)</th>}</tr></thead>
              <tbody>{rows.map((a) => {
                const isPeriodic = a.param === "MEGGER_DUE" || a.param === "VIB_DUE";
                const periodicTitle = a.param === "MEGGER_DUE" ? `پمپ ${pumpTagOf(a.tag)} — تست مگر` : `پمپ ${pumpTagOf(a.tag)} — پیگیری لرزش`;
                return (
                  <tr key={a.id}>
                    <td className="mono small">{a.at}</td>
                    <td className="mono" style={{ fontWeight: 700 }}>{isPeriodic ? pumpTagOf(a.tag) : a.tag}</td>
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: "space-between", alignItems: "center" }}>
                        <span>{a.message}</span>
                        {isPeriodic && !a.actedAt && !a.resolvedAt && (
                          <button type="button" className="btn tiny" disabled={busy} onClick={() => openModal(periodicTitle, <MotorDetail tag={a.tag} />, { wide: true })}>ثبت / پیگیری</button>
                        )}
                      </div>
                      {shelvingId === a.id && (
                        <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <select className="input" style={{ width: 95, padding: "4px 6px" }} value={shelveHours} onChange={(e) => setShelveHours(Number(e.target.value))}>
                            <option value={2}>۲ ساعت</option>
                            <option value={8}>۸ ساعت</option>
                            <option value={24}>۲۴ ساعت</option>
                          </select>
                          <input
                            className="input"
                            style={{ flex: 1, minWidth: 160, padding: "4px 8px" }}
                            placeholder="دلیل تعلیق (مثلاً در دست تعمیر)…"
                            value={shelveReason}
                            onChange={(e) => setShelveReason(e.target.value)}
                          />
                          <button type="button" className="btn tiny primary" disabled={busy || shelveReason.trim().length < 3} onClick={() => void confirmShelve(a.id)}>ثبت تعلیق</button>
                          <button type="button" className="btn tiny ghost" onClick={() => { setShelvingId(null); setShelveReason(""); }}>انصراف</button>
                        </div>
                      )}
                    </td>
                    <td className="mono">{isPeriodic ? "—" : a.value}</td>
                    <td>{a.severity === "critical" ? <span className="chip danger">بحرانی</span> : <span className="chip warn">هشدار</span>}</td><td>{a.shiftKey}</td>
                    <td className="small">{a.resolvedAt ? `برطرف‌شده: ${a.resolvedAt}` : a.actedAt ? "اقدام‌شده" : "فعال"}</td>
                    <td className="small">{a.seenAt ? `${a.seenAt} — ${a.seenShift || ""}` : <button type="button" className="btn tiny" disabled={busy} onClick={() => ack(a.id, "seen")}>دیدم</button>}</td>
                    <td className="small">{a.actedAt ? `${a.actedAt} — ${a.actedShift || ""}` : <button type="button" className="btn tiny green" disabled={busy} onClick={() => ack(a.id, "acted")}>اقدام کردم</button>}</td>
                    {view === "active" && (
                      <td className="small">
                        <button type="button" className="btn tiny ghost" disabled={busy} onClick={() => { setShelvingId(shelvingId === a.id ? null : a.id); setShelveReason(""); }}>
                          تعلیق موقت
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
        {view === "history" && nextBefore !== null && <button type="button" className="btn" disabled={loading} onClick={more} style={{ marginTop: 10 }}>نمایش هشدارهای قدیمی‌تر</button>}
        {view === "active" && shelvedAlerts.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="panel-title" style={{ fontSize: 13, marginBottom: 6 }}>
              هشدارهای تعلیق‌شده موقت ({shelvedAlerts.length})
            </div>
            <div className="table-wrap" style={{ maxHeight: 240 }}>
              <table className="data">
                <thead><tr><th>تگ</th><th>پیام</th><th>تا ساعت</th><th>دلیل تعلیق</th><th>توسط</th><th>عملیات</th></tr></thead>
                <tbody>
                  {shelvedAlerts.map((s) => (
                    <tr key={s.id}>
                      <td className="mono"><b>{s.tag}</b></td>
                      <td>{s.message}</td>
                      <td className="mono tiny">{s.untilAt}</td>
                      <td>{s.reason}</td>
                      <td className="small">{s.by}</td>
                      <td>
                        <button type="button" className="btn tiny" disabled={busy} onClick={() => void act("alert.unshelve", { id: s.id })}>
                          لغو تعلیق
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
