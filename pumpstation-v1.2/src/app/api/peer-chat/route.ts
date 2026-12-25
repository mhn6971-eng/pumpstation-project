import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { ensureSeed, getAllSettings } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { centralSessionFor, clearCentralSession } from "@/lib/central-session";
import { badRequest, errorResponse, forbidden } from "@/lib/errors";
import { jalaliNow } from "@/lib/jalali";
import { peerFetch } from "@/lib/peer-fetch";
import { peerHealthStatus } from "@/lib/peer-health";
import { parseConfiguredPeerAddress } from "@/lib/peer-target";
import { withSyncActionGate } from "@/lib/sync-pull-gate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CHAT_KEY = "operatorPeerChat";
const MAX_MESSAGES = 150;
const CHAT_TTL_MS = 48 * 60 * 60 * 1000;
const ONLINE_WINDOW_MS = 12_000;
const TYPING_WINDOW_MS = 4_000;
const headers = { "cache-control": "no-store" };

export type PeerChatMessage = {
  id: string;
  fromSystem: 1 | 2;
  senderLabel: string;
  chatterName?: string;
  shiftKey: string;
  text: string;
  at: string;
  ms: number;
};

type TypingInfo = {
  active: boolean;
  at: number;
  chatterName: string;
};

type PeerChatRuntimeState = {
  lastSeenMs: { 1: number; 2: number };
  lastAckMs: { 1: number; 2: number };
  typing: { 1?: TypingInfo; 2?: TypingInfo };
  lastHealthCheckMs: number;
  lastHealthConnected: boolean;
};

const runtimeGlobal = globalThis as typeof globalThis & { __psPeerChatState?: PeerChatRuntimeState };
function getRuntimeState(): PeerChatRuntimeState {
  if (!runtimeGlobal.__psPeerChatState) {
    runtimeGlobal.__psPeerChatState = {
      lastSeenMs: { 1: 0, 2: 0 },
      lastAckMs: { 1: 0, 2: 0 },
      typing: {},
      lastHealthCheckMs: 0,
      lastHealthConnected: false,
    };
  }
  return runtimeGlobal.__psPeerChatState;
}

function pruneExpiredChatMessages(messages: PeerChatMessage[], nowMs = Date.now()): PeerChatMessage[] {
  return messages.filter((m) => Number.isFinite(m.ms) && nowMs - m.ms < CHAT_TTL_MS);
}

async function readLocalChat(): Promise<PeerChatMessage[]> {
  const row = (await db.select().from(settings).where(eq(settings.key, CHAT_KEY)).limit(1))[0];
  if (!row || !Array.isArray(row.value)) return [];
  const valid = row.value.filter((m): m is PeerChatMessage => (
    Boolean(m)
    && typeof m === "object"
    && typeof (m as PeerChatMessage).id === "string"
    && typeof (m as PeerChatMessage).text === "string"
  ));
  const fresh = pruneExpiredChatMessages(valid);
  if (fresh.length !== valid.length) {
    await writeLocalChat(fresh);
  }
  return fresh;
}

async function writeLocalChat(messages: PeerChatMessage[]) {
  const trimmed = pruneExpiredChatMessages(messages).slice(-MAX_MESSAGES);
  await db.insert(settings).values({ key: CHAT_KEY, value: trimmed }).onConflictDoUpdate({
    target: settings.key,
    set: { value: trimmed },
  });
  return trimmed;
}

function defaultChatterName(user: { label: string; members?: string[] }, explicit?: unknown): string {
  if (typeof explicit === "string" && explicit.trim()) {
    return explicit.trim().slice(0, 60);
  }
  const members = (user.members ?? []).map((x) => x.trim()).filter(Boolean);
  if (members.length > 0) return `${user.label} - ${members.join("، ")}`.slice(0, 80);
  return user.label;
}

