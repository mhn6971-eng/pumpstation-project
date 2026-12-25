"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "./context";
import { Icon, Panel } from "./ui";

const CHAT_TTL_MS = 48 * 60 * 60 * 1000;
const CHATTER_NAME_STORAGE_KEY = "ps_peer_chatter_name";

type PeerChatMessage = {
  id: string;
  fromSystem: 1 | 2;
  senderLabel: string;
  chatterName?: string;
  shiftKey: string;
  text: string;
  at: string;
  ms: number;
  pendingLocal?: boolean;
};

type PeerTypingState = {
  active: boolean;
  system: 1 | 2;
  chatterName?: string;
};

function systemRoomLabel(sys: 1 | 2): string {
  return sys === 1 ? "سیستم 1 (اتاق کنترل بالا)" : "سیستم 2 (اتاق کنترل پایین)";
}

function shortClock(at: string): string {
  const m = /(\d{2}:\d{2})/.exec(at);
  return m ? m[1] : at;
}

function currentEpochMs(): number {
  return Date.now();
}

function nowClock(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function createClientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function PeerChatBox({
  secondRoomBrowser = false,
}: {
  secondRoomBrowser?: boolean;
}) {
  const { state, toast, isAdmin } = useApp();
  const [messages, setMessages] = useState<PeerChatMessage[]>([]);
  const [pendingMsgs, setPendingMsgs] = useState<PeerChatMessage[]>([]);
  const [selfSystem, setSelfSystem] = useState<1 | 2>(secondRoomBrowser ? 2 : 1);
  const [connected, setConnected] = useState(false);
  const [peerOnline, setPeerOnline] = useState(false);
  const [system1AckMs, setSystem1AckMs] = useState(0);
  const [system2AckMs, setSystem2AckMs] = useState(0);
  const [peerTyping, setPeerTyping] = useState<PeerTypingState>({ active: false, system: 2, chatterName: "" });
  const [statusError, setStatusError] = useState("");
  const [draft, setDraft] = useState("");
  const [chatterName, setChatterName] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notifPerm, setNotifPerm] = useState<"unsupported" | "default" | "granted" | "denied">("unsupported");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastCountRef = useRef(0);
  const lastTypingSentAtRef = useRef(0);
  const typingIdleTimerRef = useRef<number | null>(null);
  const retryBusyRef = useRef(false);

  const defaultOperatorName = useMemo(() => {
    const members = (state.me.members ?? []).map((x) => x.trim()).filter(Boolean);
    return members.length > 0 ? members.join(" و ") : state.me.label;
  }, [state.me.label, state.me.members]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        const saved = localStorage.getItem(CHATTER_NAME_STORAGE_KEY)?.trim() ?? "";
        setChatterName(saved || defaultOperatorName);
      } catch {
        setChatterName(defaultOperatorName);
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, [defaultOperatorName]);

  useEffect(() => {
    if (typeof Notification === "undefined") return;
    const t = window.setTimeout(() => setNotifPerm(Notification.permission), 0);
    return () => window.clearTimeout(t);
  }, []);

  async function requestDesktopNotif() {
    if (typeof Notification === "undefined") return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPerm(perm);
      if (perm === "granted") toast("اعلان دسکتاپ برای پیام‌های جدید فعال شد");
      else if (perm === "denied") toast("مجوز اعلان مرورگر مسدود شده است؛ از تنظیمات مرورگر فعال کنید", "error");
    } catch { /* ignore */ }
  }

  const effectiveChatterName = chatterName.trim() || defaultOperatorName;

  const applyServerPayload = useCallback((data: {
    selfSystem?: 1 | 2;
    connected?: boolean;
    peerOnline?: boolean;
    system1AckMs?: number;
    system2AckMs?: number;
    peerTyping?: PeerTypingState;
    error?: string;
    messages?: PeerChatMessage[];
  }) => {
    const effectiveSelf: 1 | 2 = data.selfSystem === 2 || secondRoomBrowser ? 2 : 1;
    setSelfSystem(effectiveSelf);
    setConnected(Boolean(data.connected));
    setPeerOnline(Boolean(data.peerOnline ?? data.connected));
    if (typeof data.system1AckMs === "number") setSystem1AckMs(data.system1AckMs);
    if (typeof data.system2AckMs === "number") setSystem2AckMs(data.system2AckMs);
    if (data.peerTyping) setPeerTyping(data.peerTyping);
    setStatusError(data.error ?? "");
    if (Array.isArray(data.messages)) {
      const cutoff = Date.now() - CHAT_TTL_MS;
      const fresh = data.messages.filter((m) => m.ms > cutoff);
      setMessages(fresh);
      const deliveredIds = new Set(fresh.map((m) => m.id));
      setPendingMsgs((prev) => prev.filter((p) => !deliveredIds.has(p.id)));
      window.dispatchEvent(new CustomEvent("ps-peer-chat-sync", {
        detail: { messages: fresh, selfSystem: effectiveSelf },
      }));
    }
  }, [secondRoomBrowser]);

  const fetchChat = useCallback(async (forceCheck = false) => {
    try {
      const reader = secondRoomBrowser ? "2" : "";
      const qs = new URLSearchParams();
      if (reader) qs.set("readerSystem", reader);
      if (forceCheck) qs.set("check", "1");
      const queryStr = qs.toString();
      const res = await fetch(`/api/peer-chat${queryStr ? `?${queryStr}` : ""}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      const data = await res.json() as {
        ok?: boolean;
        selfSystem?: 1 | 2;
        connected?: boolean;
        peerOnline?: boolean;
        system1AckMs?: number;
        system2AckMs?: number;
        peerTyping?: PeerTypingState;
        error?: string;
        messages?: PeerChatMessage[];
      };
      if (!res.ok || !data.ok) return;
      applyServerPayload(data);
    } catch {
      /* keep existing messages during transient poll errors */
    } finally {
      setLoading(false);
    }
  }, [applyServerPayload, secondRoomBrowser]);

  useEffect(() => {
    const init = window.setTimeout(() => { void fetchChat(true); }, 0);
    //Fast live polling every 1.5s while visible so online status, typing, and delivery ticks update immediately
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void fetchChat(false);
    }, 1500);
    return () => { window.clearTimeout(init); window.clearInterval(timer); };
  }, [fetchChat]);

  const sendTypingBeacon = useCallback(async (isTyping: boolean) => {
    try {
      await fetch("/api/peer-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "typing",
          fromSystem: secondRoomBrowser ? 2 : selfSystem,
          typing: isTyping,
          chatterName: effectiveChatterName,
        }),
      });
    } catch {
      /* ignore transient typing errors */
    }
  }, [effectiveChatterName, secondRoomBrowser, selfSystem]);

  // Auto-retry any locally pending ("در حال ارسال") messages until the opposite system receives them
  useEffect(() => {
    if (pendingMsgs.length === 0) return;
    const retry = async () => {
      if (retryBusyRef.current) return;
      retryBusyRef.current = true;
      try {
        for (const p of pendingMsgs) {
          const res = await fetch("/api/peer-chat", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              text: p.text,
              fromSystem: p.fromSystem,
              clientId: p.id,
              chatterName: p.chatterName || effectiveChatterName,
            }),
          });
          const data = await res.json().catch(() => null) as {
            ok?: boolean;
            selfSystem?: 1 | 2;
            connected?: boolean;
            peerOnline?: boolean;
            system1AckMs?: number;
            system2AckMs?: number;
            messages?: PeerChatMessage[];
          } | null;
          if (res.ok && data?.ok) {
            applyServerPayload({ ...data, connected: true });
          }
        }
      } catch {
        /* stay in "در حال ارسال" state until reachable */
      } finally {
        retryBusyRef.current = false;
      }
    };
    const timer = window.setInterval(() => { void retry(); }, 2000);
    return () => window.clearInterval(timer);
  }, [applyServerPayload, effectiveChatterName, pendingMsgs]);

  useEffect(() => {
    const onFocusChat = () => {
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
      inputRef.current?.focus();
    };
    window.addEventListener("ps-peer-chat-focus", onFocusChat);
    return () => window.removeEventListener("ps-peer-chat-focus", onFocusChat);
  }, []);

  const displayedMessages = useMemo(() => {
    const knownIds = new Set(messages.map((m) => m.id));
    const extras = pendingMsgs.filter((p) => !knownIds.has(p.id));
    return [...messages, ...extras].sort((a, b) => a.ms - b.ms);
  }, [messages, pendingMsgs]);

  useEffect(() => {
    if (displayedMessages.length > lastCountRef.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
    lastCountRef.current = displayedMessages.length;
  }, [displayedMessages.length]);

  function onDraftChange(val: string) {
    setDraft(val);
    const now = Date.now();
    if (val.trim()) {
      if (now - lastTypingSentAtRef.current >= 1400) {
        lastTypingSentAtRef.current = now;
        void sendTypingBeacon(true);
      }
      if (typingIdleTimerRef.current) window.clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = window.setTimeout(() => {
        void sendTypingBeacon(false);
      }, 2800);
    } else {
      if (typingIdleTimerRef.current) window.clearTimeout(typingIdleTimerRef.current);
      void sendTypingBeacon(false);
    }
  }

  async function sendMessage(e?: React.FormEvent, quickText?: string) {
    e?.preventDefault();
    const text = (quickText ?? draft).trim();
    if (!text || sending) return;
    setSending(true);
    if (typingIdleTimerRef.current) window.clearTimeout(typingIdleTimerRef.current);
    const activeFrom: 1 | 2 = secondRoomBrowser ? 2 : selfSystem;
    const clientId = createClientId();
    const nowMs = currentEpochMs();

    const optimistic: PeerChatMessage = {
      id: clientId,
      fromSystem: activeFrom,
      senderLabel: state.me.label,
      chatterName: effectiveChatterName,
      shiftKey: state.me.key,
      text,
      at: nowClock(),
      ms: nowMs,
      pendingLocal: true,
    };
    setPendingMsgs((prev) => [...prev, optimistic]);
    if (!quickText) setDraft("");

    // Trigger immediate peer connection & sync check on send from either room
    window.dispatchEvent(new Event("ps-sync-trigger"));

    try {
      const res = await fetch("/api/peer-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text,
          fromSystem: activeFrom,
          clientId,
          chatterName: effectiveChatterName,
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        error?: string;
        selfSystem?: 1 | 2;
        connected?: boolean;
        peerOnline?: boolean;
        system1AckMs?: number;
        system2AckMs?: number;
        messages?: PeerChatMessage[];
      };
      if (!res.ok || !data.ok) {
        // Keep optimistic message in "در حال ارسال" if temporary network/503 failure, otherwise report error
        if (res.status >= 500) {
          toast("در انتظار برقراری ارتباط با سیستم مقابل؛ پیام در حالت «در حال ارسال» ماند", "error");
        } else {
          setPendingMsgs((prev) => prev.filter((p) => p.id !== clientId));
          toast(data.error ?? "ارسال پیام ناموفق بود", "error");
        }
        return;
      }
      applyServerPayload({ ...data, connected: true });
      void fetchChat(true);
    } catch {
      toast("ارتباط موقتاً قطع است؛ پیام در حالت «در حال ارسال» باقی ماند تا خودکار برسد", "error");
    } finally {
      setSending(false);
    }
  }

  async function clearChat() {
    if (!window.confirm("همهٔ پیام‌های چت بین سیستم ۱ و ۲ پاک شود؟")) return;
    const res = await fetch("/api/peer-chat", { method: "DELETE" });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      setMessages([]);
      setPendingMsgs([]);
      toast("تاریخچهٔ چت پاک شد");
    } else {
      toast(data.error ?? "پاک‌کردن چت ناموفق بود", "error");
    }
  }

  const myLabel = systemRoomLabel(selfSystem);
  const peerLabel = systemRoomLabel(selfSystem === 1 ? 2 : 1);

  return (
    <Panel
      title="گفتگوی سریع اپراتورهای سیستم ۱ و ۲"
      icon="message"
      hint={`ارتباط مستقیم دو اتاق کنترل — شما: ${myLabel} · حذف خودکار پس از ۴۸ ساعت`}
      actions={
        <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <span
            className={`chip ${peerOnline ? "live" : connected ? "warn" : "muted"}`}
            style={{ fontSize: 11.5, padding: "3px 9px" }}
            title={peerOnline ? `${peerLabel} آنلاین و متصل است` : "سیستم مقابل هنوز آنلاین نشده یا در حال بررسی ارتباط"}
          >
            <span
              className="dot"
              style={{
                width: 7,
                height: 7,
                boxShadow: "none",
                background: peerOnline ? "var(--green)" : connected ? "var(--amber)" : "#94a3b8",
              }}
            />
            {peerOnline ? "آنلاین · دوطرفه فعال" : connected ? "منتظر پاسخ سیستم مقابل" : "در حال بررسی ارتباط..."}
          </span>
          {notifPerm === "default" && (
            <button type="button" className="btn tiny" onClick={() => void requestDesktopNotif()} title="فعال‌سازی اعلان دسکتاپ برای پیام‌های جدید">
              فعال‌سازی اعلان دسکتاپ
            </button>
          )}
          {notifPerm === "granted" && (
            <span className="chip muted" style={{ fontSize: 11, padding: "2px 7px" }}>اعلان دسکتاپ فعال</span>
          )}
          <button type="button" className="btn tiny" onClick={() => void fetchChat(true)} title="بررسی فوری ارتباط و به‌روزرسانی پیام‌ها">
            <Icon name="refresh" size={12} /> بررسی آنلاین
          </button>
          {isAdmin && displayedMessages.length > 0 && (
            <button type="button" className="btn tiny ghost" onClick={() => void clearChat()} title="پاک‌کردن تاریخچه (ادمین)">
              پاک‌کردن
            </button>
          )}
        </div>
      }
    >
      <div
        style={{
          border: "1px solid var(--line)",
          borderRadius: 14,
          overflow: "hidden",
          background: "var(--panel-2)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Top bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 12px",
            borderBottom: "1px solid var(--line)",
            background: "var(--panel)",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span
              aria-hidden="true"
              style={{
                width: 34,
                height: 34,
                borderRadius: "50%",
                background: "linear-gradient(135deg, #0ea5e9, #0284c7)",
                color: "#fff",
                display: "grid",
                placeItems: "center",
                fontWeight: 800,
                fontSize: 12,
                flexShrink: 0,
              }}
            >
              ۱↔۲
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, lineHeight: 1.2 }}>
                کانال ارتباطی سیستم ۱ و سیستم ۲
              </div>
              <div className="tiny muted">
                {statusError || `${myLabel} (${effectiveChatterName})`}
              </div>
            </div>
          </div>

          <div className="row" style={{ gap: 6, alignItems: "center" }}>
            <label className="tiny muted" htmlFor="ps-chatter-name-input">نام شما در پرانتز:</label>
            <input
              id="ps-chatter-name-input"
              className="input"
              style={{ width: 150, padding: "3px 8px", fontSize: 12 }}
              maxLength={60}
              value={chatterName}
              placeholder={defaultOperatorName}
              onChange={(e) => {
                const v = e.target.value;
                setChatterName(v);
                try { localStorage.setItem(CHATTER_NAME_STORAGE_KEY, v); } catch { /* ignore */ }
              }}
            />
            <span className="tiny muted">{displayedMessages.length} پیام</span>
          </div>
        </div>

        {/* Message bubbles area */}
        <div
          ref={listRef}
          style={{
            height: 270,
            overflowY: "auto",
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {loading ? (
            <div className="tiny muted" style={{ margin: "auto" }}>در حال بارگذاری پیام‌ها…</div>
          ) : displayedMessages.length === 0 ? (
            <div className="tiny muted" style={{ margin: "auto", textAlign: "center" }}>
              هنوز پیامی ثبت نشده است؛ اولین پیام را برای اپراتور سیستم مقابل ارسال کنید. پیام‌ها پس از ۴۸ ساعت به‌صورت خودکار پاک می‌شوند.
            </div>
          ) : (
            displayedMessages.map((m) => {
              const isMine = m.fromSystem === selfSystem;
              const personInParens = (m.chatterName || m.senderLabel || "").trim();
              const headerLine = `${systemRoomLabel(m.fromSystem)}${personInParens ? ` (${personInParens})` : ""}`;
              const isDeliveredToPeer = !m.pendingLocal && (
                m.fromSystem === 1
                  ? system2AckMs >= m.ms
                  : system1AckMs >= m.ms || m.ms > 0
              );
              return (
                <div
                  key={m.id}
                  style={{
                    display: "flex",
                    justifyContent: isMine ? "flex-start" : "flex-end",
                  }}
                >
                  <div
                    className={isMine ? "peer-bubble-mine" : undefined}
                    style={{
                      maxWidth: "82%",
                      padding: "8px 12px",
                      borderRadius: isMine ? "14px 4px 14px 14px" : "4px 14px 14px 14px",
                      background: isMine ? "#dcfce7" : "var(--panel)",
                      color: isMine ? "#052e16" : "var(--text)",
                      border: `1px solid ${isMine ? "#86efac" : "var(--line)"}`,
                      boxShadow: "0 1px 2px rgba(15, 23, 42, 0.06)",
                      display: "grid",
                      gap: 4,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        fontSize: 11,
                        fontWeight: 700,
                        opacity: 0.85,
                      }}
                    >
                      <span>{headerLine}</span>
                    </div>
                    <div style={{ fontSize: 13.5, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      {m.text}
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        opacity: 0.8,
                        display: "flex",
                        justifyContent: "flex-end",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span className="mono" dir="ltr">{shortClock(m.at)}</span>
                      {isMine && (
                        isDeliveredToPeer ? (
                          <span
                            style={{ color: "#15803d", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}
                            title="پیام به سیستم مقابل رسید"
                          >
                            <span>رسیده</span>
                            <span dir="ltr">✓✓</span>
                          </span>
                        ) : (
                          <span
                            style={{ color: "#b45309", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}
                            title="در حال ارسال به سیستم مقابل..."
                          >
                            <span>در حال ارسال</span>
                          </span>
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {peerTyping.active && (
            <div
              role="status"
              aria-live="polite"
              style={{
                alignSelf: "flex-end",
                padding: "5px 11px",
                borderRadius: 12,
                background: "var(--panel)",
                border: "1px dashed var(--accent)",
                fontSize: 12,
                color: "var(--accent)",
                fontWeight: 700,
              }}
            >
              {systemRoomLabel(peerTyping.system)}{peerTyping.chatterName ? ` (${peerTyping.chatterName})` : ""} در حال تایپ است…
            </div>
          )}
        </div>

        {/* پیام‌های سریع عملیاتی */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
            padding: "6px 10px",
            borderTop: "1px solid var(--line)",
            background: "var(--panel-2)",
          }}
        >
          {[
            "پمپ تغییر وضعیت داد؛ بررسی شود",
            "دما/لرزش بالا بررسی شود",
            "فایل WinCC بررسی شود",
            "آماده تحویل شیفت",
          ].map((quick) => (
            <button
              key={quick}
              type="button"
              className="btn tiny ghost"
              disabled={sending}
              onClick={() => void sendMessage(undefined, quick)}
              style={{ fontSize: 11.5, padding: "3px 9px" }}
            >
              + {quick}
            </button>
          ))}
        </div>

        {/* Prominent, unmistakable message composer */}
        <form
          onSubmit={(e) => void sendMessage(e)}
          style={{
            display: "grid",
            gap: 6,
            padding: "10px 12px",
            borderTop: "2px solid var(--accent)",
            background: "var(--panel)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5 }}>
            <label htmlFor="ps-peer-chat-input" style={{ fontWeight: 700, color: "var(--accent)" }}>
              محل نوشتن و ارسال پیام ({myLabel})
            </label>
            <span className="tiny muted">برای ارسال کلید Enter را بزنید یا دکمهٔ «ارسال پیام» را بفشارید</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              id="ps-peer-chat-input"
              ref={inputRef}
              className="input"
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: 12,
                paddingInline: 14,
                fontSize: 14,
                border: "2px solid var(--accent)",
                background: "var(--panel-2)",
                boxShadow: "0 0 0 3px rgba(14, 116, 144, 0.12)",
              }}
              maxLength={1000}
              placeholder={`اینجا پیام خود را بنویسید (${myLabel})…`}
              value={draft}
              disabled={sending}
              onChange={(e) => onDraftChange(e.target.value)}
              onBlur={() => { void sendTypingBeacon(false); }}
            />
            <button
              type="submit"
              className="btn primary"
              style={{
                minHeight: 44,
                borderRadius: 12,
                paddingInline: 18,
                fontSize: 14,
                fontWeight: 700,
                flexShrink: 0,
              }}
              disabled={sending || !draft.trim()}
            >
              <Icon name="bolt" size={14} /> {sending ? "در حال ارسال…" : "ارسال پیام"}
            </button>
          </div>
        </form>
      </div>
    </Panel>
  );
}
