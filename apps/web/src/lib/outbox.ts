/**
 * Offline outbox: forms filled in without a connection are kept on this device (IndexedDB) and sent when the
 * connection returns. Each item carries an Idempotency-Key, so a send that reached the server but lost its answer
 * is not saved twice. Items the server refuses (e.g. a missing field) stay in the list with the reason, to be
 * opened again or removed.
 */
import { useEffect, useState } from 'react';
import { get, set } from 'idb-keyval';
import { api, ApiError } from './api';

export type OutboxStatus = 'pending' | 'sending' | 'failed';
export interface OutboxItem {
  id: string;
  key: string;
  path: string;
  body: unknown;
  /** Shown in the list, e.g. "Site diary · 27/11/2026". */
  label: string;
  /** Where the saved record opens (list path of the module). */
  basePath: string;
  createdAt: string;
  status: OutboxStatus;
  error?: string;
}

const KEY = 'tr.outbox';
let items: OutboxItem[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const sentListeners = new Set<(item: OutboxItem, record: { id?: string; number?: string }) => void>();

function emit() {
  items = [...items];
  listeners.forEach((l) => l());
}
async function persist() {
  try {
    await set(KEY, items);
  } catch {
    /* IndexedDB unavailable: the outbox lives in memory until the page closes */
  }
}
async function load() {
  if (loaded) return;
  loaded = true;
  try {
    items = ((await get<OutboxItem[]>(KEY)) ?? []).map((i) => ({ ...i, status: i.status === 'sending' ? 'pending' : i.status }));
    emit();
  } catch {
    /* ignore */
  }
}

/** True when an error means the request never reached the server (no connection). */
export const isOffline = (e: unknown) => (e instanceof ApiError && e.code === 'NETWORK') || (typeof navigator !== 'undefined' && !navigator.onLine);

export async function enqueue(input: { path: string; body: unknown; label: string; basePath: string }) {
  await load();
  items.push({ ...input, id: crypto.randomUUID(), key: `outbox-${crypto.randomUUID()}`, createdAt: new Date().toISOString(), status: 'pending' });
  emit();
  await persist();
  void processOutbox();
}

let running = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 5_000;
function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retryDelay = Math.min(retryDelay * 2, 5 * 60_000);
    void processOutbox();
  }, retryDelay);
}
export async function processOutbox() {
  await load();
  if (running || !navigator.onLine) return;
  running = true;
  try {
    for (const item of items.filter((i) => i.status === 'pending')) {
      item.status = 'sending';
      emit();
      try {
        const rec = await api.postIdempotent<{ id?: string; number?: string }>(item.path, item.body, item.key);
        items = items.filter((i) => i.id !== item.id);
        retryDelay = 5_000;
        sentListeners.forEach((l) => l(item, rec ?? {}));
      } catch (e) {
        // No connection, or a passing server / network problem: keep it and try again shortly.
        const transient = isOffline(e) || (e instanceof ApiError && (e.status >= 500 || e.status === 408 || e.status === 429));
        if (transient) {
          item.status = 'pending';
          emit();
          scheduleRetry();
          break;
        }
        item.status = 'failed';
        item.error = (e as Error).message;
      }
      emit();
      await persist();
    }
  } finally {
    running = false;
  }
}

export function retryOutboxItem(id: string) {
  const it = items.find((i) => i.id === id);
  if (it) {
    it.status = 'pending';
    it.error = undefined;
    emit();
    void persist().then(processOutbox);
  }
}

export function removeOutboxItem(id: string) {
  items = items.filter((i) => i.id !== id);
  emit();
  void persist();
}

/** Calls `fn` each time a queued form reaches the server. */
export function onOutboxSent(fn: (item: OutboxItem, record: { id?: string; number?: string }) => void): () => void {
  sentListeners.add(fn);
  return () => {
    sentListeners.delete(fn);
  };
}

export function useOutbox() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    void load().then(processOutbox);
    const online = () => void processOutbox();
    window.addEventListener('online', online);
    return () => {
      listeners.delete(l);
      window.removeEventListener('online', online);
    };
  }, []);
  return items;
}