function buildPresencePayload(readerSystem: 1 | 2, messages: PeerChatMessage[], nowMs = Date.now()) {
  const rt = getRuntimeState();
  const otherSystem: 1 | 2 = readerSystem === 1 ? 2 : 1;
  const maxMsgMs = messages.reduce((acc, m) => Math.max(acc, m.ms || 0), 0);
  rt.lastSeenMs[readerSystem] = nowMs;
  if (maxMsgMs > rt.lastAckMs[readerSystem]) {
    rt.lastAckMs[readerSystem] = maxMsgMs;
  }

  const otherTypingRaw = rt.typing[otherSystem];
  const peerTyping = otherTypingRaw && otherTypingRaw.active && nowMs - otherTypingRaw.at < TYPING_WINDOW_MS
    ? { active: true, system: otherSystem, chatterName: otherTypingRaw.chatterName }
    : { active: false, system: otherSystem, chatterName: "" };

  const system1Online = nowMs - rt.lastSeenMs[1] < ONLINE_WINDOW_MS || rt.lastHealthConnected;
  const system2Online = nowMs - rt.lastSeenMs[2] < ONLINE_WINDOW_MS || rt.lastHealthConnected;
  const peerOnline = otherSystem === 2 ? system2Online : system1Online;

  return {
    peerOnline,
    system1Online,
    system2Online,
    system1AckMs: Math.max(rt.lastAckMs[1], maxMsgMs),
    system2AckMs: rt.lastAckMs[2],
    peerTyping,
  };
}

async function refreshHealthQuick(force = false): Promise<boolean> {
  const rt = getRuntimeState();
  const now = Date.now();
  if (!force && now - rt.lastHealthCheckMs < 4000) {
    return rt.lastHealthConnected;
  }
  rt.lastHealthCheckMs = now;
  try {
    const h = await peerHealthStatus();
    rt.lastHealthConnected = h.status === "connected";
  } catch {
    rt.lastHealthConnected = false;
  }
  return rt.lastHealthConnected;
}

