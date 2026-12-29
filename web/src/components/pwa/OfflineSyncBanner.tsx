'use client';

import { useCallback, useEffect, useState } from 'react';
import { WifiOff, RefreshCw, ChevronDown, ChevronUp, Trash2, CloudUpload } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ui/ToastContext';
import {
  OfflineQueueItem,
  flushOfflineQueue,
  listOfflineQueue,
  removeOfflineAction,
  updateOfflineAction,
} from '@/lib/offlineStore';

export function OfflineSyncBanner() {
  const { showToast } = useToast();
  const [isOnline, setIsOnline] = useState(true);
  const [queue, setQueue] = useState<OfflineQueueItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const refreshQueue = useCallback(async () => {
    const items = await listOfflineQueue();
    setQueue(items);
  }, []);

  const runSync = useCallback(
    async (silentIfEmpty = true) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const cur = await listOfflineQueue();
      if (cur.length === 0) {
        if (!silentIfEmpty) showToast('Everything is synced', 'success');
        return;
      }
      setSyncing(true);
      try {
        const res = await flushOfflineQueue(apiFetch);
        await refreshQueue();
        if (res.synced > 0) {
          showToast(
            `Synced ${res.synced} offline action${res.synced === 1 ? '' : 's'}!`,
            res.failed > 0 ? 'warning' : 'success'
          );
        } else if (res.failed > 0) {
          showToast(`${res.failed} offline item(s) need attention`, 'error');
        }
      } finally {
        setSyncing(false);
      }
    },
    [refreshQueue, showToast]
  );

  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    void refreshQueue().then(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        void runSync(true);
      }
    });

    const onOnline = () => {
      setIsOnline(true);
      void runSync(true);
    };
    const onOffline = () => {
      setIsOnline(false);
    };
    const onQueueChange = () => {
      void refreshQueue();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('counterslate:offline-queue-changed', onQueueChange);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('counterslate:offline-queue-changed', onQueueChange);
    };
  }, [refreshQueue, runSync]);

  if (isOnline && queue.length === 0) return null;

  const failedCount = queue.filter((q) => q.status === 'failed').length;

  return (
    <div
      className={`sticky top-0 z-40 border-b px-3 py-2 text-xs transition ${
        !isOnline
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : failedCount > 0
            ? 'border-rose-200 bg-rose-50 text-rose-900'
            : 'border-sky-200 bg-sky-50 text-sky-950'
      }`}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          {!isOnline ? (
            <>
              <WifiOff className="h-4 w-4 text-amber-700" />
              <span>Offline Mode — Bills, DCs, Receipts &amp; Stock-In save locally</span>
            </>
          ) : (
            <>
              <CloudUpload className="h-4 w-4 text-sky-700" />
              <span>
                {queue.length} offline item{queue.length === 1 ? '' : 's'} waiting to sync
                {failedCount > 0 ? ` (${failedCount} failed)` : ''}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isOnline && queue.length > 0 && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void runSync(false)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync Now'}
            </button>
          )}
          {queue.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white/80 px-2 py-1 text-[11px] font-semibold"
            >
              Queue ({queue.length})
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          )}
        </div>
      </div>

      {expanded && queue.length > 0 && (
        <div className="mx-auto mt-2 max-w-7xl divide-y divide-black/10 rounded-xl border border-black/10 bg-white/95 p-2">
          {queue.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[11px]">
              <div className="min-w-0">
                <span className="font-bold text-[#111827]">{item.label}</span>
                <span
                  className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    item.status === 'failed'
                      ? 'bg-rose-100 text-rose-700'
                      : item.status === 'syncing'
                        ? 'bg-sky-100 text-sky-700'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {item.status}
                </span>
                {item.lastError && <p className="mt-0.5 text-rose-600">{item.lastError}</p>}
              </div>
              <div className="flex items-center gap-1.5">
                {isOnline && item.status === 'failed' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await updateOfflineAction(item.id, { status: 'pending', lastError: null });
                      void runSync(false);
                    }}
                    className="rounded-md bg-[#111827] px-2 py-1 text-[10px] font-bold text-white"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void removeOfflineAction(item.id)}
                  className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                  title="Discard queued item"
                >
                  <Trash2 className="h-3 w-3" /> Discard
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
