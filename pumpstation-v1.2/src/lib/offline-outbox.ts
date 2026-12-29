"use client";

/**
 * Encrypted, browser-profile-persistent replication outbox. Every node
 * (primary and secondary alike) queues its own writes here so they can be
 * replayed to the peer; the peer's mirror pull brings its writes back.
 * This module only stores requests; transport/replay must never guess
 * whether an ambiguous request was committed.
 */
export type OutboxEvent = {
  id: string;
  action: string;
  payload: Record<string, unknown>;
  shiftKey: string;
  createdAt: number;
  status?: "pending" | "conflict";
  lastError?: string;
};

type StoredEnvelope = { id: string; createdAt: number; iv: ArrayBuffer; ciphertext: ArrayBuffer; status: "pending" | "conflict"; lastError?: string };
type KeyRow = { id: "device-key"; key: CryptoKey };
const DB_NAME = "pumpstation-secondary-outbox";
const DB_VERSION = 1;
const EVENTS = "events";
const KEYS = "keys";
let dbPromise: Promise<IDBDatabase> | null = null;
let keyPromise: Promise<CryptoKey> | null = null;

const READ_ONLY_CALLS = new Set([
  "audit.verify", "backup.bundle.files", "backup.bundle.verify", "backup.delete", "backup.files",
  "backup.verify", "data.stats", "mirror.status", "session.list", "totp.status",
]);

export function shouldQueueAction(action: string) {
  return !READ_ONLY_CALLS.has(action);
}

export function shouldQueueCall(action: string) {
  return shouldQueueAction(action);
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("حافظهٔ محلی امن مرورگر در دسترس نیست"));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(EVENTS)) database.createObjectStore(EVENTS, { keyPath: "id" });
      if (!database.objectStoreNames.contains(KEYS)) database.createObjectStore(KEYS, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { dbPromise = null; reject(request.error ?? new Error("بازکردن صف محلی ناموفق بود")); };
    request.onblocked = () => { dbPromise = null; reject(new Error("بستن تب‌های دیگر برای آماده‌سازی صف محلی لازم است")); };
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("عملیات صف محلی ناموفق بود"));
  });
}

async function getKey(): Promise<CryptoKey> {
  if (keyPromise) return keyPromise;
  keyPromise = (async () => {
    if (!globalThis.crypto?.subtle) throw new Error("رمزنگاری مرورگر در دسترس نیست؛ ثبت آفلاین فعال نشد");
    const database = await openDb();
    const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const tx = database.transaction(KEYS, "readonly");
      const req = tx.objectStore(KEYS).get("device-key") as IDBRequest<KeyRow | undefined>;
      req.onsuccess = () => resolve(req.result?.key);
      req.onerror = () => reject(req.error ?? new Error("خواندن کلید صف ناموفق بود"));
    });
    if (existing) return existing;
    const generated = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    // Use add rather than put: if two tabs race to initialize, only the winner's
    // key is retained; the loser reloads that key before encrypting any payload.
    try {
      const tx = database.transaction(KEYS, "readwrite");
      await requestResult(tx.objectStore(KEYS).add({ id: "device-key", key: generated } satisfies KeyRow));
      return generated;
    } catch {
      const tx = database.transaction(KEYS, "readonly");
      const winner = await requestResult(tx.objectStore(KEYS).get("device-key") as IDBRequest<KeyRow | undefined>);
      if (winner?.key) return winner.key;
      throw new Error("ساخت کلید رمزنگاری صف محلی ناموفق بود");
    }
  })();
  try { return await keyPromise; } catch (error) { keyPromise = null; throw error; }
}

/** Pure AES-GCM helpers are exported for deterministic synthetic tests. */
export async function encryptOutboxEvent(event: OutboxEvent, key: CryptoKey, iv = crypto.getRandomValues(new Uint8Array(12))) {
  const plaintext = new TextEncoder().encode(JSON.stringify(event));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return { id: event.id, createdAt: event.createdAt, iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength), ciphertext, status: "pending" } satisfies StoredEnvelope;
}

export async function decryptOutboxEvent(envelope: StoredEnvelope, key: CryptoKey): Promise<OutboxEvent> {
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: envelope.iv }, key, envelope.ciphertext);
  const parsed: unknown = JSON.parse(new TextDecoder().decode(plaintext));
  if (!parsed || typeof parsed !== "object") throw new Error("رکورد صف محلی خراب است");
  const event = parsed as Partial<OutboxEvent>;
  if (event.id !== envelope.id || typeof event.action !== "string" || typeof event.shiftKey !== "string" || !event.payload || typeof event.payload !== "object") {
    throw new Error("ساختار رکورد صف محلی معتبر نیست");
  }
  return event as OutboxEvent;
}

export async function enqueueOutboxEvent(event: OutboxEvent) {
  const key = await getKey();
  const envelope = await encryptOutboxEvent(event, key);
  const database = await openDb();
  const tx = database.transaction(EVENTS, "readwrite");
  await requestResult(tx.objectStore(EVENTS).put(envelope));
  return countOutboxEvents();
}

export async function listOutboxEvents(): Promise<OutboxEvent[]> {
  const database = await openDb();
  const rows = await requestResult(database.transaction(EVENTS, "readonly").objectStore(EVENTS).getAll() as IDBRequest<StoredEnvelope[]>);
  if (!rows.length) return [];
  const key = await getKey();
  const result: OutboxEvent[] = [];
  for (const row of rows.sort((a, b) => a.createdAt - b.createdAt)) result.push({ ...await decryptOutboxEvent(row, key), status: row.status ?? "pending", lastError: row.lastError });
  return result;
}

export async function removeOutboxEvent(id: string) {
  const database = await openDb();
  const tx = database.transaction(EVENTS, "readwrite");
  await requestResult(tx.objectStore(EVENTS).delete(id));
  return countOutboxEvents();
}

export async function markOutboxConflict(id: string, error: string) {
  const database = await openDb();
  const tx = database.transaction(EVENTS, "readwrite");
  const store = tx.objectStore(EVENTS);
  const row = await requestResult(store.get(id) as IDBRequest<StoredEnvelope | undefined>);
  if (!row) return countOutboxEvents();
  row.status = "conflict";
  row.lastError = error.trim().slice(0, 300);
  await requestResult(store.put(row));
  return countOutboxEvents();
}

export async function retryOutboxEvent(id: string) {
  const database = await openDb();
  const tx = database.transaction(EVENTS, "readwrite");
  const store = tx.objectStore(EVENTS);
  const row = await requestResult(store.get(id) as IDBRequest<StoredEnvelope | undefined>);
  if (!row) return countOutboxEvents();
  row.status = "pending";
  delete row.lastError;
  await requestResult(store.put(row));
  return countOutboxEvents();
}

export async function countOutboxEvents() {
  const database = await openDb();
  return requestResult(database.transaction(EVENTS, "readonly").objectStore(EVENTS).count());
}