export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401, headers });
    await ensureSeed();

    const url = new URL(request.url);
    const readerHeader = request.headers.get("x-ps-peer-system");
    const readerParam = url.searchParams.get("readerSystem");
    const checkNow = url.searchParams.get("check") === "1";
    const nodeRole = process.env.PUMPSTATION_NODE_ROLE === "secondary" ? "secondary" : "primary";

    if (nodeRole === "primary") {
      const readerSystem: 1 | 2 = readerHeader === "2" || readerParam === "2" ? 2 : 1;
      const messages = await readLocalChat();
      const rt = getRuntimeState();
      if (checkNow || Date.now() - rt.lastHealthCheckMs > 8000) {
        await refreshHealthQuick(checkNow);
      }
      const presence = buildPresencePayload(readerSystem, messages);
      return Response.json(
        {
          ok: true,
          selfSystem: readerSystem,
          connected: true,
          ...presence,
          messages,
        },
        { headers },
      );
    }

    const cached = pruneExpiredChatMessages(await readLocalChat());
    const config = await getAllSettings();
    const target = parseConfiguredPeerAddress(config.system1Address || process.env.PUMPSTATION_PRIMARY_URL || "");
    if (!target) {
      return Response.json({
        ok: true,
        selfSystem: 2,
        connected: false,
        peerOnline: false,
        needsConnect: false,
        error: "نشانی سیستم ۱ هنوز تنظیم نشده است",
        messages: cached,
      }, { headers });
    }
    const session = centralSessionFor(user.key);
    if (!session) {
      return Response.json({
        ok: true,
        selfSystem: 2,
        connected: false,
        peerOnline: false,
        needsConnect: true,
        error: "برای چت زنده با سیستم ۱، اتصال امن را با PIN تأیید کنید",
        messages: cached,
      }, { headers });
    }

    try {
      const resp = await peerFetch(new URL(`/api/peer-chat?readerSystem=2${checkNow ? "&check=1" : ""}`, target), {
        method: "GET",
        timeoutMs: 6000,
        headers: {
          cookie: session.cookie,
          "x-ps-peer-system": "2",
        },
        expectedFingerprint: config.peerTlsFingerprint,
      });
      if (resp.status === 401) {
        clearCentralSession(user.key);
        return Response.json({
          ok: true,
          selfSystem: 2,
          connected: false,
          peerOnline: false,
          needsConnect: true,
          error: "نشست سیستم ۱ منقضی شده؛ دوباره متصل شوید",
          messages: cached,
        }, { headers });
      }
      const data = await resp.json() as {
        ok?: boolean;
        messages?: PeerChatMessage[];
        peerOnline?: boolean;
        system1Online?: boolean;
        system2Online?: boolean;
        system1AckMs?: number;
        system2AckMs?: number;
        peerTyping?: { active: boolean; system: 1 | 2; chatterName?: string };
      };
      if (resp.ok && data.ok && Array.isArray(data.messages)) {
        const fresh = await writeLocalChat(data.messages);
        return Response.json({
          ok: true,
          selfSystem: 2,
          connected: true,
          peerOnline: data.peerOnline ?? true,
          system1Online: data.system1Online ?? true,
          system2Online: true,
          system1AckMs: data.system1AckMs ?? Date.now(),
          system2AckMs: data.system2AckMs ?? Date.now(),
          peerTyping: data.peerTyping ?? { active: false, system: 1, chatterName: "" },
          messages: fresh,
        }, { headers });
      }
    } catch {
      /* return cached history when peer temporarily unreachable */
    }
    return Response.json({
      ok: true,
      selfSystem: 2,
      connected: false,
      peerOnline: false,
      error: "ارتباط با سیستم ۱ موقتاً برقرار نیست",
      messages: cached,
    }, { headers });
  } catch (error) {
    return errorResponse(error, { source: "peer-chat", path: "/api/peer-chat" });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401, headers });
    await ensureSeed();

    const body = await request.json().catch(() => null) as {
      action?: "send" | "typing";
      text?: string;
      fromSystem?: number;
      clientId?: string;
      chatterName?: string;
      typing?: boolean;
    } | null;

    const action = body?.action === "typing" ? "typing" : "send";
    const nodeRole = process.env.PUMPSTATION_NODE_ROLE === "secondary" ? "secondary" : "primary";

    if (action === "typing") {
      const chatterName = defaultChatterName(user, body?.chatterName);
      const typingActive = Boolean(body?.typing);
      if (nodeRole === "secondary") {
        const config = await getAllSettings();
        const target = parseConfiguredPeerAddress(config.system1Address || process.env.PUMPSTATION_PRIMARY_URL || "");
        const session = target ? centralSessionFor(user.key) : null;
        if (target && session) {
          await peerFetch(new URL("/api/peer-chat", target), {
            method: "POST",
            timeoutMs: 3500,
            headers: {
              "content-type": "application/json",
              cookie: session.cookie,
              "x-ps-peer-system": "2",
            },
            body: JSON.stringify({ action: "typing", fromSystem: 2, typing: typingActive, chatterName }),
            expectedFingerprint: config.peerTlsFingerprint,
          }).catch(() => {});
        }
        return Response.json({ ok: true }, { headers });
      }
      const headerPeer = request.headers.get("x-ps-peer-system");
      const fromSystem: 1 | 2 = headerPeer === "2" || body?.fromSystem === 2 ? 2 : 1;
      const rt = getRuntimeState();
      const now = Date.now();
      rt.lastSeenMs[fromSystem] = now;
      rt.typing[fromSystem] = { active: typingActive, at: now, chatterName };
      return Response.json({ ok: true }, { headers });
    }

    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) throw badRequest("متن پیام نمی‌تواند خالی باشد");
    if (text.length > 1000) throw badRequest("طول پیام نباید بیش از ۱۰۰۰ کاراکتر باشد");
    const chatterName = defaultChatterName(user, body?.chatterName);

    if (nodeRole === "secondary") {
      const config = await getAllSettings();
      const target = parseConfiguredPeerAddress(config.system1Address || process.env.PUMPSTATION_PRIMARY_URL || "");
      if (!target) throw badRequest("ابتدا نشانی سیستم ۱ را تنظیم کنید");
      const session = centralSessionFor(user.key);
      if (!session) {
        return Response.json({
          ok: false,
          needsConnect: true,
          error: "برای ارسال پیام به سیستم ۱، اتصال امن را با PIN تأیید کنید",
        }, { status: 401, headers });
      }
      try {
        const resp = await peerFetch(new URL("/api/peer-chat", target), {
          method: "POST",
          timeoutMs: 8000,
          headers: {
            "content-type": "application/json",
            cookie: session.cookie,
            "x-ps-peer-system": "2",
          },
          body: JSON.stringify({ text, fromSystem: 2, clientId: body?.clientId, chatterName }),
          expectedFingerprint: config.peerTlsFingerprint,
        });
        if (resp.status === 401) {
          clearCentralSession(user.key);
          return Response.json({ ok: false, needsConnect: true, error: "نشست سیستم ۱ منقضی شده؛ دوباره متصل شوید" }, { status: 401, headers });
        }
        const data = await resp.json() as {
          ok?: boolean;
          error?: string;
          messages?: PeerChatMessage[];
          message?: PeerChatMessage;
          peerOnline?: boolean;
          system1AckMs?: number;
          system2AckMs?: number;
        };
        if (!resp.ok || !data.ok) {
          return Response.json({ ok: false, error: data.error ?? "ارسال پیام به سیستم ۱ ناموفق بود" }, { status: resp.status, headers });
        }
        if (Array.isArray(data.messages)) await writeLocalChat(data.messages);
        return Response.json({
          ok: true,
          selfSystem: 2,
          connected: true,
          peerOnline: data.peerOnline ?? true,
          system1AckMs: data.system1AckMs ?? Date.now(),
          system2AckMs: data.system2AckMs ?? Date.now(),
          messages: data.messages,
          message: data.message,
        }, { headers });
      } catch {
        return Response.json({ ok: false, error: "ارتباط با سیستم ۱ برقرار نیست؛ پیام ارسال نشد" }, { status: 503, headers });
      }
    }

    // Primary stores the shared conversation directly; also triggers an immediate peer health check
    const headerPeer = request.headers.get("x-ps-peer-system");
    const fromSystem: 1 | 2 = headerPeer === "2" || body?.fromSystem === 2 ? 2 : 1;
    const msgId = typeof body?.clientId === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(body.clientId)
      ? body.clientId
      : randomUUID();

    await refreshHealthQuick(true);

    return await withSyncActionGate(async () => {
      const rt = getRuntimeState();
      const now = Date.now();
      rt.typing[fromSystem] = { active: false, at: now, chatterName };
      const existing = await readLocalChat();
      if (existing.some((m) => m.id === msgId)) {
        const presence = buildPresencePayload(fromSystem, existing, now);
        return Response.json({ ok: true, selfSystem: fromSystem, connected: true, ...presence, messages: existing }, { headers });
      }
      const message: PeerChatMessage = {
        id: msgId,
        fromSystem,
        senderLabel: user.label,
        chatterName,
        shiftKey: user.key,
        text,
        at: jalaliNow(),
        ms: now,
      };
      const messages = await writeLocalChat([...existing, message]);
      const presence = buildPresencePayload(fromSystem, messages, now);
      return Response.json({ ok: true, selfSystem: fromSystem, connected: true, ...presence, messages, message }, { headers });
    });
  } catch (error) {
    return errorResponse(error, { source: "peer-chat", path: "/api/peer-chat" });
  }
}

export async function DELETE() {
  try {
    const user = await getSessionUser();
    if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401, headers });
    if (user.role !== "admin") throw forbidden("پاک‌کردن تاریخچهٔ چت فقط برای مدیر سامانه مجاز است");
    if (process.env.PUMPSTATION_NODE_ROLE === "secondary") {
      throw badRequest("پاک‌کردن تاریخچه فقط از سیستم ۱ امکان‌پذیر است");
    }
    await writeLocalChat([]);
    return Response.json({ ok: true, messages: [] }, { headers });
  } catch (error) {
    return errorResponse(error, { source: "peer-chat", path: "/api/peer-chat" });
  }
}
