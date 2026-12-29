'use client';

import { useCallback, useEffect, useState } from 'react';
import { Scissors, X, Layers } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ui/ToastContext';
import { ClientItem } from '@/lib/types';

interface OffcutBatch {
  id: string;
  item_id: string;
  godown_id?: string | null;
  batch_shade_code: string;
  rack_location: string | null;
  qty_available: number;
  client_items?: { item_name?: string; brand?: string | null; base_uom?: string } | Array<{ item_name?: string; brand?: string | null; base_uom?: string }>;
}

interface OffcutRackModalProps {
  open: boolean;
  onClose: () => void;
  items: ClientItem[];
  godowns: Array<{ id: string; name: string }>;
  onSaved: () => Promise<void>;
}

export function OffcutRackModal({ open, onClose, items, godowns, onSaved }: OffcutRackModalProps) {
  const { showToast } = useToast();
  const [offcuts, setOffcuts] = useState<OffcutBatch[]>([]);
  const [loading, setLoading] = useState(false);

  const [itemId, setItemId] = useState('');
  const [godownId, setGodownId] = useState('');
  const [sourceSheets, setSourceSheets] = useState('1');
  const [sheetLenFt, setSheetLenFt] = useState('8');
  const [sheetWidFt, setSheetWidFt] = useState('4');
  const [cutSqFt, setCutSqFt] = useState('4');
  const [offcutLenFt, setOffcutLenFt] = useState('6');
  const [offcutWidFt, setOffcutWidFt] = useState('4');
  const [saving, setSaving] = useState(false);

  const loadOffcuts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; offcuts: OffcutBatch[] }>('/stock/offcuts');
      setOffcuts(res.offcuts || []);
    } catch {
      setOffcuts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadOffcuts();
    if (!godownId && godowns.length > 0) setGodownId(godowns[0].id);
  }, [open, loadOffcuts, godownId, godowns]);

  if (!open) return null;

  const stockItems = items.filter((i) => !i.is_service);
  const sheetSqFt = Math.max(0, (Number(sheetLenFt) || 0) * (Number(sheetWidFt) || 0));
  const usedSqFt = Math.max(0, Number(cutSqFt) || 0);
  const offcutSqFt = Math.max(0, (Number(offcutLenFt) || 0) * (Number(offcutWidFt) || 0));
  const wastageSqFt = Math.max(0, Math.round((sheetSqFt - usedSqFt - offcutSqFt) * 100) / 100);

  const handleCutSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemId) {
      showToast('Pick a board / sheet item to cut', 'warning');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        offcut_batch_code: string | null;
        offcut_sqft: number;
        wastage_sqft: number;
        source_balance_after: number;
      }>('/stock/cut-sheet', {
        method: 'POST',
        body: JSON.stringify({
          item_id: itemId,
          godown_id: godownId || null,
          source_sheets: Number(sourceSheets) || 1,
          sheet_length_ft: Number(sheetLenFt) || 8,
          sheet_width_ft: Number(sheetWidFt) || 4,
          cut_sqft: usedSqFt,
          offcut_length_ft: Number(offcutLenFt) || 0,
          offcut_width_ft: Number(offcutWidFt) || 0,
          offcut_qty: 1,
        }),
      });
      const offMsg = res.offcut_batch_code ? ` · Saved ${res.offcut_batch_code}` : '';
      showToast(`Cut recorded! Wastage: ${res.wastage_sqft} SqFt${offMsg}`, 'success');
      await Promise.all([loadOffcuts(), onSaved()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not record sheet cut', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-5 shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FBF1EC] text-[#C85A32]">
              <Scissors className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Cut Sheet &amp; Offcut Rack</h2>
              <p className="text-xs text-slate-500">
                Deduct a full sheet, save the usable leftover piece, and track cutting wastage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleCutSheet} className="space-y-3 rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC] p-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <select
              required
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs font-medium"
            >
              <option value="">Select Board / Ply / HDHMR Sheet…</option>
              {stockItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.brand ? `${it.brand} — ` : ''}{it.item_name}
                </option>
              ))}
            </select>

            {godowns.length > 0 && (
              <select
                value={godownId}
                onChange={(e) => setGodownId(e.target.value)}
                className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs font-medium"
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    Godown: {g.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <label className="text-[10px] font-semibold text-slate-600">
              Full Sheets
              <input
                type="number"
                min={0.5}
                step="any"
                value={sourceSheets}
                onChange={(e) => setSourceSheets(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-[#E7E4DC] bg-white px-2 py-1.5 text-xs font-bold"
              />
            </label>
            <label className="text-[10px] font-semibold text-slate-600">
              Sheet L×W (ft)
              <div className="mt-0.5 flex gap-1">
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={sheetLenFt}
                  onChange={(e) => setSheetLenFt(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#E7E4DC] bg-white px-1.5 py-1.5 text-xs font-bold"
                />
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={sheetWidFt}
                  onChange={(e) => setSheetWidFt(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#E7E4DC] bg-white px-1.5 py-1.5 text-xs font-bold"
                />
              </div>
            </label>
            <label className="text-[10px] font-semibold text-slate-600">
              Cut Used (SqFt)
              <input
                type="number"
                min={0}
                step="any"
                value={cutSqFt}
                onChange={(e) => setCutSqFt(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-[#E7E4DC] bg-white px-2 py-1.5 text-xs font-bold"
              />
            </label>
            <label className="text-[10px] font-semibold text-slate-600">
              Offcut L×W (ft)
              <div className="mt-0.5 flex gap-1">
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={offcutLenFt}
                  onChange={(e) => setOffcutLenFt(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#E7E4DC] bg-white px-1.5 py-1.5 text-xs font-bold"
                />
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={offcutWidFt}
                  onChange={(e) => setOffcutWidFt(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#E7E4DC] bg-white px-1.5 py-1.5 text-xs font-bold"
                />
              </div>
            </label>
            <div className="flex flex-col justify-end">
              <button
                type="submit"
                disabled={saving}
                className="h-[34px] rounded-xl bg-[#C85A32] px-3 text-xs font-bold text-white hover:bg-[#B24D28] disabled:opacity-60"
              >
                {saving ? 'Cutting...' : 'Record Cut'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-700">
            <span>Sheet: <strong>{sheetSqFt} SqFt</strong></span>
            <span>Used: <strong>{usedSqFt} SqFt</strong></span>
            <span>Saved Offcut: <strong className="text-emerald-700">{offcutSqFt} SqFt</strong></span>
            <span>Wastage: <strong className={wastageSqFt > 0 ? 'text-rose-600' : 'text-slate-600'}>{wastageSqFt} SqFt</strong></span>
          </div>
        </form>

        <div className="mt-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            <Layers className="h-3.5 w-3.5" /> Available Offcuts in Rack ({offcuts.length})
          </h3>
          {loading ? (
            <p className="py-6 text-center text-xs text-slate-400">Loading offcut rack…</p>
          ) : offcuts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500">
              No saved offcuts yet. Record a sheet cut above to store reusable remnants.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white">
              {offcuts.map((oc) => {
                const ci = Array.isArray(oc.client_items) ? oc.client_items[0] : oc.client_items;
                return (
                  <div key={oc.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">
                        {ci?.brand ? `${ci.brand} · ` : ''}{ci?.item_name || 'Board'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Rack: {oc.rack_location || 'OFFCUT-RACK'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full border border-[#F2D5C8] bg-[#FBF1EC] px-2.5 py-0.5 text-[11px] font-bold text-[#C85A32]">
                        {oc.batch_shade_code}
                      </span>
                      <span className="tabular-nums rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                        {oc.qty_available} pcs
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
