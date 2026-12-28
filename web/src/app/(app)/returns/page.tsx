'use client';

import { BreakageClaimsPanel } from '@/components/returns/BreakageClaimsPanel';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { RotateCcw, Plus, CheckCircle2, AlertOctagon } from 'lucide-react';
import { getSupabaseBrowser } from '@/lib/supabase';
import { formatINR } from '@/lib/format';
import { useStaff } from '@/components/AuthGate';
import { DocumentRow } from '@/lib/types';
import { ReturnItemsModal } from '@/components/modals/ReturnItemsModal';

interface ReturnHistoryRow extends DocumentRow {
  parent_doc?: { doc_number: string | null } | null;
  document_items?: Array<{
    id: string;
    item_id: string;
    batch_id: string | null;
    shade_code: string | null;
    qty: number;
    uom: string;
    unit_rate: number;
    gst_rate: number;
    line_total: number;
    return_condition?: 'good' | 'damaged' | null;
    client_items?: { item_name: string } | null;
  }>;
}

function ReturnsLogContent() {
  const { staff } = useStaff();
  const searchParams = useSearchParams();
  const preselectedDocId = searchParams.get('doc') || '';

  const [completedDocs, setCompletedDocs] = useState<DocumentRow[]>([]);
  const [returnHistory, setReturnHistory] = useState<ReturnHistoryRow[]>([]);
  const [modalOpen, setModalOpen] = useState(Boolean(preselectedDocId));

  const loadData = useCallback(async () => {
    const supabase = getSupabaseBrowser();
    if (!supabase) return;

    const [{ data: orders }, { data: returns }] = await Promise.all([
      supabase
        .from('documents')
        .select(
          '*, parties!documents_party_id_fkey(name, gstin, phone), document_items(*, client_items(item_name))'
        )
        .eq('client_id', staff.client_id)
        .in('doc_type', ['challan', 'invoice'])
        .eq('status', 'approved')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('documents')
        .select(
          '*, parties!documents_party_id_fkey(name, gstin, phone), document_items(id, item_id, batch_id, shade_code, qty, uom, unit_rate, gst_rate, line_total, return_condition, client_items(item_name))'
        )
        .eq('client_id', staff.client_id)
        .eq('doc_type', 'return')
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    setCompletedDocs((orders || []) as DocumentRow[]);
    setReturnHistory((returns || []) as ReturnHistoryRow[]);
  }, [staff.client_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Track site leftovers &amp; tempo damage separately from sellable stock.
        </p>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#C85A32] px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-[#C85A32]/20 hover:bg-[#B24D28]"
        >
          <Plus className="h-3.5 w-3.5" />
          Log Return
        </button>
      </div>

      {returnHistory.length === 0 ? (
        <div className="rounded-3xl border border-slate-200/80 bg-white p-10 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
            <RotateCcw className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-sm font-bold text-slate-900">No Returns Logged Yet</h3>
          <p className="mt-1 text-xs text-slate-500">
            Tap <strong>Log Return</strong> whenever material comes back from a site or tempo.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {returnHistory.map((r) => {
            const party = Array.isArray(r.parties) ? r.parties[0] : r.parties;
            const lines = r.document_items || [];
            const isDamaged = lines.some((l) => l.return_condition === 'damaged');

            return (
              <div
                key={r.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums text-sm font-extrabold text-slate-900">
                        {r.doc_number || 'RET'}
                      </span>
                      {isDamaged ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
                          <AlertOctagon className="h-3 w-3" /> Damaged
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> Good Stock
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-semibold text-slate-700">
                      {party?.name || 'Party'}
                    </p>
                  </div>

                  <div className="tabular-nums text-right">
                    <p className="text-sm font-extrabold text-slate-900">
                      {formatINR(r.total_amount)}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(r.created_at).toLocaleDateString('en-IN')}
                    </p>
                  </div>
                </div>

                {lines.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {lines.map((l) => {
                      const ci = Array.isArray(l.client_items)
                        ? l.client_items[0]
                        : l.client_items;
                      return (
                        <span
                          key={l.id}
                          className="tabular-nums rounded-xl bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700"
                        >
                          {ci?.item_name || 'Item'} × {l.qty} {l.uom}
                        </span>
                      );
                    })}
                  </div>
                )}

                {r.return_note && (
                  <p className="mt-2.5 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <strong className="text-slate-800">Note:</strong> {r.return_note}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <BreakageClaimsPanel />

      <DebitNotesPanel />

      <ReturnItemsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        completedDocs={completedDocs}
        initialDocId={preselectedDocId}
        onProcessed={loadData}
      />
    </div>
  );
}

function DebitNotesPanel() {
  const [notes, setNotes] = useState<Array<{ id: string; dn_number: string; supplier_name: string; original_bill_no?: string | null; reason: string; amount: number; date: string }>>([]);
  const [open, setOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [billNo, setBillNo] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('Damaged / Returned to Supplier');
  const [saving, setSaving] = useState(false);

  const loadNotes = useCallback(async () => {
    try {
      const { apiFetch } = await import('@/lib/api');
      const res = await apiFetch<{ ok: boolean; debitNotes: typeof notes }>('/ops/debit-notes');
      setNotes(res.debitNotes || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim() || Number(amount) <= 0) return;
    setSaving(true);
    try {
      const { apiFetch } = await import('@/lib/api');
      await apiFetch('/ops/debit-notes', {
        method: 'POST',
        body: JSON.stringify({
          supplier_name: supName.trim(),
          original_bill_no: billNo.trim() || null,
          amount: Number(amount),
          reason: reason.trim() || 'Purchase Return',
        }),
      });
      setSupName('');
      setBillNo('');
      setAmount('');
      setOpen(false);
      await loadNotes();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-3xl border border-slate-200/80 bg-white p-5 space-y-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Purchase Returns (Debit Notes)</h3>
          <p className="text-xs text-slate-500">Return goods to suppliers or log rate differences (reduces Supplier Payables).</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Plus className="h-3.5 w-3.5" /> {open ? 'Close' : 'New Debit Note'}
        </button>
      </div>

      {open && (
        <form onSubmit={handleSave} className="grid grid-cols-1 gap-2 rounded-2xl border border-[#E7E4DC] bg-[#FAF9F6] p-3 sm:grid-cols-5">
          <input required placeholder="Supplier Name *" value={supName} onChange={(e) => setSupName(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
          <input placeholder="Orig. Bill No." value={billNo} onChange={(e) => setBillNo(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
          <input required type="number" min="1" step="any" placeholder="Amount ₹ *" value={amount} onChange={(e) => setAmount(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
          <input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
          <button type="submit" disabled={saving} className="rounded-xl bg-[#C85A32] px-3 py-2 text-xs font-bold text-white">
            {saving ? 'Saving…' : 'Issue Debit Note'}
          </button>
        </form>
      )}

      {notes.length > 0 && (
        <div className="divide-y divide-slate-100">
          {notes.slice(0, 10).map((dn) => (
            <div key={dn.id} className="flex items-center justify-between py-2.5 text-xs">
              <div>
                <span className="font-bold text-slate-900">{dn.dn_number}</span> · {dn.supplier_name}
                {dn.original_bill_no ? ` (Bill ${dn.original_bill_no})` : ''}
                <p className="text-[11px] text-slate-500">{dn.date} · {dn.reason}</p>
              </div>
              <span className="tabular-nums font-bold text-emerald-700">−{formatINR(dn.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ReturnsPage() {
  return (
    <Suspense fallback={<p className="text-xs text-slate-500">Loading returns log...</p>}>
      <ReturnsLogContent />
    </Suspense>
  );
}
