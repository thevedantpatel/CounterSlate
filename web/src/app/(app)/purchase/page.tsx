'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ReceiptText, ClipboardList, RotateCcw, Wallet, Plus, ArrowRight, Sparkles } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';
import { useStaff } from '@/components/AuthGate';
import { useToast } from '@/components/ui/ToastContext';
import { formatINR } from '@/lib/format';
import { ClientItem } from '@/lib/types';
import { SupplierPayablesPanel } from '@/components/money/OwnerPulseAndPayablesPanel';

type PurchaseTab = 'bills' | 'po' | 'debit_notes' | 'payables';

interface PurchaseBillRow {
  id: string;
  supplier_name: string;
  supplier_gstin?: string | null;
  supplier_inv_no: string;
  bill_date: string;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
}

interface PurchaseOrderRow {
  id: string;
  po_number: string;
  supplier_name: string;
  supplier_gstin?: string | null;
  status: 'pending' | 'received' | 'cancelled';
  total_estimated: number;
  items: Array<{ client_item_id: string; item_name: string; qty: number; uom?: string; unit_rate: number; gst_rate?: number }>;
}

interface DebitNoteRow {
  id: string;
  dn_number: string;
  supplier_name: string;
  original_bill_no?: string | null;
  reason: string;
  amount: number;
  date: string;
}

