'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, X, ArrowRight, Trash2, Scissors, Receipt } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';
import { useStaff } from '@/components/AuthGate';
import { useToast } from '@/components/ui/ToastContext';
import { formatINR } from '@/lib/format';

type JobStage = 'design' | 'cnc_cutting' | 'finishing' | 'ready' | 'delivered';

interface JobCard {
  id: string;
  job_number: string;
  party_id: string | null;
  party_name: string;
  item_name: string;
  size_spec: string;
  material_source: 'shop' | 'customer_own';
  design_note: string;
  stage: JobStage;
  due_date: string | null;
  estimated_amount: number;
  created_at: string;
}

const STAGES: Array<{ id: JobStage; label: string; badge: string }> = [
  { id: 'design', label: 'Design', badge: 'bg-slate-100 text-slate-700' },
  { id: 'cnc_cutting', label: 'CNC / Cut', badge: 'bg-amber-50 text-amber-800 border border-amber-200' },
  { id: 'finishing', label: 'Finishing', badge: 'bg-blue-50 text-blue-700 border border-blue-200' },
  { id: 'ready', label: 'Ready', badge: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
  { id: 'delivered', label: 'Delivered', badge: 'bg-[#FBF1EC] text-[#C85A32] border border-[#F2D5C8]' },
];

export function JobCardsTab() {
  const { staff } = useStaff();
  const { showToast } = useToast();
  const [cards, setCards] = useState<JobCard[]>([]);
  const [parties, setParties] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [partyId, setPartyId] = useState('');
  const [itemName, setItemName] = useState('');
  const [sizeSpec, setSizeSpec] = useState('');
  const [materialSource, setMaterialSource] = useState<'shop' | 'customer_own'>('shop');
  const [designNote, setDesignNote] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [estAmount, setEstAmount] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; jobCards: JobCard[] }>('/ops/job-cards');
      setCards(res.jobCards || []);
    } catch {
      setCards([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const supabase = getSupabaseBrowser();
    if (!supabase) return;
    supabase
      .from('parties')
      .select('id, name')
      .eq('client_id', staff.client_id)
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => setParties(data || []));
  }, [load, staff.client_id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim() || !sizeSpec.trim()) {
      showToast('Enter job/item name and size (e.g. 2×2 ft)', 'warning');
      return;
    }
    const party = parties.find((p) => p.id === partyId);
    setSaving(true);
    try {
      await apiFetch('/ops/job-cards', {
        method: 'POST',
        body: JSON.stringify({
          party_id: party?.id || null,
          party_name: party?.name || 'Walk-in',
          item_name: itemName.trim(),
          size_spec: sizeSpec.trim(),
          material_source: materialSource,
          design_note: designNote.trim(),
          due_date: dueDate || null,
          estimated_amount: Number(estAmount) || 0,
        }),
      });
      showToast('Job Card created!', 'success');
      setShowCreate(false);
      setItemName('');
      setSizeSpec('');
      setDesignNote('');
      setDueDate('');
      setEstAmount('');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create Job Card', 'error');
    } finally {
      setSaving(false);
    }
  };

  const advanceStage = async (jc: JobCard) => {
    const idx = STAGES.findIndex((s) => s.id === jc.stage);
    const next = STAGES[Math.min(STAGES.length - 1, idx + 1)];
    if (!next || next.id === jc.stage) return;
    try {
      await apiFetch(`/ops/job-cards/${jc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ stage: next.id }),
      });
      showToast(`${jc.job_number} moved to ${next.label}`, 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update stage', 'error');
    }
  };

  const removeCard = async (id: string) => {
    try {
      await apiFetch(`/ops/job-cards/${id}`, { method: 'DELETE' });
      setCards((prev) => prev.filter((c) => c.id !== id));
      showToast('Job Card removed', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete Job Card', 'error');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">
          Track CNC carving, odd-size door &amp; custom cutting jobs from Design to Delivery.
        </p>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#C85A32]"
        >
          {showCreate ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showCreate ? 'Cancel' : '+ New Job Card'}
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-2.5 rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC] p-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <select
            value={partyId}
            onChange={(e) => setPartyId(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
          >
            <option value="">Walk-in / Select Party…</option>
            {parties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            required
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            placeholder="Job / Item (e.g. CNC Mandir Jali)"
            className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
          />
          <input
            required
            value={sizeSpec}
            onChange={(e) => setSizeSpec(e.target.value)}
            placeholder="Size (e.g. 2×2 ft, 78×33 in)"
            className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
          />
          <select
            value={materialSource}
            onChange={(e) => setMaterialSource(e.target.value as 'shop' | 'customer_own')}
            className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
          >
            <option value="shop">Material: Shop Supply</option>
            <option value="customer_own">Material: Customer&apos;s Own Board</option>
          </select>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
          />
          <input
            type="number"
            min={0}
            value={estAmount}
            onChange={(e) => setEstAmount(e.target.value)}
            placeholder="Est. Amount (₹)"
            className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
          />
          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <input
              value={designNote}
              onChange={(e) => setDesignNote(e.target.value)}
              placeholder="Design / DXF / edge-band / polish note (optional)"
              className="min-w-0 flex-1 rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={saving}
              className="shrink-0 rounded-xl bg-[#C85A32] px-4 py-2 text-xs font-bold text-white hover:bg-[#B24D28]"
            >
              {saving ? 'Saving...' : 'Save Job Card'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-8 text-center text-xs text-slate-400">
          Loading job cards...
        </div>
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-8 text-center text-sm text-slate-500">
          <Scissors className="mx-auto mb-2 h-6 w-6 text-slate-300" />
          No CNC / Custom Job Cards yet. Tap <strong>+ New Job Card</strong> to track odd-size orders.
        </div>
      ) : (
        <div className="space-y-2.5">
          {cards.map((jc) => {
            const st = STAGES.find((s) => s.id === jc.stage) || STAGES[0];
            const idx = STAGES.findIndex((s) => s.id === jc.stage);
            const nextStage = idx < STAGES.length - 1 ? STAGES[idx + 1] : null;
            return (
              <div
                key={jc.id}
                className="flex flex-col gap-2.5 rounded-2xl border border-[#E7E4DC] bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#111827]">{jc.job_number}</span>
                    <span className="text-sm font-semibold text-slate-800">{jc.item_name}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                      {jc.size_spec}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${st.badge}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                    <span>{jc.party_name}</span>
                    <span>
                      {jc.material_source === 'customer_own' ? "Customer's own board" : 'Shop board'}
                    </span>
                    {jc.due_date && <span>Due: {jc.due_date}</span>}
                    {jc.estimated_amount > 0 && (
                      <span className="tabular-nums font-semibold text-slate-700">
                        Est. {formatINR(jc.estimated_amount)}
                      </span>
                    )}
                  </div>
                  {jc.design_note && (
                    <p className="text-[11px] text-slate-500 italic">{jc.design_note}</p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {nextStage && (
                    <button
                      type="button"
                      onClick={() => void advanceStage(jc)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#111827] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#C85A32]"
                    >
                      {nextStage.label} <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                  <Link
                    href="/new-order"
                    className="inline-flex items-center gap-1 rounded-xl border border-[#F2D5C8] bg-[#FBF1EC] px-2.5 py-1.5 text-[11px] font-semibold text-[#C85A32]"
                  >
                    <Receipt className="h-3 w-3" /> Bill Now
                  </Link>
                  <button
                    type="button"
                    onClick={() => void removeCard(jc.id)}
                    aria-label="Delete job card"
                    className="rounded-xl p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
