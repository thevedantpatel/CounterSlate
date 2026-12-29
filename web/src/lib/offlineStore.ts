'use client';

const DB_NAME = 'counterslate_offline_v1';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';
const STORE_QUEUE = 'queue';
const LS_SNAPSHOT_PREFIX = 'cs_off_snap:';
const LS_QUEUE_KEY = 'cs_off_queue_v1';

export type OfflineActionKind = 'order' | 'receipt' | 'stock_adjust';

export interface OfflineQueueItem {
  id: string;
  kind: OfflineActionKind;
  createdAt: string;
  label: string;
  payload: Record<string, unknown>;
  meta?: {
    approveNow?: boolean;
    instantCash?: { bank_account_id: string; payment_mode: string } | null;
  };
  status: 'pending' | 'syncing' | 'failed';
  lastError?: string | null;
}

function hasIdb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /failed to fetch|networkerror|load failed|network request failed|offline|err_internet_disconnected/i.test(
    msg
  );
}

export function notifyOfflineQueueChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('counterslate:offline-queue-changed'));
}

export async function saveOfflineSnapshot(key: string, value: unknown): Promise<void> {
  if (typeof window === 'undefined') return;
  const entry = { key, value, updatedAt: Date.now() };
  if (hasIdb()) {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
        tx.objectStore(STORE_SNAPSHOTS).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return;
    } catch {
      // Fall back to localStorage below
    }
  }
  try {
    window.localStorage.setItem(`${LS_SNAPSHOT_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors
  }
}

export async function readOfflineSnapshot<T>(key: string): Promise<T | null> {
  if (typeof window === 'undefined') return null;
  if (hasIdb()) {
    try {
      const db = await openDb();
      const result = await new Promise<{ key: string; value: T } | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
        const req = tx.objectStore(STORE_SNAPSHOTS).get(key);
        req.onsuccess = () => resolve(req.result as { key: string; value: T } | undefined);
        req.onerror = () => reject(req.error);
      });
      db.close();
      if (result && result.value !== undefined) return result.value;
    } catch {
      // Fall back to localStorage
    }
  }
  try {
    const raw = window.localStorage.getItem(`${LS_SNAPSHOT_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value?: T };
    return parsed?.value ?? null;
  } catch {
    return null;
  }
}

export async function listOfflineQueue(): Promise<OfflineQueueItem[]> {
  if (typeof window === 'undefined') return [];
  if (hasIdb()) {
    try {
      const db = await openDb();
      const items = await new Promise<OfflineQueueItem[]>((resolve, reject) => {
        const tx = db.transaction(STORE_QUEUE, 'readonly');
        const req = tx.objectStore(STORE_QUEUE).getAll();
        req.onsuccess = () => resolve((req.result as OfflineQueueItem[]) || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch {
      // Fall back to localStorage
    }
  }
  try {
    const raw = window.localStorage.getItem(LS_QUEUE_KEY);
    if (!raw) return [];
    const items = JSON.parse(raw) as OfflineQueueItem[];
    return Array.isArray(items) ? items.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
  } catch {
    return [];
  }
}

async function saveQueueFallback(items: OfflineQueueItem[]): Promise<void> {
  try {
    window.localStorage.setItem(LS_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export async function enqueueOfflineAction(
  item: Omit<OfflineQueueItem, 'id' | 'createdAt' | 'status'>
): Promise<OfflineQueueItem> {
  const full: OfflineQueueItem = {
    ...item,
    id:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `off-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    status: 'pending',
    lastError: null,
  };
  if (hasIdb()) {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        tx.objectStore(STORE_QUEUE).put(full);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      notifyOfflineQueueChanged();
      return full;
    } catch {
      // fall back
    }
  }
  const existing = await listOfflineQueue();
  await saveQueueFallback([...existing, full]);
  notifyOfflineQueueChanged();
  return full;
}

export async function updateOfflineAction(
  id: string,
  patch: Partial<OfflineQueueItem>
): Promise<void> {
  if (hasIdb()) {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        const store = tx.objectStore(STORE_QUEUE);
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const cur = getReq.result as OfflineQueueItem | undefined;
          if (cur) store.put({ ...cur, ...patch });
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      notifyOfflineQueueChanged();
      return;
    } catch {
      // fall back
    }
  }
  const existing = await listOfflineQueue();
  await saveQueueFallback(existing.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  notifyOfflineQueueChanged();
}

export async function removeOfflineAction(id: string): Promise<void> {
  if (hasIdb()) {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        tx.objectStore(STORE_QUEUE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      notifyOfflineQueueChanged();
      return;
    } catch {
      // fall back
    }
  }
  const existing = await listOfflineQueue();
  await saveQueueFallback(existing.filter((it) => it.id !== id));
  notifyOfflineQueueChanged();
}

let activeFlush = false;

export async function flushOfflineQueue(
  apiFetchFn: <T>(path: string, init?: RequestInit) => Promise<T>
): Promise<{ synced: number; failed: number; remaining: number }> {
  if (typeof window === 'undefined' || activeFlush) {
    const q = await listOfflineQueue();
    return { synced: 0, failed: 0, remaining: q.length };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await listOfflineQueue();
    return { synced: 0, failed: 0, remaining: q.length };
  }

  activeFlush = true;
  let synced = 0;
  let failed = 0;

  try {
    const items = await listOfflineQueue();
    for (const item of items) {
      if (item.status === 'syncing') continue;
      await updateOfflineAction(item.id, { status: 'syncing', lastError: null });
      try {
        if (item.kind === 'order') {
          const created = await apiFetchFn<{ ok: boolean; document?: { id: string } }>('/orders', {
            method: 'POST',
            body: JSON.stringify(item.payload),
          });
          if (item.meta?.approveNow && created?.document?.id) {
            await apiFetchFn('/orders/approve', {
              method: 'POST',
              body: JSON.stringify({
                document_id: created.document.id,
                ...(item.meta.instantCash ? { instant_cash: item.meta.instantCash } : {}),
              }),
            });
          }
        } else if (item.kind === 'receipt') {
          await apiFetchFn('/accounts/vouchers', {
            method: 'POST',
            body: JSON.stringify(item.payload),
          });
        } else if (item.kind === 'stock_adjust') {
          await apiFetchFn('/stock/adjust', {
            method: 'POST',
            body: JSON.stringify(item.payload),
          });
        }
        await removeOfflineAction(item.id);
        synced += 1;
      } catch (err) {
        if (isNetworkError(err)) {
          await updateOfflineAction(item.id, { status: 'pending', lastError: null });
          break;
        }
        await updateOfflineAction(item.id, {
          status: 'failed',
          lastError: err instanceof Error ? err.message : 'Sync failed',
        });
        failed += 1;
      }
    }
  } finally {
    activeFlush = false;
  }

  const remaining = (await listOfflineQueue()).length;
  notifyOfflineQueueChanged();
  return { synced, failed, remaining };
}
