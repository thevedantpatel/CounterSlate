'use client';

import { useCallback, useEffect, useState } from 'react';
import { Warehouse, AlertTriangle, Plus, ReceiptText, ArrowRightLeft, ClipboardList, SlidersHorizontal, ArrowRight } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';
import { useStaff } from '@/components/AuthGate';
import { formatINR } from '@/lib/format';
import { useToast } from '@/components/ui/ToastContext';
import { ClientItem } from '@/lib/types';

interface Godown {
  id: string;
  name: string;
  address: string | null;
  is_default: boolean;
}

interface DeadItem {
  id: string;
  item_name: string;
  brand: string | null;
  uom: string;
  qty: number;
  est_value: number;
}

interface BatchOption {
  id: string;
  batch_shade_code: string | null;
  qty_available: number;
  client_items?: { item_name?: string } | Array<{ item_name?: string }> | null;
}

interface PurchaseOrderRow {
  id: string;
  po_number: string;
  supplier_name: string;
  supplier_gstin?: string | null;
  expected_date?: string | null;
  status: 'pending' | 'received' | 'cancelled';
  total_estimated: number;
  items: Array<{ client_item_id: string; item_name: string; qty: number; uom?: string; unit_rate: number; gst_rate?: number }>;
}

export function GodownsAndDeadStockPanel() {
  const { staff } = useStaff();
  const { showToast } = useToast();
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [deadItems, setDeadItems] = useState<DeadItem[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [catalogItems, setCatalogItems] = useState<ClientItem[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRow[]>([]);
  const [newName, setNewName] = useState('');
  const [trBatchId, setTrBatchId] = useState('');
  const [trToGodownId, setTrToGodownId] = useState('');
  const [trQty, setTrQty] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [openSection, setOpenSection] = useState<'none' | 'godowns' | 'dead' | 'purchase' | 'po' | 'audit'>('none');

  // Unified Purchase Bill state
  const [supName, setSupName] = useState('');
  const [supGstin, setSupGstin] = useState('');
  const [supInv, setSupInv] = useState('');
  const [supTaxable, setSupTaxable] = useState('');
  const [supGstPct, setSupGstPct] = useState('18');
  const [purWithItems, setPurWithItems] = useState(true);
  const [purLines, setPurLines] = useState<Array<{ client_item_id: string; qty: number; unit_rate: number; gst_rate: number; shade: string }>>([
    { client_item_id: '', qty: 1, unit_rate: 0, gst_rate: 18, shade: 'STD' },
  ]);
  const [fromPoId, setFromPoId] = useState<string | null>(null);
  const [savingPur, setSavingPur] = useState(false);

  // PO creation state
  const [poSupName, setPoSupName] = useState('');
  const [poSupGstin, setPoSupGstin] = useState('');
  const [poItemId, setPoItemId] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poRate, setPoRate] = useState('');
  const [savingPo, setSavingPo] = useState(false);

  // Stock Audit state
  const [auditItemId, setAuditItemId] = useState('');
  const [auditDelta, setAuditDelta] = useState('');
  const [auditReason, setAuditReason] = useState('Physical Stock Count');
  const [savingAudit, setSavingAudit] = useState(false);

  const load = useCallback(async () => {
    apiFetch<{ ok: boolean; godowns: Godown[] }>('/ops/godowns').then((r) => setGodowns(r.godowns || [])).catch(() => {});
    apiFetch<{ ok: boolean; items: DeadItem[] }>('/ops/stock/dead-stock?days=90').then((r) => setDeadItems(r.items || [])).catch(() => {});
    apiFetch<{ ok: boolean; purchaseOrders: PurchaseOrderRow[] }>('/ops/purchase-orders').then((r) => setPurchaseOrders(r.purchaseOrders || [])).catch(() => {});
    const supabase = getSupabaseBrowser();
    if (supabase) {
      const [{ data: bData }, { data: iData }] = await Promise.all([
        supabase
          .from('item_batches')
          .select('id, batch_shade_code, qty_available, client_items(item_name)')
          .eq('client_id', staff.client_id)
          .gt('qty_available', 0)
          .limit(100),
        supabase
          .from('client_items')
          .select('*')
          .eq('client_id', staff.client_id)
          .eq('is_active', true)
          .order('item_name')
          .limit(200),
      ]);
      setBatches((bData || []) as BatchOption[]);
      setCatalogItems((iData || []) as ClientItem[]);
    }
  }, [staff.client_id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddGodown = async () => {
    if (!newName.trim()) return;
    try {
      await apiFetch('/ops/godowns', { method: 'POST', body: JSON.stringify({ name: newName.trim() }) });
      setNewName('');
      showToast('Godown added', 'success');
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add godown', 'error');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trBatchId || !trToGodownId || Number(trQty) <= 0) return;
    setTransferring(true);
    try {
      await apiFetch('/ops/godowns/transfer', {
        method: 'POST',
        body: JSON.stringify({
          from_batch_id: trBatchId,
          to_godown_id: trToGodownId,
          qty: Number(trQty),
        }),
      });
      showToast(`Transferred ${trQty} units!`, 'success');
      setTrQty('');
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Transfer failed', 'error');
    } finally {
      setTransferring(false);
    }
  };

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = purWithItems
      ? purLines.filter((l) => l.client_item_id && l.qty > 0).map((l) => {
          const sku = catalogItems.find((c) => c.id === l.client_item_id);
          return {
            client_item_id: l.client_item_id,
            item_name: sku?.item_name || 'Item',
            qty: Number(l.qty),
            uom: sku?.base_uom || 'Nos',
            unit_rate: Number(l.unit_rate || 0),
            gst_rate: Number(l.gst_rate ?? sku?.gst_rate ?? 18),
            batch_shade_code: l.shade || 'STD',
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
        `Saved Purchase ${supInv}${res.stockAddedCount ? ` · +${res.stockAddedCount} SKU stock added!` : ' (ready for GSTR-2B!)'}`,
        'success'
      );
      setSupName('');
      setSupGstin('');
      setSupInv('');
      setSupTaxable('');
      setFromPoId(null);
      setPurLines([{ client_item_id: '', qty: 1, unit_rate: 0, gst_rate: 18, shade: 'STD' }]);
      setOpenSection('none');
      void load();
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
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create PO', 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const handleStockAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    const delta = Number(auditDelta);
    if (!auditItemId || !delta) {
      showToast('Select an item and non-zero +/- quantity', 'warning');
      return;
    }
    setSavingAudit(true);
    try {
      const res = await apiFetch<{ balance_after: number }>('/ops/stock-adjust', {
        method: 'POST',
        body: JSON.stringify({
          item_id: auditItemId,
          qty_delta: delta,
          reason: auditReason.trim() || 'Physical Stock Audit',
        }),
      });
      showToast(`Stock adjusted! New balance: ${res.balance_after}`, 'success');
      setAuditDelta('');
      setOpenSection('none');
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stock adjustment failed', 'error');
    } finally {
      setSavingAudit(false);
    }
  };

  const pendingPos = purchaseOrders.filter((p) => p.status === 'pending');

  return (
    <div className="space-y-3 mb-4">
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setOpenSection((s) => (s === 'purchase' ? 'none' : 'purchase'))}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${
            openSection === 'purchase' ? 'border-[#111827] bg-[#111827] text-white' : 'border-[#E7E4DC] bg-white text-[#111827]'
          }`}
        >
          <ReceiptText className="w-3.5 h-3.5" /> + Add Purchase Bill
        </button>
        <button
          type="button"
          onClick={() => setOpenSection((s) => (s === 'po' ? 'none' : 'po'))}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${
            openSection === 'po' ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]' : 'border-[#E7E4DC] bg-white text-[#111827]'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" /> Purchase Orders ({pendingPos.length})
        </button>
        <button
          type="button"
          onClick={() => setOpenSection((s) => (s === 'audit' ? 'none' : 'audit'))}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${
            openSection === 'audit' ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]' : 'border-[#E7E4DC] bg-white text-[#111827]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" /> Stock Audit (+/-)
        </button>
        <button
          type="button"
          onClick={() => setOpenSection((s) => (s === 'godowns' ? 'none' : 'godowns'))}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${
            openSection === 'godowns' ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]' : 'border-[#E7E4DC] bg-white text-[#111827]'
          }`}
        >
          <Warehouse className="w-3.5 h-3.5" /> Godowns ({godowns.length})
        </button>
        <button
          type="button"
          onClick={() => setOpenSection((s) => (s === 'dead' ? 'none' : 'dead'))}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${
            openSection === 'dead' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-[#E7E4DC] bg-white text-[#111827]'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" /> Dead Stock ({deadItems.length})
        </button>
      </div>

      {openSection === 'godowns' && (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-4 space-y-3">
          <div className="flex gap-2">
            <input
              placeholder="New godown name (e.g. Ring Road Yard)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="flex-1 rounded-xl border border-[#E7E4DC] px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void handleAddGodown()}
              className="inline-flex items-center gap-1 rounded-xl bg-[#111827] text-white px-3 py-1.5 text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {godowns.map((g) => (
              <span key={g.id} className="rounded-full border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-1 text-xs font-semibold text-[#111827]">
                {g.name} {g.is_default ? '· Default' : ''}
              </span>
            ))}
          </div>
          {godowns.length > 1 && batches.length > 0 && (
            <form onSubmit={handleTransfer} className="border-t border-[#E7E4DC] pt-3 flex flex-wrap gap-2 items-center">
              <ArrowRightLeft className="w-4 h-4 text-[#C85A32]" />
              <select
                value={trBatchId}
                onChange={(e) => setTrBatchId(e.target.value)}
                className="rounded-xl border border-[#E7E4DC] px-2.5 py-1.5 text-xs"
              >
                <option value="">Select Batch to Move…</option>
                {batches.map((b) => {
                  const ci = Array.isArray(b.client_items) ? b.client_items[0] : b.client_items;
                  return (
                    <option key={b.id} value={b.id}>
                      {ci?.item_name || 'Item'} ({b.batch_shade_code || 'STD'}) · {b.qty_available} avail
                    </option>
                  );
                })}
              </select>
              <select
                value={trToGodownId}
                onChange={(e) => setTrToGodownId(e.target.value)}
                className="rounded-xl border border-[#E7E4DC] px-2.5 py-1.5 text-xs"
              >
                <option value="">To Godown…</option>
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                placeholder="Qty"
                value={trQty}
                onChange={(e) => setTrQty(e.target.value)}
                className="w-20 rounded-xl border border-[#E7E4DC] px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={transferring}
                className="rounded-xl bg-[#C85A32] text-white px-3 py-1.5 text-xs font-semibold"
              >
                {transferring ? 'Moving…' : 'Transfer'}
              </button>
            </form>
          )}
        </div>
      )}

      {openSection === 'dead' && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
          {deadItems.length === 0 ? (
            <div className="text-xs text-emerald-800 font-medium">No 90-day dead stock found — everything is moving!</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {deadItems.slice(0, 12).map((it) => (
                <div key={it.id} className="rounded-xl border border-amber-200 bg-white p-2.5 flex justify-between items-center text-xs">
                  <div>
                    <div className="font-semibold text-[#111827]">{it.item_name}</div>
                    <div className="text-slate-500">{it.qty} {it.uom} · Est. {formatINR(it.est_value)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {openSection === 'purchase' && (
        <form onSubmit={handleSavePurchase} className="rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#111827]">
              Unified Purchase Entry {fromPoId ? '(Converting PO)' : '(Updates Stock + Supplier Payable + GSTR-2B)'}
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input required placeholder="Supplier Name *" value={supName} onChange={(e) => setSupName(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
            <input placeholder="Supplier GSTIN (auto IGST)" value={supGstin} onChange={(e) => setSupGstin(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs uppercase" />
            <input required placeholder="Supplier Bill No. *" value={supInv} onChange={(e) => setSupInv(e.target.value)} className="rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs" />
          </div>

          {purWithItems ? (
            <div className="space-y-2">
              {purLines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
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
                  <input
                    type="number"
                    min="1"
                    placeholder="Qty"
                    value={ln.qty}
                    onChange={(e) => setPurLines((p) => p.map((r, i) => (i === idx ? { ...r, qty: Number(e.target.value) } : r)))}
                    className="col-span-2 rounded-xl border border-[#E7E4DC] bg-white px-2 py-2 text-xs"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Buy Rate ₹"
                    value={ln.unit_rate || ''}
                    onChange={(e) => setPurLines((p) => p.map((r, i) => (i === idx ? { ...r, unit_rate: Number(e.target.value) } : r)))}
                    className="col-span-3 rounded-xl border border-[#E7E4DC] bg-white px-2 py-2 text-xs"
                  />
                  <input
                    placeholder="Shade"
                    value={ln.shade}
                    onChange={(e) => setPurLines((p) => p.map((r, i) => (i === idx ? { ...r, shade: e.target.value } : r)))}
                    className="col-span-2 rounded-xl border border-[#E7E4DC] bg-white px-2 py-2 text-xs"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() => setPurLines((p) => [...p, { client_item_id: '', qty: 1, unit_rate: 0, gst_rate: 18, shade: 'STD' }])}
                className="text-xs font-semibold text-[#C85A32] hover:underline"
              >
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

          <button type="submit" disabled={savingPur} className="rounded-xl bg-[#C85A32] text-white px-4 py-2 text-xs font-bold">
            {savingPur ? 'Saving…' : 'Save Purchase Bill & Add Stock'}
          </button>
        </form>
      )}

      {openSection === 'po' && (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-4 space-y-3">
          <form onSubmit={handleSavePo} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input required placeholder="Supplier Name *" value={poSupName} onChange={(e) => setPoSupName(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <select value={poItemId} onChange={(e) => setPoItemId(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-2.5 py-2 text-xs">
              <option value="">Select Item *</option>
              {catalogItems.map((c) => (
                <option key={c.id} value={c.id}>{c.item_name}</option>
              ))}
            </select>
            <input required type="number" min="1" placeholder="Qty" value={poQty} onChange={(e) => setPoQty(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <input type="number" min="0" placeholder="Est. Rate ₹" value={poRate} onChange={(e) => setPoRate(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs" />
            <button type="submit" disabled={savingPo} className="rounded-xl bg-[#111827] text-white px-3 py-2 text-xs font-semibold">
              {savingPo ? 'Saving…' : '+ Create PO'}
            </button>
          </form>

          {purchaseOrders.length > 0 && (
            <div className="space-y-2 border-t border-[#E7E4DC] pt-3">
              {purchaseOrders.slice(0, 10).map((po) => (
                <div key={po.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs">
                  <div>
                    <span className="font-bold text-[#111827]">{po.po_number}</span> · {po.supplier_name} ·{' '}
                    <span className={po.status === 'received' ? 'text-emerald-700 font-semibold' : 'text-[#C85A32] font-semibold'}>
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
                        setOpenSection('purchase');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#C85A32] px-3 py-1.5 font-semibold text-white"
                    >
                      Receive → Purchase Bill <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {openSection === 'audit' && (
        <form onSubmit={handleStockAudit} className="rounded-2xl border border-[#E7E4DC] bg-white p-4 grid grid-cols-1 sm:grid-cols-4 gap-2">
          <select value={auditItemId} onChange={(e) => setAuditItemId(e.target.value)} className="rounded-xl border border-[#E7E4DC] px-2.5 py-2 text-xs">
            <option value="">Select Item to Adjust…</option>
            {catalogItems.map((c) => (
              <option key={c.id} value={c.id}>{c.item_name} ({c.base_uom})</option>
            ))}
          </select>
          <input
            required
            type="number"
            step="any"
            placeholder="Qty (+/- e.g. -2 or +5)"
            value={auditDelta}
            onChange={(e) => setAuditDelta(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs"
          />
          <input
            placeholder="Reason (e.g. Godown physical count)"
            value={auditReason}
            onChange={(e) => setAuditReason(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs"
          />
          <button type="submit" disabled={savingAudit} className="rounded-xl bg-[#111827] text-white px-3 py-2 text-xs font-semibold">
            {savingAudit ? 'Adjusting…' : 'Post Stock Audit'}
          </button>
        </form>
      )}
    </div>
  );
}
