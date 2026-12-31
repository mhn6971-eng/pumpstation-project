"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { AppState } from "@/lib/types";
import { countOutboxEvents, enqueueOutboxEvent, listOutboxEvents, markOutboxConflict, removeOutboxEvent, retryOutboxEvent, shouldQueueAction, shouldQueueCall, type OutboxEvent } from "@/lib/offline-outbox";
import { APP_NAME, APP_SUBTITLE } from "@/lib/domain";
import { AppCtx, useApp } from "./context";
import { Icon, Logo } from "./ui";
import Dashboard from "./Dashboard";
import AuxTab from "./AuxTab";
import RegistryTab from "./RegistryTab";
import PmTab from "./PmTab";
import ReportsHub from "./ReportsHub";
import WinccReportTab from "./WinccReportTab";
import AlertsTab from "./AlertsTab";
import SyncConflictReview from "./SyncConflictReview";
import ProblemsTab from "./ProblemsTab";
import AdminTab from "./AdminTab";
import ShiftCalendar from "./ShiftCalendar";
import { plannedShift } from "@/lib/shift-calendar";
import { playSmsChime, unlockChatAudio } from "@/lib/chat-sound";


/** صف قدیمی فقط برای بررسی محلی نگه داشته می‌شود؛ هرگز خودکار بازپخش نشود. */
type PendingAction = { key: string; action: string; payload: Record<string, unknown>; at: number; tries: number };
const QUEUE_KEY = "ps_pending_v1";
type QueueRead = { entries: PendingAction[]; problem: "corrupt" | "unavailable" | null };
type DeviceStatus = { status: "unknown" | "recent" | "stale" | "connected" | "disconnected" | "not_configured" | "insecure_target" | "version_mismatch"; ageSeconds?: number | null; target?: string; serverVersion?: string; sessionReady?: boolean; updateAvailable?: boolean };
function readQueue(): QueueRead {
  let raw: string | null;
  try { raw = localStorage.getItem(QUEUE_KEY); } catch { return { entries: [], problem: "unavailable" }; }
  if (raw === null) return { entries: [], problem: null };
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return { entries: [], problem: "corrupt" };
    const entries = list.filter((x): x is PendingAction => x && typeof x === "object" && typeof x.key === "string" && typeof x.action === "string");
    return { entries, problem: entries.length === list.length ? null : "corrupt" };
  } catch { return { entries: [], problem: "corrupt" }; }
}
class TransportOutcomeUnknown extends Error {
  constructor() { super("ارتباط قطع شد یا پاسخ خوانده نشد؛ نتیجهٔ ثبت نامشخص است. ابتدا وضعیت سرور را بررسی کنید و بعد در صورت نیاز دوباره ثبت کنید."); }
}

function uid() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type ModalEntry = { id: number; title: string; node: ReactNode; wide: boolean; sub?: string };
type PeerChatNotice = {
  id: string;
  fromSystem: 1 | 2;
  senderLabel: string;
  chatterName?: string;
  text: string;
  at: string;
  ms: number;
};

const TABS = [
  { key: "dashboard", label: "داشبورد" },
  { key: "aux", label: "پایش تجهیزات جانبی" },
  { key: "registry", label: "لیست تجهیزات" },
  { key: "pm", label: "نگهداشت (PM)" },
  { key: "reports", label: "گزارش‌ها" },
  { key: "wincc", label: "گزارش WinCC" },
  { key: "alerts", label: "هشدارها و آلارم‌ها" },
  { key: "problems", label: "گزارش مشکل" },
  { key: "admin", label: "ادمین" },
];

function tabFromUrl() {
  if (typeof window === "undefined") return "dashboard";
  const t = new URLSearchParams(window.location.search).get("tab");
  return t && TABS.some((x) => x.key === t) ? t : "dashboard";
}