export default function PurchaseHubPage() {
  const { staff } = useStaff();
  const { showToast } = useToast();

  const [tab, setTab] = useState<PurchaseTab>('bills');
  const [bills, setBills] = useState<PurchaseBillRow[]>([]);
  const [pos, setPos] = useState<PurchaseOrderRow[]>([]);
  const [debitNotes, setDebitNotes] = useState<DebitNoteRow[]>([]);
  const [catalogItems, setCatalogItems] = useState<ClientItem[]>([]);
  const [suppliersList, setSuppliersList] = useState<Array<{ id: string; name: string; gstin?: string | null; party_type?: string | null }>>([]);
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string; is_default?: boolean }>>([]);
  const [receiveGodownId, setReceiveGodownId] = useState('');
  const [loading, setLoading] = useState(true);

  // Unified Purchase Bill form
  const [billFormOpen, setBillFormOpen] = useState(false);
  const [supPartyId, setSupPartyId] = useState('');
  const [supName, setSupName] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supInv, setSupInv] = useState('');
  const [purWithItems, setPurWithItems] = useState(true);
  const [supTaxable, setSupTaxable] = useState('');
  const [supGstPct, setSupGstPct] = useState('18');
  const [purLines, setPurLines] = useState<Array<{ client_item_id: string; qty: number; unit_rate: number; gst_rate: number; shade: string }>>([
    { client_item_id: '', qty: 1, unit_rate: 0, gst_rate: 18, shade: 'STD' },
  ]);
  const [fromPoId, setFromPoId] = useState<string | null>(null);
  const [savingPur, setSavingPur] = useState(false);

  // PO form
  const [poSupName, setPoSupName] = useState('');
  const [poSupGstin, setPoSupGstin] = useState('');
  const [poItemId, setPoItemId] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poRate, setPoRate] = useState('');
  const [savingPo, setSavingPo] = useState(false);

  // Debit Note form
  const [dnSupName, setDnSupName] = useState('');
  const [dnBillNo, setDnBillNo] = useState('');
  const [dnAmount, setDnAmount] = useState('');
  const [dnReason, setDnReason] = useState('Damaged / Returned to Supplier');
  const [savingDn, setSavingDn] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const supabase = getSupabaseBrowser();
    await Promise.all([
      apiFetch<{ ok: boolean; purchases: PurchaseBillRow[] }>('/ops/purchases')
        .then((r) => setBills(r.purchases || []))
        .catch(() => {}),
      apiFetch<{ ok: boolean; purchaseOrders: PurchaseOrderRow[] }>('/ops/purchase-orders')
        .then((r) => setPos(r.purchaseOrders || []))
        .catch(() => {}),
      apiFetch<{ ok: boolean; debitNotes: DebitNoteRow[] }>('/ops/debit-notes')
        .then((r) => setDebitNotes(r.debitNotes || []))
        .catch(() => {}),
      apiFetch<{ ok: boolean; godowns: Array<{ id: string; name: string; is_default?: boolean }> }>('/ops/godowns')
        .then((r) => {
          const list = r.godowns || [];
          setGodowns(list);
          const def = list.find((g) => g.is_default) || list[0];
          if (def) setReceiveGodownId((prev) => prev || def.id);
        })
        .catch(() => {}),
      supabase
        ? supabase
            .from('client_items')
            .select('*')
            .eq('client_id', staff.client_id)
            .eq('is_active', true)
            .order('item_name')
            .limit(250)
            .then(({ data }) => setCatalogItems((data || []) as ClientItem[]))
        : Promise.resolve(),
      supabase
        ? supabase
            .from('parties')
            .select('id, name, gstin, party_type')
            .eq('client_id', staff.client_id)
            .eq('is_active', true)
            .in('party_type', ['supplier', 'both'])
            .order('name')
            .limit(200)
            .then(({ data }) => setSuppliersList((data || []) as Array<{ id: string; name: string; gstin?: string | null; party_type?: string | null }>))
        : Promise.resolve(),
    ]);
    setLoading(false);
  }, [staff.client_id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = purWithItems
      ? purLines
          .filter((l) => l.client_item_id && l.qty > 0)
          .map((l) => {
            const sku = catalogItems.find((c) => c.id === l.client_item_id);
            return {
              client_item_id: l.client_item_id,
              item_name: sku?.item_name || 'Item',
              qty: Number(l.qty),
              uom: sku?.base_uom || 'Nos',
              unit_rate: Number(l.unit_rate || 0),
              gst_rate: Number(l.gst_rate ?? sku?.gst_rate ?? 18),
              batch_shade_code: l.shade || 'STD',
              godown_id: receiveGodownId || undefined,
            };
          })
      : [];

    const taxable = Math.max(0, Number(supTaxable) || 0);
    const gst = Math.round(((taxable * Number(supGstPct || 18)) / 100) * 100) / 100;
    const cgst = Math.round((gst / 2) * 100) / 100;
    const sgst = Math.round((gst - cgst) * 100) / 100;

    setSavingPur(true);
    try {
      const res = await apiFetch<{ stockAddedCount?: number }>('/ops/purchases', {
        method: 'POST',
        body: JSON.stringify({
          godown_id: receiveGodownId || undefined,
          supplier_party_id: supPartyId || undefined,
          supplier_name: supName.trim(),
          supplier_gstin: supGstin.trim() || null,
          supplier_inv_no: supInv.trim(),
          ...(validLines.length > 0
            ? { items: validLines }
            : {
                taxable_amount: taxable,
                cgst_amount: cgst,
                sgst_amount: sgst,
                total_amount: Math.round((taxable + gst) * 100) / 100,
              }),
          po_id: fromPoId || undefined,
        }),
      });
      showToast(
        `Saved Purchase ${supInv}${res.stockAddedCount ? ` · +${res.stockAddedCount} SKU stock added!` : ''}`,
        'success'
      );
      setSupPartyId('');
      setSupName('');
      setSupGstin('');
      setSupInv('');
      setSupTaxable('');
      setFromPoId(null);
      setPurLines([{ client_item_id: '', qty: 1, unit_rate: 0, gst_rate: 18, shade: 'STD' }]);
      setBillFormOpen(false);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save purchase bill', 'error');
    } finally {
      setSavingPur(false);
    }
  };

  const handleSavePo = async (e: React.FormEvent) => {
    e.preventDefault();
    const sku = catalogItems.find((c) => c.id === poItemId);
    if (!poSupName.trim() || !sku || Number(poQty) <= 0) {
      showToast('Select supplier, item & qty', 'warning');
      return;
    }
    setSavingPo(true);
    try {
      await apiFetch('/ops/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplier_name: poSupName.trim(),
          supplier_gstin: poSupGstin.trim() || null,
          items: [
            {
              client_item_id: sku.id,
              item_name: sku.item_name,
              qty: Number(poQty),
              uom: sku.base_uom,
              unit_rate: Number(poRate || sku.mrp || 0),
              gst_rate: Number(sku.gst_rate ?? 18),
            },
          ],
        }),
      });
      showToast('Purchase Order created', 'success');
      setPoSupName('');
      setPoSupGstin('');
      setPoItemId('');
      setPoRate('');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create PO', 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const handleSaveDn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dnSupName.trim() || Number(dnAmount) <= 0) return;
    setSavingDn(true);
    try {
      await apiFetch('/ops/debit-notes', {
        method: 'POST',
        body: JSON.stringify({
          supplier_name: dnSupName.trim(),
          original_bill_no: dnBillNo.trim() || null,
          amount: Number(dnAmount),
          reason: dnReason.trim() || 'Purchase Return',
        }),
      });
      showToast('Debit Note issued', 'success');
      setDnSupName('');
      setDnBillNo('');
      setDnAmount('');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not issue Debit Note', 'error');
    } finally {
      setSavingDn(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Purchase Flow Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E7E4DC] bg-white px-4 py-3">
        <div>
          <p className="text-xs font-bold text-[#111827]">Purchase Flow</p>
          <p className="text-[11px] text-[#5C6470]">
            Purchase Order (PO) → Purchase Bill (Adds Stock + ITC) → Debit Note → Pay Supplier
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/stock"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#F0D2C5] bg-[#FBF1EC] px-3 py-2 text-xs font-bold text-[#C85A32]"
          >
            <Sparkles className="h-3.5 w-3.5" /> AI Scan Bill PDF
          </Link>
          <button
            type="button"
            onClick={() => {
              setTab('bills');
              setBillFormOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#C85A32]"
          >
            <Plus className="h-3.5 w-3.5" /> New Purchase Bill
          </button>
        </div>
      </div>

      {/* 4 Miracle-style Purchase Sub-tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { id: 'bills' as const, label: `Purchase Bills (${bills.length})`, icon: ReceiptText },
          { id: 'po' as const, label: `Purchase Orders (${pos.filter((p) => p.status === 'pending').length})`, icon: ClipboardList },
          { id: 'debit_notes' as const, label: `Debit Notes (${debitNotes.length})`, icon: RotateCcw },
          { id: 'payables' as const, label: 'Supplier Payables', icon: Wallet },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                tab === t.id
                  ? 'border-[#111827] bg-[#111827] text-white'
                  : 'border-[#E7E4DC] bg-white text-[#5C6470] hover:text-[#111827]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Purchase Bills */}
      {tab === 'bills' && (
        <div className="space-y-4">
          {billFormOpen && (
            <form onSubmit={handleSavePurchase} className="rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#111827]">
                  {fromPoId ? 'Converting PO → Purchase Bill' : 'New Purchase Bill (Updates Stock + Payables + GSTR-2B)'}
                </span>
                <div className="flex gap-1 rounded-lg bg-white p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPurWithItems(true)}
                    className={`rounded-md px-2.5 py-1 ${purWithItems ? 'bg-[#111827] text-white' : 'text-[#5C6470]'}`}
                  >
                    Item-wise (Adds Stock)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPurWithItems(false)}
                    className={`rounded-md px-2.5 py-1 ${!purWithItems ? 'bg-[#111827] text-white' : 'text-[#5C6470]'}`}
                  >
                    Quick Totals Only
                  </button>
                </div>
              </div>

              {(suppliersList.length > 0 || godowns.length > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {suppliersList.length > 0 && (
                    <select
                      value={supPartyId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setSupPartyId(id);
                        const found = suppliersList.find((s) => s.id === id);
                        if (found) {
                          setSupName(found.name);
                          setSupGstin(found.gstin || '');
                        }
                      }}
                      className="w-full sm:w-auto rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs font-medium text-[#111827]"
                    >
                      <option value="">Pick saved Supplier (Sundry Creditor) or type below…</option>
                      {suppliersList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} {s.gstin ? `(${s.gstin})` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  {godowns.length > 0 && (
                    <select
                      value={receiveGodownId}
                      onChange={(e) => setReceiveGodownId(e.target.value)}
                      className="w-full sm:w-auto rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs font-semibold text-[#111827]"
                      title="Godown receiving this purchase stock"
                    >
                      {godowns.map((g) => (
                        <option key={g.id} value={g.id}>
                          Godown: {g.name}{g.is_default ? ' (Default)' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input required placeholder="Supplier Name *" value={supName} onChange={(e) => { setSupName(e.target.value); if (supPartyId) setSupPartyId(''); }} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
                <input placeholder="Supplier GSTIN (auto IGST)" value={supGstin} onChange={(e) => setSupGstin(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs uppercase" />
                <input required placeholder="Supplier Bill No. *" value={supInv} onChange={(e) => setSupInv(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
              </div>

              {purWithItems ? (
                <div className="space-y-2">
                  {purLines.map((ln, idx) => (
                    <div key={idx} className="grid grid-cols-12 items-center gap-1.5">
                      <select
                        value={ln.client_item_id}
                        onChange={(e) => {
                          const sku = catalogItems.find((c) => c.id === e.target.value);
                          setPurLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, client_item_id: e.target.value, gst_rate: Number(sku?.gst_rate ?? 18), unit_rate: row.unit_rate || Number(sku?.mrp || 0) }
                                : row
                            )
                          );
                        }}
                        className="col-span-5 rounded-xl border border-[#E7E4DC] bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">Select Item…</option>
                        {catalogItems.map((c) => (
                          <option key={c.id} value={c.id}>{c.item_name} ({c.base_uom})</option>
                        ))}
                      </select>
                      <input type="number" min="1" placeholder="Qty" value={ln.qty} onChange={(e) => setPurLines((p) => p.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) } : r)))} className="col-span-2 rounded-xl border border-[#E7E4DC] bg-white px-2 py-2 text-xs" />
                      <input type="number" min="0" step="any" placeholder="Buy Rate ₹" value={ln.unit_rate || ''} onChange={(e) => setPurLines((p) => p.map((r, i) => (i === idx ? { ...r, unit_rate: Number(e.target.value) } : r)))} className="col-span-3 rounded-xl border border-[#E7E4DC] bg-white px-2 py-2 text-xs" />
                      <input placeholder="Shade" value={ln.shade} onChange={(e) => setPurLines((p) => p.map((r, i) => (i === idx ? { ...r, shade: e.target.value } : r)))} className="col-span-2 rounded-xl border border-[#E7E4DC] bg-white px-2 py-2 text-xs" />
                    </div>
                  ))}
                  <button type="button" onClick={() => setPurLines((p) => [...p, { client_item_id: '', qty: 1, unit_rate: 0, gst_rate: 18, shade: 'STD' }])} className="text-xs font-semibold text-[#C85A32] hover:underline">
                    + Add another item
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <input required type="number" min="1" step="any" placeholder="Taxable ₹ *" value={supTaxable} onChange={(e) => setSupTaxable(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
                  <select value={supGstPct} onChange={(e) => setSupGstPct(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs">
                    <option value="18">18% GST</option>
                    <option value="12">12% GST</option>
                    <option value="5">5% GST</option>
                    <option value="28">28% GST</option>
                    <option value="0">0% GST</option>
                  </select>
                </div>
              )}

              <div className="flex gap-2">
                <button type="submit" disabled={savingPur} className="rounded-xl bg-[#C85A32] px-4 py-2 text-xs font-bold text-white">
                  {savingPur ? 'Saving…' : 'Save Purchase Bill'}
                </button>
                <button type="button" onClick={() => setBillFormOpen(false)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs font-semibold text-[#5C6470]">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="p-8 text-center text-xs text-[#5C6470]">Loading purchase bills…</div>
          ) : bills.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E4DC] bg-white p-8 text-center text-xs text-[#5C6470]">
              No purchase bills yet. Tap <strong>New Purchase Bill</strong> or <strong>AI Scan Bill PDF</strong>.
            </div>
          ) : (
            <div className="divide-y divide-[#E7E4DC] rounded-2xl border border-[#E7E4DC] bg-white">
              {bills.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                  <div>
                    <p className="font-bold text-[#111827]">{b.supplier_name}</p>
                    <p className="text-[#5C6470]">
                      Bill {b.supplier_inv_no} · {b.bill_date} {b.supplier_gstin ? `· ${b.supplier_gstin}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="tabular-nums text-sm font-extrabold text-[#111827]">{formatINR(b.total_amount)}</p>
                    <p className="tabular-nums text-[11px] text-emerald-700">
                      ITC {formatINR(Number(b.cgst_amount || 0) + Number(b.sgst_amount || 0) + Number(b.igst_amount || 0))}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Purchase Orders */}
      {tab === 'po' && (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-4 space-y-4">
          <form onSubmit={handleSavePo} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
            <input required placeholder="Supplier Name *" value={poSupName} onChange={(e) => setPoSupName(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <select value={poItemId} onChange={(e) => setPoItemId(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-2.5 py-2 text-xs">
              <option value="">Select Item *</option>
              {catalogItems.map((c) => (
                <option key={c.id} value={c.id}>{c.item_name}</option>
              ))}
            </select>
            <input required type="number" min="1" placeholder="Qty" value={poQty} onChange={(e) => setPoQty(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <input type="number" min="0" placeholder="Est. Rate ₹" value={poRate} onChange={(e) => setPoRate(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <button type="submit" disabled={savingPo} className="rounded-xl bg-[#111827] px-3 py-2 text-xs font-semibold text-white">
              {savingPo ? 'Saving…' : '+ Create PO'}
            </button>
          </form>

          {pos.length === 0 ? (
            <p className="text-center text-xs text-[#5C6470] py-4">No Purchase Orders yet.</p>
          ) : (
            <div className="space-y-2 border-t border-[#E7E4DC] pt-3">
              {pos.map((po) => (
                <div key={po.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2.5 text-xs">
                  <div>
                    <span className="font-bold text-[#111827]">{po.po_number}</span> · {po.supplier_name} ·{' '}
                    <span className={po.status === 'received' ? 'font-semibold text-emerald-700' : 'font-semibold text-[#C85A32]'}>
                      {po.status.toUpperCase()}
                    </span>
                    <div className="text-[11px] text-[#5C6470]">
                      {po.items.map((i) => `${i.qty} ${i.uom || ''} ${i.item_name}`).join(', ')} · Est. {formatINR(po.total_estimated)}
                    </div>
                  </div>
                  {po.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSupName(po.supplier_name);
                        setSupGstin(po.supplier_gstin || '');
                        setFromPoId(po.id);
                        setPurWithItems(true);
                        setPurLines(
                          po.items.map((i) => ({
                            client_item_id: i.client_item_id,
                            qty: i.qty,
                            unit_rate: i.unit_rate,
                            gst_rate: Number(i.gst_rate ?? 18),
                            shade: 'STD',
                          }))
                        );
                        setTab('bills');
                        setBillFormOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#C85A32] px-3 py-1.5 font-semibold text-white"
                    >
                      Receive → Purchase Bill <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Purchase Returns (Debit Notes) */}
      {tab === 'debit_notes' && (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-4 space-y-4">
          <form onSubmit={handleSaveDn} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
            <input required placeholder="Supplier Name *" value={dnSupName} onChange={(e) => setDnSupName(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <input placeholder="Orig. Bill No." value={dnBillNo} onChange={(e) => setDnBillNo(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <input required type="number" min="1" step="any" placeholder="Amount ₹ *" value={dnAmount} onChange={(e) => setDnAmount(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <input placeholder="Reason" value={dnReason} onChange={(e) => setDnReason(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <button type="submit" disabled={savingDn} className="rounded-xl bg-[#C85A32] px-3 py-2 text-xs font-bold text-white">
              {savingDn ? 'Saving…' : '+ Issue Debit Note'}
            </button>
          </form>

          {debitNotes.length === 0 ? (
            <p className="text-center text-xs text-[#5C6470] py-4">No Debit Notes issued yet.</p>
          ) : (
            <div className="divide-y divide-[#E7E4DC]">
              {debitNotes.map((dn) => (
                <div key={dn.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <span className="font-bold text-[#111827]">{dn.dn_number}</span> · {dn.supplier_name}
                    {dn.original_bill_no ? ` (Bill ${dn.original_bill_no})` : ''}
                    <p className="text-[11px] text-[#5C6470]">{dn.date} · {dn.reason}</p>
                  </div>
                  <span className="tabular-nums font-bold text-emerald-700">−{formatINR(dn.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Supplier Payables */}
      {tab === 'payables' && <SupplierPayablesPanel />}
    </div>
  );
}