export default function AppShell({ initial, nodeRole }: { initial: AppState; nodeRole: "primary" | "secondary" }) {
  const [state, setState] = useState<AppState>(initial);
  const [day, setDayState] = useState(initial.now.day);
  const [interval, setIntervalState] = useState(initial.now.intervalIndex);
  const lastOperationalDay = useRef(initial.now.operationalDay);
  const lastOperationalInterval = useRef(initial.intervals.find((slot) => slot.current)?.index ?? initial.now.intervalIndex);
  const [tab, setTab] = useState("dashboard");
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; message: string; kind: "ok" | "error" }[]>([]);
  const [stack, setStack] = useState<ModalEntry[]>([]);
  const [lastSync, setLastSync] = useState("");
  const [syncPending, setSyncPending] = useState(0);
  const [syncConflicts, setSyncConflicts] = useState<OutboxEvent[]>([]);
  const [syncStorageError, setSyncStorageError] = useState("");
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);
  const [mainPin, setMainPin] = useState("");
  const [mainTotp, setMainTotp] = useState("");
  const [mainNeedsTotp, setMainNeedsTotp] = useState(false);
  const [mainLoginBusy, setMainLoginBusy] = useState(false);
  const syncBusyRef = useRef(false);
  const lastMirrorAtRef = useRef(0);
  // زمان تلاش بعدی آپدیت خودکار peer برای هر نسخه؛ شکست، نسخه را برای همیشه نمی‌سوزاند (برخلاف Set قبلی که فقط یک تلاش در هر بار باز شدن صفحه داشت).
  const peerUpdateAttemptedRef = useRef<Map<string, number>>(new Map());
  const [secondSystem, setSecondSystem] = useState<DeviceStatus>({ status: "unknown", ageSeconds: null });
  const [connectionChecking, setConnectionChecking] = useState(false);
  const [unreadChat, setUnreadChat] = useState<{ count: number; latest: PeerChatNotice | null }>({ count: 0, latest: null });
  const chatInitializedRef = useRef(false);
  const lastSeenChatMsRef = useRef(0);
  const lastNotifiedChatMsRef = useRef(0);
  const latestChatMsRef = useRef(0);
  const tabRef = useRef(tab);
  useEffect(() => { tabRef.current = tab; }, [tab]);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { const saved = localStorage.getItem("ps_app_theme"); if (saved === "dark") setTheme("dark"); } catch { /* storage unavailable */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    document.body.classList.toggle("app-dark", theme === "dark");
    return () => document.body.classList.remove("app-dark");
  }, [theme]);
  // Load local outbox state (both nodes queue their own writes for bidirectional sync).
  useEffect(() => {
    let alive = true;
    const loadCount = () => {
      void Promise.all([countOutboxEvents(), listOutboxEvents()]).then(([count, events]) => {
        if (alive) { setSyncPending(count); setSyncConflicts(events.filter((event) => event.status === "conflict")); setSyncStorageError(""); }
      }).catch(() => { if (alive) setSyncStorageError("حافظهٔ صف همگام‌سازی در دسترس نیست؛ ثبت جدید متوقف می‌شود."); });
    };
    loadCount();
    window.addEventListener("ps-outbox-updated", loadCount);
    return () => { alive = false; window.removeEventListener("ps-outbox-updated", loadCount); };
  }, []);
  useEffect(() => {
    if (nodeRole !== "primary") return;
    const beat = () => {
      try { if (localStorage.getItem("ps_second_room_browser") === "1") void fetch("/api/remote-browser", { method: "POST", cache: "no-store" }).catch(() => {}); } catch { /* unavailable storage */ }
    };
    beat();
    const timer = window.setInterval(beat, 20000);
    window.addEventListener("ps-second-room-change", beat);
    return () => { window.clearInterval(timer); window.removeEventListener("ps-second-room-change", beat); };
  }, [nodeRole]);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const isAdmin = state.me.role === "admin";
  // همگام‌سازی سربرگ با URL تا دکمهٔ «بازگشت» مرورگر بین سربرگ‌ها/پنجره‌ها جابه‌جا شود، نه به صفحهٔ ورود
  useEffect(() => {
    const normalizeTab = (t: string) => {
      if ((t === "admin" || t === "wincc") && initial.me.role !== "admin") return "dashboard";
      return t;
    };
    const timer = window.setTimeout(() => setTab(normalizeTab(tabFromUrl())), 0);
    const onPop = () => {
      setStack((s) => (s.length ? s.slice(0, -1) : s));
      setTab(normalizeTab(tabFromUrl()));
    };
    window.addEventListener("popstate", onPop);
    return () => { window.clearTimeout(timer); window.removeEventListener("popstate", onPop); };
  }, [initial.me.role, nodeRole]);

  const goTab = useCallback((next: string) => {
    setTab(next);
    setStack([]);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.pushState({ psTab: next }, "", url.toString());
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const toast = useCallback((message: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const checkPrimaryConnection = useCallback(async () => {
    setConnectionChecking(true);
    try {
      const response = await fetch("/api/sync/status", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(6000) });
      const data = await response.json() as DeviceStatus;
      if (!response.ok) throw new Error("status unavailable");
      setSecondSystem(data);
      if (data.status === "connected") {
        if (data.sessionReady) {
          toast("اتصال امن برقرار است؛ ثبت‌های صف‌شده ارسال می‌شوند");
          window.dispatchEvent(new Event("ps-sync-trigger"));
        } else {
          toast("سیستم مقابل در دسترس است؛ برای همگام‌سازی PIN سیستم مقابل را تأیید کنید");
          setConnectDialogOpen(true);
        }
      }
      else if (data.status === "insecure_target") toast("نشانی سیستم مقابل باید HTTPS و IP خصوصی معتبر باشد", "error");
      else if (data.status === "version_mismatch") toast(`نسخهٔ دو سیستم یکسان نیست؛ نسخهٔ سیستم مقابل ${data.serverVersion ?? "نامشخص"} است`, "error");
      else if (data.status === "not_configured") toast("نشانی سیستم مقابل هنوز تنظیم نشده است", "error");
      else toast("ارتباط با سیستم مقابل برقرار نشد؛ فایروال را خاموش نکنید", "error");
    } catch {
      setSecondSystem({ status: "disconnected", ageSeconds: null });
      toast("بررسی اتصال ناموفق بود؛ اتصال امن سیستم مقابل را بررسی کنید", "error");
    } finally { setConnectionChecking(false); }
  }, [toast]);

  const etagRef = useRef<{ key: string; value: string } | null>(null);

  const refresh = useCallback(
    async (opts?: { day?: string; interval?: number }) => {
      const d = opts?.day ?? day;
      const i = opts?.interval ?? interval;
      const cacheKey = `${d}|${i}`;
      const headers: Record<string, string> = {};
      // اگر دادهٔ همین نما تغییری نکرده باشد، سرور ۳۰۴ می‌دهد و بدنه‌ای منتقل نمی‌شود
      if (etagRef.current && etagRef.current.key === cacheKey) headers["if-none-match"] = etagRef.current.value;
      let res: Response;
      try {
        res = await fetch(`/api/state?day=${encodeURIComponent(d)}&interval=${i}`, { cache: "no-store", headers, signal: AbortSignal.timeout(30000) });
      } catch {
        return toast("ارتباط با سرور برقرار نشد — دادهٔ همین صفحه نمایش داده می‌شود", "error");
      }
      if (res.status === 401) return void window.location.replace("/");
      if (res.status === 304) {
        setLastSync(new Date().toLocaleTimeString("fa-IR"));
        return;
      }
      if (!res.ok) return toast("دریافت وضعیت ناموفق بود", "error");
      const etag = res.headers.get("etag");
      if (etag) etagRef.current = { key: cacheKey, value: etag };
      setState((await res.json()) as AppState);
      setLastSync(new Date().toLocaleTimeString("fa-IR"));
    },
    [day, interval, toast],
  );

  const setDay = useCallback((next: string) => {
    const activeToday = next === state.now.operationalDay ? state.now.currentIntervalIndex : undefined;
    const nextInterval = activeToday ?? Math.min(interval, 3);
    setDayState(next);
    if (nextInterval !== interval) setIntervalState(nextInterval);
    void refresh({ day: next, interval: nextInterval });
  }, [interval, refresh, state]);
  const setInterval = useCallback((next: number) => { setIntervalState(next); void refresh({ day, interval: next }); }, [day, refresh]);

  const [pendingQueue, setPendingQueue] = useState<QueueRead>({ entries: [], problem: null });

  const postAction = useCallback(
    async (action: string, payload: Record<string, unknown>, key: string) => {
      let res: Response;
      try {
        res = await fetch("/api/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body: JSON.stringify({ action, payload }),
          signal: AbortSignal.timeout(action.startsWith("backup.bundle.") ? 10 * 60_000 : 30_000),
        });
      } catch { throw new TransportOutcomeUnknown(); }
      if (res.status === 401) {
        window.location.replace("/");
        throw new Error("unauthorized");
      }
      let data: { ok: boolean; error?: string; message?: string; id?: number };
      try { data = (await res.json()) as typeof data; }
      catch { throw new TransportOutcomeUnknown(); }
      if (!res.ok || !data.ok) throw new Error(data.error ?? "عملیات انجام نشد");
      return data;
    },
    [],
  );

  const stageForReplication = useCallback(async (action: string, payload: Record<string, unknown>, key: string) => {
    if (!shouldQueueAction(action)) return false;
    const count = await enqueueOutboxEvent({ id: key, action, payload, shiftKey: state.me.key, createdAt: Date.now() });
    setSyncPending(count);
    setSyncStorageError("");
    window.dispatchEvent(new Event("ps-outbox-updated"));
    return true;
  }, [state.me.key]);
  const discardStagedReplication = useCallback(async (key: string) => {
    try {
      const count = await removeOutboxEvent(key);
      setSyncPending(count);
      window.dispatchEvent(new Event("ps-outbox-updated"));
    } catch { setSyncStorageError("صف همگام‌سازی به‌روز نشد؛ وضعیت را پیش از خاموش‌کردن سیستم بررسی کنید."); }
  }, []);

  const call = useCallback(
    async (action: string, payload: Record<string, unknown> = {}) => {
      setBusy(true);
      const key = uid();
      let staged = false;
      try {
        if (shouldQueueCall(action)) staged = await stageForReplication(action, payload, key);
        return (await postAction(action, payload, key)) as unknown as Record<string, unknown>;
      } catch (error) {
        if (staged && !(error instanceof TransportOutcomeUnknown)) await discardStagedReplication(key);
        throw error;
      } finally {
        setBusy(false);
      }
    },
    [discardStagedReplication, postAction, stageForReplication],
  );

  const act = useCallback(
    async (action: string, payload: Record<string, unknown> = {}) => {
      setBusy(true);
      const key = uid();
      let staged = false;
      try {
        // Persist the encrypted event before the local write. If the response is
        // lost after commit, its stable idempotency key remains available to sync.
        staged = await stageForReplication(action, payload, key);
        const data = await postAction(action, payload, key);
        toast(data.message ?? "ثبت شد");
        channelRef.current?.postMessage("changed");
        await refresh();
        return data.id ?? true;
      } catch (error) {
        const message = error instanceof Error ? error.message : "خطای نامشخص";
        if (staged && !(error instanceof TransportOutcomeUnknown)) await discardStagedReplication(key);
        if (message === "unauthorized") return false;
        if (error instanceof TransportOutcomeUnknown) {
          toast(staged ? "نتیجهٔ ثبت نامشخص است؛ مورد برای بررسی و همگام‌سازی ایمن در صف باقی ماند." : error.message, "error");
        } else {
          toast(message, "error");
        }
        return false;
      } finally {
        setBusy(false);
      }
    },
    [discardStagedReplication, postAction, refresh, stageForReplication, toast],
  );

  const syncOutboxNow = useCallback(async () => {
    if (syncBusyRef.current || !navigator.onLine) return;
    syncBusyRef.current = true;
    let syncedTotal = 0;
    let conflictTotal = 0;
    try {
      for (let page = 0; page < 10; page += 1) {
        const pending = (await listOutboxEvents()).filter((event) => event.status !== "conflict" && event.shiftKey === state.me.key);
        if (!pending.length) break;
        const batch: Omit<OutboxEvent, "status" | "lastError">[] = [];
        let bytes = 24;
        for (const event of pending) {
          const clean = { id: event.id, action: event.action, payload: event.payload, shiftKey: event.shiftKey, createdAt: event.createdAt };
          const size = new TextEncoder().encode(JSON.stringify(clean)).byteLength + 1;
          if (batch.length >= 5 || bytes + size > 200_000) break;
          batch.push(clean);
          bytes += size;
        }
        if (!batch.length) {
          await markOutboxConflict(pending[0].id, "اندازهٔ ثبت از سقف امن بستهٔ همگام‌سازی بیشتر است؛ برای بررسی دستی نگه داشته شد.");
          conflictTotal += 1;
          continue;
        }
        const response = await fetch("/api/sync/push", {
          method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ events: batch }), signal: AbortSignal.timeout(45_000),
        });
        const result = await response.json() as { syncedIds?: string[]; conflicts?: { id: string; error: string }[]; retry?: boolean; needsConnect?: boolean };
        for (const id of result.syncedIds ?? []) { await removeOutboxEvent(id); syncedTotal += 1; }
        for (const conflict of result.conflicts ?? []) { await markOutboxConflict(conflict.id, conflict.error); conflictTotal += 1; }
        if (response.status === 401 || result.needsConnect) {
          setSecondSystem((current) => ({ ...current, sessionReady: false }));
          break;
        }
        if (!response.ok || result.retry || (!(result.syncedIds?.length) && !(result.conflicts?.length))) break;
      }
      const [count, events] = await Promise.all([countOutboxEvents(), listOutboxEvents()]);
      setSyncPending(count);
      setSyncConflicts(events.filter((event) => event.status === "conflict"));
      window.dispatchEvent(new Event("ps-outbox-updated"));
      if (syncedTotal) toast(`${syncedTotal} ثبت با شناسهٔ یکتا به سیستم مقابل رسید`);
      if (conflictTotal) toast(`${conflictTotal} ثبت برای بررسی تعارض نگه داشته شد؛ چیزی حذف نشد`, "error");
      // Bidirectional pull: fetch the peer node's latest records into this node,
      // independent of local outbox state (local conflicts never block peer data).
      if (syncedTotal > 0 || Date.now() - lastMirrorAtRef.current >= 10_000) {
        try {
          const mirrorRes = await fetch("/api/sync/mirror", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(25_000) });
          if (mirrorRes.ok) {
            lastMirrorAtRef.current = Date.now();
            await refresh();
          }
        } catch {
          // Transient mirror errors are retried automatically on next sync cycle.
        }
      }
    } catch {
      // Transport and response-unknown errors retain queued events for idempotent retry.
    } finally { syncBusyRef.current = false; }
  }, [refresh, state.me.key, toast]);

  const connectToPrimaryAccount = useCallback(async () => {
    if (!/^\d{4}$/.test(mainPin) || (mainTotp && !/^\d{6}$/.test(mainTotp))) {
      toast("PIN سیستم مقابل را چهاررقمی وارد کنید" + (mainNeedsTotp ? " و کد دوعاملی شش‌رقمی را هم وارد کنید" : ""), "error");
      return;
    }
    setMainLoginBusy(true);
    try {
      const response = await fetch("/api/sync/connect", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: mainPin, ...(mainTotp ? { totp: mainTotp } : {}) }) });
      const data = await response.json() as { ok?: boolean; error?: string; needsTotp?: boolean; persistent?: boolean };
      if (data.needsTotp) { setMainNeedsTotp(true); toast("کد دوعاملی سیستم مقابل را وارد کنید", "error"); return; }
      if (!response.ok || !data.ok) { toast(data.error ?? "ورود به سیستم مقابل ناموفق بود", "error"); return; }
      setConnectDialogOpen(false); setMainPin(""); setMainTotp(""); setMainNeedsTotp(false);
      setSecondSystem((current) => ({ ...current, status: "connected", sessionReady: true }));
      toast(data.persistent ? "نشست امن و ماندگار برقرار شد؛ همگام‌سازی شروع می‌شود" : "نشست امن برقرار شد، اما راز دستگاه ماندگار نیست؛ پس از راه‌اندازی مجدد دوباره باید متصل شوید", data.persistent ? "ok" : "error");
      await syncOutboxNow();
    } catch { toast("برقراری نشست امن ناموفق بود؛ PIN در دستگاه ذخیره نشده است", "error"); }
    finally { setMainLoginBusy(false); }
  }, [mainNeedsTotp, mainPin, mainTotp, syncOutboxNow, toast]);


  // Poll the exact configured HTTPS endpoint; once a main session exists, queued
  // actions are replayed automatically with their stable event IDs.
  useEffect(() => {
    let alive = true;
    const endpoint = "/api/sync/status";
    const poll = async () => {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error("status unavailable");
        const data = await response.json() as DeviceStatus;
        if (!alive) return;
        setSecondSystem(data);
        if (data.status === "connected" && data.sessionReady) void syncOutboxNow();
        if (data.updateAvailable && data.serverVersion) {
          // دانلود بسته با توکن جفت‌سازی ماشینی انجام می‌شود (بدون PIN)؛ همین تلاش در پس‌زمینهٔ سرور هم هست، این مسیر مرورگر برای وقتی است که برنامه باز است.
          // شکست موقت (شبکه/نشست/دانلود) با فاصلهٔ ۶۰ ثانیه دوباره امتحان می‌شود و
          // مهلت deferred سرور (۳۰ دقیقه پس از تلاش ناموفق) هم رعایت می‌شود؛ خطا هم نمایش داده می‌شود.
          const version = data.serverVersion;
          const nextAllowedAt = peerUpdateAttemptedRef.current.get(version) ?? 0;
          if (Date.now() >= nextAllowedAt) {
            peerUpdateAttemptedRef.current.set(version, Date.now() + 60_000);
            void (async () => {
              try {
                const res = await fetch("/api/sync/update/apply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}), cache: "no-store" });
                const body = await res.json().catch(() => null) as { ok?: boolean; outcome?: string; retryAfterMs?: number; error?: string } | null;
                if (!res.ok || !body?.ok) {
                  peerUpdateAttemptedRef.current.set(version, Date.now() + 60_000);
                  if (body?.error) toast(body.error, "error");
                  return;
                }
                if (body.outcome === "deferred") {
                  peerUpdateAttemptedRef.current.set(version, Date.now() + Math.max(60_000, body.retryAfterMs ?? 60_000));
                } else if (body.outcome === "busy") {
                  peerUpdateAttemptedRef.current.set(version, Date.now() + 30_000);
                } else {
                  peerUpdateAttemptedRef.current.set(version, Number.POSITIVE_INFINITY);
                  if (body.outcome === "staged") toast("نسخهٔ جدید سیستم مقابل دریافت و آماده شد؛ برای اعمال آن برنامه یک بار بسته و باز می‌شود");
                }
              } catch {
                peerUpdateAttemptedRef.current.set(version, Date.now() + 60_000);
              }
            })();
          }
        }
      } catch {
        if (alive) setSecondSystem({ status: "unknown", ageSeconds: null });
      }
    };
    const runSync = () => { void syncOutboxNow(); };
    const onOnline = () => { void poll(); };
    void poll();
    const timer = window.setInterval(poll, 15000);
    window.addEventListener("ps-sync-trigger", runSync);
    window.addEventListener("online", onOnline);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener("ps-sync-trigger", runSync); window.removeEventListener("online", onOnline); };
  }, [syncOutboxNow, toast]);

  // آماده‌سازی Web Audio در اولین تعامل کاربر تا زنگ پیامک حتی هنگام بی‌توجهی اپراتور پخش شود
  useEffect(() => {
    const unlock = () => unlockChatAudio();
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const markChatRead = useCallback((ms?: number) => {
    const nextMs = Math.max(lastSeenChatMsRef.current, latestChatMsRef.current, ms ?? 0);
    lastSeenChatMsRef.current = nextMs;
    lastNotifiedChatMsRef.current = Math.max(lastNotifiedChatMsRef.current, nextMs);
    try { localStorage.setItem("ps_peer_chat_seen_ms", String(nextMs)); } catch { /* unavailable storage */ }
    setUnreadChat((prev) => (prev.count === 0 && !prev.latest ? prev : { count: 0, latest: null }));
  }, []);

  // وقتی کاربر داخل سربرگ چت است و صفحه پیداست، پیام‌ها خوانده‌شده حساب می‌شوند و صدای زنگ پخش نمی‌شود
  useEffect(() => {
    let timer: number | undefined;
    if (tab === "alerts" && document.visibilityState === "visible") {
      timer = window.setTimeout(() => markChatRead(), 0);
    }
    const onVis = () => {
      if (tabRef.current === "alerts" && document.visibilityState === "visible") {
        markChatRead();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [tab, markChatRead]);

  // پایش پس‌زمینهٔ پیام‌های جدید بین سیستم ۱ و سیستم ۲ در تمام سربرگ‌ها
  useEffect(() => {
    let alive = true;
    try {
      const saved = Number(localStorage.getItem("ps_peer_chat_seen_ms") || "0");
      if (Number.isFinite(saved) && saved > 0) {
        lastSeenChatMsRef.current = saved;
        lastNotifiedChatMsRef.current = saved;
      }
    } catch { /* unavailable storage */ }

    const handleMessages = (messages: PeerChatNotice[], reportedSelf?: number) => {
      if (!alive || !Array.isArray(messages)) return;
      let secondRoom = false;
      try { secondRoom = localStorage.getItem("ps_second_room_browser") === "1"; } catch { /* ignore */ }
      const selfSystem: 1 | 2 = nodeRole === "secondary" || reportedSelf === 2 || secondRoom ? 2 : 1;
      const maxMs = messages.reduce((acc, m) => Math.max(acc, m.ms || 0), 0);
      latestChatMsRef.current = Math.max(latestChatMsRef.current, maxMs);

      if (!chatInitializedRef.current) {
        chatInitializedRef.current = true;
        if (lastSeenChatMsRef.current === 0 && maxMs > 0) {
          lastSeenChatMsRef.current = maxMs;
          lastNotifiedChatMsRef.current = maxMs;
          try { localStorage.setItem("ps_peer_chat_seen_ms", String(maxMs)); } catch { /* ignore */ }
          return;
        }
      }

      const inChatNow = tabRef.current === "alerts" && document.visibilityState === "visible";
      if (inChatNow) {
        markChatRead(maxMs);
        return;
      }

      const unreadIncoming = messages.filter((m) => m.fromSystem !== selfSystem && m.ms > lastSeenChatMsRef.current);
      if (unreadIncoming.length === 0) {
        setUnreadChat((prev) => (prev.count === 0 && !prev.latest ? prev : { count: 0, latest: null }));
        return;
      }
      const latestIncoming = unreadIncoming[unreadIncoming.length - 1];
      setUnreadChat({ count: unreadIncoming.length, latest: latestIncoming });

      if (latestIncoming.ms > lastNotifiedChatMsRef.current) {
        lastNotifiedChatMsRef.current = latestIncoming.ms;
        playSmsChime();
        try {
          if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
            const sysName = latestIncoming.fromSystem === 1 ? "سیستم 1 (اتاق کنترل بالا)" : "سیستم 2 (اتاق کنترل پایین)";
            const note = new Notification("پیغام جدید در ایستگاه پمپاژ", {
              body: `${sysName} (${latestIncoming.chatterName || latestIncoming.senderLabel}): ${latestIncoming.text.slice(0, 120)}`,
              tag: "ps-peer-chat",
            });
            note.onclick = () => {
              window.focus();
              markChatRead(latestIncoming.ms);
            };
          }
        } catch { /* Notification API unsupported */ }
      }
    };

    const pollChat = async () => {
      try {
        let secondRoom = false;
        try { secondRoom = localStorage.getItem("ps_second_room_browser") === "1"; } catch { /* ignore */ }
        const reader = nodeRole === "secondary" || secondRoom ? "?readerSystem=2" : "";
        const res = await fetch(`/api/peer-chat${reader}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (!res.ok) return;
        const data = await res.json() as { ok?: boolean; selfSystem?: number; messages?: PeerChatNotice[] };
        if (data.ok && Array.isArray(data.messages)) {
          handleMessages(data.messages, data.selfSystem);
        }
      } catch {
        /* ignore transient network errors */
      }
    };

    const onChatSync = (e: Event) => {
      const detail = (e as CustomEvent<{ messages?: PeerChatNotice[]; selfSystem?: number }>).detail;
      if (detail?.messages) handleMessages(detail.messages, detail.selfSystem);
    };

    void pollChat();
    const timer = window.setInterval(() => { void pollChat(); }, 2500);
    window.addEventListener("ps-peer-chat-sync", onChatSync);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("ps-peer-chat-sync", onChatSync);
    };
  }, [markChatRead, nodeRole]);

  // Older queued actions stay on this browser and are never replayed automatically.
  useEffect(() => {
    const update = () => setPendingQueue(readQueue());
    update(); window.addEventListener("focus", update); window.addEventListener("storage", update);
    return () => { window.removeEventListener("focus", update); window.removeEventListener("storage", update); };
  }, []);

  // همگام‌سازی بین تب‌ها: هر ثبتی در یک تب، تب‌های دیگر را تازه می‌کند
  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("pumpstation-state");
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (event.data === "changed") void refresh();
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [refresh]);

  // تازه‌سازی خودکار هر ۶۰ ثانیه تا دادهٔ تب باز کهنه نماند
  useEffect(() => {
    const refreshWhenActive = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const id = window.setInterval(refreshWhenActive, 60_000);
    document.addEventListener("visibilitychange", refreshWhenActive);
    window.addEventListener("focus", refreshWhenActive);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refreshWhenActive);
      window.removeEventListener("focus", refreshWhenActive);
    };
  }, [refresh]);

  // چشمک‌زدن عنوان تب مرورگر هنگام پیام جدید یا هشدار بحرانی
  useEffect(() => {
    const baseTitle = APP_NAME;
    const critUnseen = state.alerts.filter((a) => !a.actedAt && !a.resolvedAt && a.severity === "critical" && !a.seenAt).length;
    if (unreadChat.count === 0 && critUnseen === 0) {
      document.title = baseTitle;
      return;
    }
    let flip = false;
    const alertLabel = unreadChat.count > 0
      ? `💬 (${unreadChat.count}) پیغام جدید داری!`
      : `🚨 (${critUnseen}) هشدار بحرانی!`;
    document.title = alertLabel;
    const timer = window.setInterval(() => {
      flip = !flip;
      document.title = flip ? baseTitle : alertLabel;
    }, 1200);
    return () => {
      window.clearInterval(timer);
      document.title = baseTitle;
    };
  }, [state.alerts, unreadChat.count]);

  // پایش خودکار پوشهٔ WinCC OS در پس‌زمینه (فقط سیستم ۱ و ادمین)
  useEffect(() => {
    if (nodeRole !== "primary" || !isAdmin) return;
    let alive = true;
    let timer: number | undefined;
    const schedule = async () => {
      if (timer) {
        window.clearInterval(timer);
        timer = undefined;
      }
      try {
        const res = await fetch("/api/wincc-os?summary=1", { cache: "no-store", signal: AbortSignal.timeout(8000) });
        const summary = await res.json().catch(() => null) as { ok?: boolean; autoPollEnabled?: boolean; autoPollMinutes?: number; configured?: boolean } | null;
        if (!alive || !summary?.ok || !summary.configured || !summary.autoPollEnabled) return;
        const intervalMs = Math.max(60_000, Math.min(240 * 60_000, Number(summary.autoPollMinutes || 15) * 60_000));
        const runPoll = async () => {
          if (!alive) return;
          try {
            const pRes = await fetch("/api/wincc-os", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ action: "autoPoll" }),
              signal: AbortSignal.timeout(45_000),
            });
            const pJson = await pRes.json().catch(() => null) as { ok?: boolean; importedFilesCount?: number; hourlySavedTotal?: number } | null;
            if (alive && pJson?.ok && (pJson.importedFilesCount ?? 0) > 0) {
              toast(`پایش خودکار WinCC: ${pJson.importedFilesCount} فایل جدید (${pJson.hourlySavedTotal ?? 0} داده) ثبت شد`, "ok");
              await refresh();
            }
          } catch { /* retry next cycle */ }
        };
        timer = window.setInterval(() => { void runPoll(); }, intervalMs);
      } catch { /* ignore */ }
    };
    const onConfigChanged = () => { void schedule(); };
    void schedule();
    window.addEventListener("ps-wincc-os-config-changed", onConfigChanged);
    return () => {
      alive = false;
      if (timer) window.clearInterval(timer);
      window.removeEventListener("ps-wincc-os-config-changed", onConfigChanged);
    };
  }, [isAdmin, nodeRole, refresh, toast]);

  // Follow the clock only when it advances to a new recording hour on today;
  // a user browsing an earlier slot or another day is left alone.
  useEffect(() => {
    const liveDay = state.now.operationalDay;
    if (liveDay !== lastOperationalDay.current) {
      const wasFollowingLiveDay = day === lastOperationalDay.current;
      lastOperationalDay.current = liveDay;
      const liveInterval = state.now.currentIntervalIndex;
      lastOperationalInterval.current = liveInterval;
      if (wasFollowingLiveDay) {
        const timer = window.setTimeout(() => {
          setDayState(liveDay);
          setIntervalState(liveInterval);
          void refresh({ day: liveDay, interval: liveInterval });
        }, 0);
        return () => window.clearTimeout(timer);
      }
      return;
    }
    if (day !== liveDay) return;
    const active = state.intervals.find((slot) => slot.current)?.index;
    if (active === undefined || active === lastOperationalInterval.current) return;
    lastOperationalInterval.current = active;
    if (interval !== active) {
      const timer = window.setTimeout(() => {
        setIntervalState(active);
        void refresh({ day, interval: active });
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [day, interval, refresh, state.intervals, state.now.currentIntervalIndex, state.now.operationalDay]);

  const openModal = useCallback((title: string, node: ReactNode, opts?: { wide?: boolean; sub?: string }) => {
    window.history.pushState({ psModal: true }, "", window.location.href);
    setStack((s) => [...s, { id: Date.now() + Math.random(), title, node, wide: opts?.wide ?? false, sub: opts?.sub }]);
  }, []);

  const closeModal = useCallback(() => {
    if (window.history.state?.psModal) window.history.back();
    else setStack((s) => s.slice(0, -1));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && stack.length) closeModal(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stack.length, closeModal]);

  const retryConflict = useCallback(async (id: string) => {
    const count = await retryOutboxEvent(id);
    const events = await listOutboxEvents();
    setSyncPending(count);
    setSyncConflicts(events.filter((event) => event.status === "conflict"));
    window.dispatchEvent(new Event("ps-sync-trigger"));
  }, []);
  const discardConflict = useCallback(async (id: string) => {
    if (!window.confirm("این ثبت دیگر برای سیستم مقابل ارسال نمی‌شود؛ نسخهٔ محلی آن باقی می‌ماند. حذف از صف را تأیید می‌کنید؟")) return;
    const count = await removeOutboxEvent(id);
    const events = await listOutboxEvents();
    setSyncPending(count);
    setSyncConflicts(events.filter((event) => event.status === "conflict"));
    toast("ثبت فقط از صف همگام‌سازی برداشته شد؛ دادهٔ محلی حذف نشد", "error");
  }, [toast]);

  const activeAlerts = state.alerts.filter((a) => !a.actedAt && !a.resolvedAt);
  const criticalCount = activeAlerts.filter((a) => a.severity === "critical").length;
  const unseenCrit = activeAlerts.filter((a) => a.severity === "critical" && !a.seenAt).length;
  const topModal = stack[stack.length - 1];
  const connectionGood = secondSystem.status === "connected";
  const connectionBad = ["stale", "disconnected", "insecure_target", "version_mismatch"].includes(secondSystem.status);
  const peerName = nodeRole === "secondary" ? "سیستم اصلی" : "سیستم دوم";
  const connectionLabel = connectionGood ? `${peerName} متصل` : connectionBad ? `${peerName} قطع` : secondSystem.status === "not_configured" ? "نشانی همتا تنظیم نشده" : "وضعیت نامشخص";
  const connectionColor = connectionGood ? "#16a34a" : connectionBad ? "#dc2626" : "#94a3b8";
  const scheduledShiftKey = state.settings.shiftOverride || plannedShift(state.now.operationalDay);
  const loggedShiftIsPrevious = state.me.role === "operator" && state.me.key !== scheduledShiftKey;

  return (
    <AppCtx.Provider value={{ state, day, interval, setDay, setInterval, refresh, act, call, busy, toast, openModal, closeModal, goTab, isAdmin }}>
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark" style={{ width: "auto", padding: "4px 8px" }}><Logo size={34} /></span>
            <div>
              <h1>{APP_NAME}</h1>
              <p>{APP_SUBTITLE} — شرکت سهامی آب منطقه‌ای اصفهان</p>
            </div>
          </div>

          <div className="header-meta">
            <button type="button" className="btn tiny ghost" style={{ color: "#fff", borderColor: "rgba(255,255,255,0.3)" }} aria-label={`پوسته فعلی: ${theme === "light" ? "تم ۱: روشن" : "تم ۲: کنترل‌روم تیره"}؛ تغییر پوسته`} onClick={() => { const next = theme === "light" ? "dark" : "light"; setTheme(next); try { localStorage.setItem("ps_app_theme", next); } catch { /* storage unavailable */ } }}>پوسته: {theme === "light" ? "تم ۱: روشن" : "تم ۲: کنترل‌روم تیره"}</button>
            <button
              type="button"
              className="chip"
              onClick={() => {
                try {
                  if (typeof Notification !== "undefined" && Notification.permission === "default") {
                    void Notification.requestPermission().catch(() => {});
                  }
                } catch { /* ignore */ }
                void checkPrimaryConnection();
              }}
              disabled={connectionChecking}
              style={{
                cursor: "pointer",
                background: connectionGood ? "rgba(22,163,74,0.22)" : connectionBad ? "rgba(220,38,38,0.25)" : "rgba(148,163,184,0.18)",
                borderColor: connectionColor,
                color: "#fff",
              }}
              title={secondSystem.target ? `وضعیت همتا (${secondSystem.target}) — کلیک برای بررسی` : `بررسی اتصال ${peerName}`}
            >
              <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: connectionColor }} />
              {connectionChecking ? "بررسی اتصال…" : `${connectionLabel}${syncPending > 0 ? ` · صف: ${syncPending}` : ""}`}
            </button>
            <span className="chip accent"><Icon name="clock" size={13} /> {state.now.weekday} {state.now.day} — {state.now.time}</span>
            <button type="button" className="chip live" onClick={() => openModal("تقویم شیفت و مرخصی", <ShiftCalendar />, { wide: true })}><span className="dot live" />{state.shift.label}{state.shift.members.length ? ` — ${state.shift.members.join(" و ")}` : ""} ▾</button>
            {loggedShiftIsPrevious && <span className="chip warn" role="status" title="نشست عمداً به شیفت جدید منتقل نمی‌شود؛ برای ثبت با شیفت برنامه‌ریزی‌شده، خروج کنید و با PIN شیفت جدید وارد شوید.">ورود فعال: {state.me.key} — شیفت برنامهٔ امروز: {scheduledShiftKey}؛ برای تغییر، خروج و ورود کنید</span>}
            {lastSync && <span className="chip" title="آخرین به‌روزرسانی داده از سرور"><Icon name="clock" size={12} /> {lastSync}</span>}
            {(syncPending > 0 || syncStorageError) && (
              <span className="chip" role="status" aria-live="polite" title={syncStorageError || "ثبت‌های این سیستم در صف محلی پایدار هستند و تا اتصال امن به سیستم مقابل منتظر می‌مانند."} style={{ background: "rgba(255,180,0,0.2)", color: "#ffd479" }}>
                <Icon name="wave" size={12} /> {syncStorageError ? "هشدار صف محلی" : `${syncPending} ثبت محلی؛ منتظر همگام‌سازی`}
              </span>
            )}
            {syncConflicts.length > 0 && <button type="button" className="chip danger" onClick={() => openModal("بررسی ثبت‌های همگام‌نشده", <SyncConflictReview events={syncConflicts} onRetry={retryConflict} onDiscard={discardConflict} />, { wide: true })}>{syncConflicts.length} مورد نیازمند بررسی</button>}
            {(pendingQueue.entries.length > 0 || pendingQueue.problem) && (
              <button type="button" className="chip" style={{ background: "rgba(255,180,0,0.2)", color: "#ffd479" }} title="ثبت‌های قدیمی به‌صورت خودکار ارسال نمی‌شوند" onClick={() => openModal("بررسی ثبت‌های قدیمی این مرورگر", <LegacyQueueReview />, { wide: true })}>
                <Icon name="wave" size={12} /> {pendingQueue.problem ? "وضعیت ثبت‌های قدیمی نامشخص؛ نیازمند بررسی" : `${pendingQueue.entries.length} ثبت قدیمی نیازمند بررسی`}
              </button>
            )}
            <button type="button" className="btn tiny ghost" style={{ color: "#fff", borderColor: "rgba(255,255,255,0.3)" }} title="خروج"
              onClick={() => {
                let done = false;
                const go = () => { if (!done) { done = true; window.location.replace("/"); } };
                try {
                  fetch("/api/auth", { method: "DELETE", keepalive: true }).then(go, go);
                } catch { go(); return; }
                setTimeout(go, 2000);
              }}>
              <Icon name="logout" size={14} /> خروج
            </button>
          </div>
        </header>

        <nav className="tabs" aria-label="سربرگ‌های اصلی">
          {TABS.filter((t) => ((t.key !== "admin" && t.key !== "wincc") || isAdmin)).map((t) => (
            <button key={t.key} type="button" className={`tab ${tab === t.key ? "active" : ""}`} onClick={() => goTab(t.key)}>
              {t.label}
              {t.key === "alerts" && (
                <span
                  className="small"
                  role="status"
                  aria-live="polite"
                  title={secondSystem.target ? `مقصد: ${secondSystem.target}` : secondSystem.status === "insecure_target" ? "نشانی باید IP خصوصی معتبر یا HTTPS://IP:PORT باشد" : "برای تنظیم IP و بررسی ارتباط، این سربرگ را باز کنید"}
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, marginInlineStart: 7, color: connectionColor }}
                >
                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: connectionColor }} />
                  {connectionLabel}
                </span>
              )}
              {t.key === "alerts" && activeAlerts.length > 0 && <span className="badge">{activeAlerts.length}</span>}
              {t.key === "alerts" && unreadChat.count > 0 && (
                <span
                  className="badge"
                  style={{ background: "#0ea5e9", color: "#fff", marginInlineStart: 4 }}
                  title="پیام چت خوانده‌نشده"
                >
                  💬 {unreadChat.count}
                </span>
              )}
            </button>
          ))}
        </nav>

        {unreadChat.count > 0 && unreadChat.latest && tab !== "alerts" && (
          <button
            type="button"
            className="alert-item"
            style={{
              width: "100%",
              textAlign: "start",
              cursor: "pointer",
              marginBottom: 12,
              background: "linear-gradient(90deg, rgba(14,165,233,0.16), rgba(34,197,94,0.12))",
              borderColor: "#0284c7",
              color: "var(--text)",
              boxShadow: "0 4px 14px rgba(2, 132, 199, 0.16)",
            }}
            onClick={() => {
              markChatRead(unreadChat.latest?.ms);
              goTab("alerts");
              window.setTimeout(() => window.dispatchEvent(new Event("ps-peer-chat-focus")), 80);
            }}
          >
            <Icon name="message" size={17} style={{ color: "#0284c7", flexShrink: 0 }} />
            <span className="msg" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <strong style={{ color: "var(--accent)" }}>
                پیغام جدید داری ({unreadChat.count})
              </strong>
              <span>
                — از {unreadChat.latest.fromSystem === 1 ? "سیستم 1 (اتاق کنترل بالا)" : "سیستم 2 (اتاق کنترل پایین)"} ({unreadChat.latest.chatterName || unreadChat.latest.senderLabel}):
              </span>
              <span style={{ opacity: 0.9 }}>
                «{unreadChat.latest.text.length > 65 ? `${unreadChat.latest.text.slice(0, 65)}…` : unreadChat.latest.text}»
              </span>
            </span>
            <span
              className="chip"
              style={{ background: "#0284c7", color: "#fff", borderColor: "transparent", flexShrink: 0 }}
            >
              باز کردن چت ↵
            </span>
          </button>
        )}

        {criticalCount > 0 && ((unseenCrit > 0 && tab !== "dashboard" && tab !== "alerts") || tab === "alerts") && (
          <button type="button" className="alert-item critical" style={{ width: "100%", textAlign: "start", cursor: "pointer", marginBottom: 12 }} onClick={() => goTab("dashboard")}>
            <Icon name="alert" size={16} />
            <span className="msg">{criticalCount} هشدار بحرانی فعال وجود دارد.</span>
            <span className="chip danger">مشاهده داشبورد</span>
          </button>
        )}

        {tab === "dashboard" && <Dashboard key={`${day}:${interval}`} />}
        {tab === "aux" && <AuxTab />}
        {tab === "registry" && <RegistryTab />}
        {tab === "pm" && <PmTab />}
        {tab === "reports" && <ReportsHub />}
        {tab === "wincc" && (isAdmin ? <WinccReportTab nodeRole={nodeRole} /> : <div className="empty">سربرگ گزارش WinCC فقط برای ادمین است.</div>)}
        {tab === "alerts" && <AlertsTab />}
        {tab === "problems" && <ProblemsTab />}
        {tab === "admin" && (isAdmin ? <AdminTab /> : <div className="empty">این بخش فقط برای ادمین است.</div>)}
      </div>

      {topModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && closeModal()}>
          <div className={`modal-card ${topModal.wide ? "" : "small"}`}>
            <div className="modal-head">
              <div><h2>{topModal.title}</h2>{topModal.sub && <p className="sub">{topModal.sub}</p>}</div>
              <button type="button" className="close-x" onClick={closeModal} aria-label="بستن">×</button>
            </div>
            <div className="modal-body">{topModal.node}</div>
          </div>
        </div>
      )}

      {connectDialogOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="central-connect-title" onClick={(e) => { if (e.target === e.currentTarget) { setConnectDialogOpen(false); setMainPin(""); setMainTotp(""); setMainNeedsTotp(false); } }}>
          <form className="modal-card small" onSubmit={(e) => { e.preventDefault(); void connectToPrimaryAccount(); }}>
            <div className="modal-head"><div><h2 id="central-connect-title">اتصال امن به سیستم مقابل</h2><p className="sub">برای تأیید همگام‌سازی، PIN همین شیفت در سیستم مقابل را وارد کنید.</p></div>
              <button type="button" className="close-x" onClick={() => { setConnectDialogOpen(false); setMainPin(""); setMainTotp(""); setMainNeedsTotp(false); }} aria-label="بستن">×</button>
            </div>
            <div className="modal-body">
              <div className="note">PIN فقط از مسیر HTTPS به سیستم مقابل فرستاده می‌شود و در صف یا تنظیمات ذخیره نمی‌شود. اگر ورود دوعاملی فعال است، کد آن را هم وارد کنید.</div>
              <div className="field"><label htmlFor="central-pin">PIN سیستم مقابل</label><input id="central-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={mainPin} onChange={(e) => setMainPin(e.target.value.replace(/\D/g, "").slice(0, 4))} autoFocus /></div>
              {mainNeedsTotp && <div className="field"><label htmlFor="central-totp">کد دوعاملی سیستم مقابل</label><input id="central-totp" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={mainTotp} onChange={(e) => setMainTotp(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div>}
              <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}><button type="button" className="btn" disabled={mainLoginBusy} onClick={() => { setConnectDialogOpen(false); setMainPin(""); setMainTotp(""); setMainNeedsTotp(false); }}>بعداً</button><button type="submit" className="btn primary" disabled={mainLoginBusy || mainPin.length !== 4 || (mainNeedsTotp && mainTotp.length !== 6)}>{mainLoginBusy ? "در حال اتصال…" : "تأیید و همگام‌سازی"}</button></div>
            </div>
          </form>
        </div>
      )}

      <div className="toast-stack">
        {unreadChat.count > 0 && unreadChat.latest && tab !== "alerts" && (
          <button
            type="button"
            className="toast"
            style={{
              cursor: "pointer",
              textAlign: "start",
              display: "flex",
              alignItems: "center",
              gap: 10,
              background: "#0284c7",
              color: "#fff",
              border: "1px solid #38bdf8",
              boxShadow: "0 10px 25px rgba(2, 132, 199, 0.35)",
              maxWidth: 360,
            }}
            onClick={() => {
              markChatRead(unreadChat.latest?.ms);
              goTab("alerts");
              window.setTimeout(() => window.dispatchEvent(new Event("ps-peer-chat-focus")), 80);
            }}
          >
            <Icon name="message" size={18} style={{ flexShrink: 0 }} />
            <div style={{ display: "grid", gap: 2 }}>
              <strong style={{ fontSize: 13 }}>پیغام جدید داری ({unreadChat.count})</strong>
              <span style={{ fontSize: 11.5, opacity: 0.92 }}>
                {unreadChat.latest.fromSystem === 1 ? "سیستم 1 (اتاق کنترل بالا)" : "سیستم 2 (اتاق کنترل پایین)"} ({unreadChat.latest.chatterName || unreadChat.latest.senderLabel}): {unreadChat.latest.text.length > 42 ? `${unreadChat.latest.text.slice(0, 42)}…` : unreadChat.latest.text}
              </span>
              <span style={{ fontSize: 11, textDecoration: "underline" }}>برای ورود به صفحه چت کلیک کنید</span>
            </div>
          </button>
        )}
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind === "error" ? "error" : ""}`}>{t.message}</div>)}
      </div>
    </AppCtx.Provider>
  );
}


function LegacyQueueReview() {
  const { entries, problem } = readQueue();
  return <div>
    <div className="note warn-note">این موارد از نسخهٔ قبلی در همین مرورگر مانده‌اند و خودکار ارسال یا حذف نمی‌شوند. ممکن است قبلاً روی سرور ثبت شده باشند یا مربوط به شیفت یا روز دیگری باشند. ابتدا وضعیت، تاریخ و شیفت را بررسی کنید؛ سپس فقط مورد لازم را به‌صورت دستی در فرم مربوطه ثبت کنید. محتوا ممکن است محرمانه باشد.</div>
    {problem && <div className="note warn-note">{problem === "unavailable" ? "حافظهٔ این مرورگر در دسترس نیست؛ وجود یا نبود ثبت قدیمی نامشخص است." : "دادهٔ ثبت‌های قدیمی ناقص یا ناخواناست؛ تعداد و محتوای کامل نامشخص است."} داده‌ای به‌صورت خودکار حذف یا ارسال نمی‌شود؛ بدون پاک‌کردن دادهٔ مرورگر با مسئول پشتیبانی بررسی کنید.</div>}
    {entries.length === 0 ? (problem ? null : <p>موردی در این مرورگر یافت نشد.</p>) : entries.map((item, index) => <details key={`${item.key}-${index}`} style={{ marginTop: 8 }}><summary>{item.action} — {Number.isFinite(item.at) ? new Date(item.at).toLocaleString("fa-IR") : "زمان نامشخص"}</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} dir="auto">{JSON.stringify(item.payload, null, 2)}</pre></details>)}
  </div>;
}
