'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Search,
  Plus,
  Minus,
  ArrowRight,
  Lock,
  AlertTriangle,
  ChevronUp,
  X,
  RotateCcw,
} from 'lucide-react';
import { getSupabaseBrowser } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';
import { readFastCache, writeFastCache } from '@/lib/fastCache';
import {
  enqueueOfflineAction,
  isNetworkError,
  readOfflineSnapshot,
  saveOfflineSnapshot,
} from '@/lib/offlineStore';
import { openOfflinePrintSlip, OfflineSlipOptions } from '@/lib/offlineSlip';
import {
  getPartyCommissionRulesMap,
  previewLinePricing,
  resolveGstStateCode,
  resolveLineCommissionPct,
} from '@/lib/pricing';
import { formatINR } from '@/lib/format';
import { useStaff } from '@/components/AuthGate';
import { useToast } from '@/components/ui/ToastContext';
import { ClientItem, Party, PartyPricingRule } from '@/lib/types';
import { MaterialSwatch } from '@/components/ui/MaterialSwatch';
import { QuickPartyDrawer } from '@/components/modals/QuickPartyDrawer';
import { DualPdfShareModal, ShareSheetPayload } from '@/components/orders/DualPdfShareModal';
import { OrderSmartAssist } from '@/components/orders/OrderSmartAssist';
import { QuickCustomBillForm } from '@/components/orders/QuickCustomBillForm';

const CATEGORY_LABELS: Record<string, string> = {
  tiles: 'Tiles & Flooring',
  plywood: 'Boards & Ply',
  laminates: 'Laminates',
  panels: 'Panels & Louvers',
  doors: 'Doors & Frames',
  hardware: 'Hardware & Kitchen',
  glue: 'Adhesives & Cement',
  tapes: 'Tapes & Guard',
};

export default function NewOrderPage() {
  const { staff, client, pricingEnabled, showPricesOnDc, refreshShellCounts } = useStaff();
  const { showToast } = useToast();

  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'pending'
  );
  const cachedParties = readFastCache<Party[]>(`parties:${staff.client_id}`);
  const cachedItems = readFastCache<ClientItem[]>(`items:${staff.client_id}`);
  const [parties, setParties] = useState<Party[]>(() => cachedParties || []);
  const [items, setItems] = useState<ClientItem[]>(() => cachedItems || []);
  const [rules, setRules] = useState<PartyPricingRule[]>([]);
  const [loaded, setLoaded] = useState(() => Boolean(cachedParties || cachedItems));

  const [orderFlow, setOrderFlow] = useState<'standard' | 'custom'>('standard');
  const [skipStockDeduction, setSkipStockDeduction] = useState(false);
  const [repeatingOrder, setRepeatingOrder] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('mode') === 'custom') {
      setOrderFlow('custom');
    }
  }, []);
  const [partyId, setPartyId] = useState('');
  const [partyCommissions, setPartyCommissions] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [showAllItems, setShowAllItems] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [selectedBatchMap, setSelectedBatchMap] = useState<Record<string, string>>({});
  const [issueMode, setIssueMode] = useState<'challan' | 'invoice' | 'both'>('challan');
  const [taxInclusive, setTaxInclusive] = useState(true);
  const [lineRateOverrides, setLineRateOverrides] = useState<Record<string, string>>({});
  const [lineDiscOverrides, setLineDiscOverrides] = useState<Record<string, string>>({});
  const [freight, setFreight] = useState('');
  const [hamali, setHamali] = useState('');
  const [cutting, setCutting] = useState('');
  const [autoRoundOff, setAutoRoundOff] = useState(true);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [checkoutSheetOpen, setCheckoutSheetOpen] = useState(false);
  const [dupWarning, setDupWarning] = useState(false);
  const [dupPendingApprove, setDupPendingApprove] = useState<boolean | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sharePayload, setSharePayload] = useState<ShareSheetPayload | null>(null);
  const [instantPaid, setInstantPaid] = useState(false);
  const [instantMode, setInstantMode] = useState<'cash' | 'upi'>('cash');
  const [cashAccountId, setCashAccountId] = useState('');
  const [upiAccountId, setUpiAccountId] = useState('');
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string; is_default?: boolean }>>([]);
  const [dispatchGodownId, setDispatchGodownId] = useState('');
  const [lineGodownMap, setLineGodownMap] = useState<Record<string, string>>({});
  const [useSecondaryMap, setUseSecondaryMap] = useState<Record<string, boolean>>({});
  const [lineSizeLabels, setLineSizeLabels] = useState<Record<string, string>>({});
  const [sizeCalcOpenId, setSizeCalcOpenId] = useState<string | null>(null);
  const [sizeCalcLen, setSizeCalcLen] = useState('2');
  const [sizeCalcWid, setSizeCalcWid] = useState('2');
  const [sizeCalcUnit, setSizeCalcUnit] = useState<'ft' | 'in' | 'mm'>('ft');
  const [sizeCalcPcs, setSizeCalcPcs] = useState('1');
  const [sizeCalcRound, setSizeCalcRound] = useState<0 | 3 | 6>(0);
  const [creditWarning, setCreditWarning] = useState<{ message: string; approveNow: boolean } | null>(null);
  const [lastOfflineSlip, setLastOfflineSlip] = useState<Omit<OfflineSlipOptions, 'format'> | null>(null);

  const loadMasterData = useCallback(async () => {
    const supabase = getSupabaseBrowser();
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const [offParties, offItems, offGodowns] = await Promise.all([
        readOfflineSnapshot<Party[]>(`parties:${staff.client_id}`),
        readOfflineSnapshot<ClientItem[]>(`items:${staff.client_id}`),
        readOfflineSnapshot<Array<{ id: string; name: string; is_default?: boolean }>>(`godowns:${staff.client_id}`),
      ]);
      if (offParties) setParties(offParties);
      if (offItems) setItems(offItems);
      if (offGodowns) {
        setGodowns(offGodowns);
        const def = offGodowns.find((g) => g.is_default) || offGodowns[0];
        if (def) setDispatchGodownId((prev) => prev || def.id);
      }
      setLoaded(true);
      return;
    }
    if (!supabase) return;
    const [{ data: p }, { data: ci }] = await Promise.all([
      supabase
        .from('parties')
        .select('*')
        .eq('client_id', staff.client_id)
        .eq('is_active', true)
        .order('created_at', { ascending: false }),
      supabase
        .from('client_items')
        .select('*, item_batches(*)')
        .eq('client_id', staff.client_id)
        .eq('is_active', true)
        .order('item_name', { ascending: true }),
    ]);
    const nextParties = (p || []) as Party[];
    const nextItems = (ci || []) as ClientItem[];
    setParties(nextParties);
    setItems(nextItems);
    writeFastCache(`parties:${staff.client_id}`, nextParties);
    writeFastCache(`items:${staff.client_id}`, nextItems);
    setLoaded(true);
  }, [staff.client_id]);

  useEffect(() => {
    loadMasterData();
    apiFetch<{ accounts?: Array<{ id: string; account_type: string }> }>('/accounts/summary')
      .then((res) => {
        const list = res.accounts || [];
        const cash = list.find((a) => a.account_type === 'cash');
        const upi = list.find((a) => a.account_type === 'upi') || list.find((a) => a.account_type === 'bank');
        if (cash) setCashAccountId(cash.id);
        if (upi) setUpiAccountId(upi.id);
      })
      .catch(() => {});
    apiFetch<{ ok: boolean; godowns?: Array<{ id: string; name: string; is_default?: boolean }> }>('/ops/godowns')
      .then((res) => {
        const list = res.godowns || [];
        setGodowns(list);
        void saveOfflineSnapshot(`godowns:${staff.client_id}`, list);
        const def = list.find((g) => g.is_default) || list[0];
        if (def) setDispatchGodownId((prev) => prev || def.id);
      })
      .catch(() => {});
  }, [loadMasterData, staff.client_id]);

  useEffect(() => {
    const loadRules = async () => {
      if (!partyId) {
        setRules([]);
        return;
      }
      const supabase = getSupabaseBrowser();
      if (!supabase) return;
      const { data } = await supabase
        .from('party_pricing_rules')
        .select('*')
        .eq('client_id', staff.client_id)
        .eq('party_id', partyId);
      setRules((data || []) as PartyPricingRule[]);
    };
    loadRules();
  }, [partyId, staff.client_id]);

  const selectedParty = useMemo(
    () => parties.find((p) => p.id === partyId) || null,
    [parties, partyId]
  );

  const sellerStateCode = useMemo(
    () => resolveGstStateCode(client.gstin, client.state, ''),
    [client.gstin, client.state]
  );
  const buyerStateCode = useMemo(
    () => resolveGstStateCode(selectedParty?.gstin, selectedParty?.state, ''),
    [selectedParty?.gstin, selectedParty?.state]
  );
  const isInterstate = Boolean(
    sellerStateCode && buyerStateCode && sellerStateCode !== buyerStateCode
  );
  const dcOnlyLocked = !pricingEnabled;
  const effectiveMode: 'challan' | 'invoice' | 'both' = dcOnlyLocked ? 'challan' : issueMode;

  const availableCategories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category.toLowerCase()))),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (categoryFilter !== 'all' && it.category.toLowerCase() !== categoryFilter) return false;
      if (!q) return true;
      const slangHit = (it.ai_aliases || []).some((a) => a.toLowerCase().includes(q));
      return (
        it.item_name.toLowerCase().includes(q) ||
        (it.brand || '').toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        slangHit
      );
    });
  }, [items, searchQuery, categoryFilter]);

  const visibleItems = useMemo(() => {
    // Always keep items currently in cart visible, plus up to 5 others unless searching or expanded
    const inCart = filteredItems.filter((i) => (cart[i.id] || 0) > 0);
    const others = filteredItems.filter((i) => !(cart[i.id] || 0));
    if (searchQuery.trim() || showAllItems) return [...inCart, ...others];
    return [...inCart, ...others.slice(0, 5)];
  }, [filteredItems, cart, searchQuery, showAllItems]);

  const selectedCommRules = useMemo(() => {
    if (!selectedParty) return [];
    const map = getPartyCommissionRulesMap(
      client.template_settings as Record<string, unknown> | null | undefined
    );
    return map[selectedParty.id] || [];
  }, [selectedParty, client.template_settings]);

  const cartSummary = useMemo(() => {
    const entries = Object.entries(cart).filter(([, qty]) => qty > 0);
    let grandTotal = 0;
    let totalTaxable = 0;
    let totalTax = 0;
    let totalUnits = 0;
    let totalCommAmount = 0;
    let totalCost = 0;
    let totalCostedSales = 0;
    const fallbackCommPct = selectedParty ? partyCommissions[selectedParty.id] || 0 : 0;

    for (const [itemId, qty] of entries) {
      const sku = items.find((i) => i.id === itemId);
      if (!sku) continue;
      const ovRate = lineRateOverrides[itemId];
      const ovDisc = lineDiscOverrides[itemId];
      const calc = previewLinePricing({
        item_id: sku.id,
        brand: sku.brand,
        category: sku.category,
        mrp: Number(sku.mrp ?? 0),
        min_selling_price: sku.min_selling_price,
        gst_rate: Number(sku.gst_rate ?? 18),
        qty,
        party_default_discount_pct: Number(selectedParty?.default_discount_pct ?? 0),
        party_rules: rules,
        manual_unit_rate: ovRate && ovRate.trim() !== '' ? Number(ovRate) : null,
        manual_discount_pct: ovDisc && ovDisc.trim() !== '' ? Number(ovDisc) : null,
        is_interstate: isInterstate,
        tax_inclusive: taxInclusive,
      });
      grandTotal += calc.lineTotal;
      totalTaxable += calc.taxable;
      totalTax += calc.tax;
      totalUnits += qty;

      const unitCost =
        Number(sku.avg_cost_rate || 0) > 0
          ? Number(sku.avg_cost_rate)
          : Number(sku.last_purchase_rate || 0);
      if (unitCost > 0) {
        totalCost += unitCost * qty;
        totalCostedSales += calc.taxable;
      }

      const lineComm = resolveLineCommissionPct({
        item_id: sku.id,
        brand: sku.brand,
        category: sku.category,
        party_commission_rules: selectedCommRules,
        fallback_pct: fallbackCommPct,
      });
      totalCommAmount += (calc.taxable * lineComm.pct) / 100;
    }

    const freightNum = Math.max(0, Number(freight) || 0);
    const hamaliNum = Math.max(0, Number(hamali) || 0);
    const cuttingNum = Math.max(0, Number(cutting) || 0);
    const preRound = Math.round((grandTotal + freightNum + hamaliNum + cuttingNum) * 100) / 100;
    const roundOff = autoRoundOff ? Math.round((Math.round(preRound) - preRound) * 100) / 100 : 0;
    const finalTotal = Math.round((preRound + roundOff) * 100) / 100;

    const commAmount = Math.round(totalCommAmount * 100) / 100;
    const commPct =
      totalTaxable > 0 ? Math.round((commAmount / totalTaxable) * 10000) / 100 : 0;
    const hasMarginData = totalCost > 0;
    const estMargin = hasMarginData ? Math.round((totalCostedSales - totalCost) * 100) / 100 : 0;
    const marginPct =
      hasMarginData && totalCostedSales > 0
        ? Math.round((estMargin / totalCostedSales) * 1000) / 10
        : 0;

    return {
      lineCount: entries.length,
      totalUnits,
      totalTaxable: Math.round(totalTaxable * 100) / 100,
      totalTax: Math.round(totalTax * 100) / 100,
      freightNum,
      hamaliNum,
      cuttingNum,
      roundOff,
      grandTotal: finalTotal,
      commPct,
      commAmount,
      hasMarginData,
      estMargin,
      marginPct,
    };
  }, [cart, items, selectedParty, rules, partyCommissions, selectedCommRules, taxInclusive, lineRateOverrides, lineDiscOverrides, freight, hamali, cutting, autoRoundOff, isInterstate]);

  const updateCart = (itemId: string, delta: number) => {
    setCart((prev) => {
      const next = Math.max(0, (prev[itemId] || 0) + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return { ...prev, [itemId]: next };
    });
  };

  const handleSubmitOrder = async (approveNow: boolean, bypassDup = false, allowCreditOverride = false) => {
    if (!selectedParty || cartSummary.lineCount === 0) return;

    const linePayload = Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, qty]) => {
        const sku = items.find((i) => i.id === itemId)!;
        const batches = sku.item_batches || [];
        const pickedId = selectedBatchMap[sku.id];
        const batch = pickedId ? batches.find((b) => b.id === pickedId) || null : null;
        const ovRate = lineRateOverrides[sku.id];
        const ovDisc = lineDiscOverrides[sku.id];
        const lineGodown = lineGodownMap[sku.id] || dispatchGodownId || null;
        const useSec = Boolean(useSecondaryMap[sku.id] && sku.alt_uom);
        const sizeLabel = lineSizeLabels[sku.id];
        return {
          item_id: sku.id,
          batch_id: sku.is_service ? null : batch?.id || null,
          godown_id: sku.is_service ? null : lineGodown,
          shade_code: sizeLabel || batch?.batch_shade_code || null,
          qty,
          uom: sku.base_uom,
          use_secondary_uom: useSec,
          manual_unit_rate: ovRate && ovRate.trim() !== '' ? Number(ovRate) : null,
          manual_discount_pct: ovDisc && ovDisc.trim() !== '' ? Number(ovDisc) : null,
        };
      });

    const backendDocType = effectiveMode === 'challan' ? 'challan' : 'invoice';
    const chosenAccountId = instantMode === 'cash' ? cashAccountId : upiAccountId || cashAccountId;
    const orderBody: Record<string, unknown> = {
      party_id: selectedParty.id,
      godown_id: dispatchGodownId || null,
      allow_credit_override: allowCreditOverride,
      skip_stock_deduction: skipStockDeduction,
      doc_type: backendDocType,
      idempotency_key: idempotencyKey,
      tax_inclusive: taxInclusive,
      extra_charges: {
        freight: cartSummary.freightNum,
        hamali: cartSummary.hamaliNum,
        cutting: cartSummary.cuttingNum,
        round_off: cartSummary.roundOff,
      },
      items: linePayload,
      commissions:
        cartSummary.commPct > 0
          ? [
              {
                beneficiary_party_id: selectedParty.id,
                beneficiary_role: 'buyer',
                calc_mode: 'pct_taxable',
                rate_value: cartSummary.commPct,
              },
            ]
          : [],
    };

    const queueOrderOffline = async () => {
      const localRef = `OFF-${Date.now().toString().slice(-5)}`;
      await enqueueOfflineAction({
        kind: 'order',
        label: `${backendDocType === 'challan' ? 'DC' : 'Bill'} · ${selectedParty.name} (${cartSummary.lineCount} items)`,
        payload: orderBody,
        meta: {
          approveNow,
          instantCash:
            instantPaid && chosenAccountId
              ? { bank_account_id: chosenAccountId, payment_mode: instantMode }
              : null,
        },
      });
      setLastOfflineSlip({
        businessName: client.business_name || 'CounterSlate Business',
        partyName: selectedParty.name,
        docType: backendDocType,
        localRef,
        items: linePayload.map((l) => {
          const sku = items.find((i) => i.id === l.item_id);
          const rate = l.manual_unit_rate != null ? Number(l.manual_unit_rate) : Number(sku?.mrp || 0);
          return {
            name: sku?.item_name || 'Item',
            qty: l.qty,
            uom: l.use_secondary_uom && sku?.alt_uom ? sku.alt_uom : l.uom,
            rate: pricingEnabled ? rate : undefined,
            total: pricingEnabled ? Math.round(rate * l.qty * 100) / 100 : undefined,
          };
        }),
        totalAmount: pricingEnabled ? cartSummary.grandTotal : 0,
      });
      setCart({});
      setLineGodownMap({});
      setUseSecondaryMap({});
      setLineSizeLabels({});
      setSizeCalcOpenId(null);
      setDupWarning(false);
      setDupPendingApprove(null);
      setCreditWarning(null);
      setInstantPaid(false);
      setIdempotencyKey(crypto.randomUUID());
      showToast('Saved offline — will auto-sync when internet returns', 'warning');
    };

    setSubmitting(true);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queueOrderOffline();
        return;
      }

      if (approveNow && !bypassDup) {
        const dupRes = await apiFetch<{ hasDuplicateWarning: boolean }>('/orders/check-duplicate', {
          method: 'POST',
          body: JSON.stringify({
            party_id: selectedParty.id,
            items: linePayload.map((l) => ({ item_id: l.item_id, qty: l.qty })),
          }),
        });
        if (dupRes.hasDuplicateWarning) {
          setDupWarning(true);
          setDupPendingApprove(approveNow);
          setSubmitting(false);
          return;
        }
      }

      const created = await apiFetch<{ ok: boolean; document: { id: string; total_amount: number } }>(
        '/orders',
        {
          method: 'POST',
          body: JSON.stringify(orderBody),
        }
      );

      if (approveNow) {
        const approved = await apiFetch<{
          ok: boolean;
          result: { doc_number: string };
          pdf_url: string | null;
          instant_cash_voucher?: { voucher_number?: string } | null;
        }>('/orders/approve', {
          method: 'POST',
          body: JSON.stringify({
            document_id: created.document.id,
            ...(instantPaid && chosenAccountId
              ? {
                  instant_cash: {
                    bank_account_id: chosenAccountId,
                    payment_mode: instantMode,
                  },
                }
              : {}),
          }),
        });

        setSharePayload({
          docNumber: approved.result?.doc_number || 'DOC',
          partyName: selectedParty.name,
          partyPhone: selectedParty.phone || null,
          totalAmount: pricingEnabled ? cartSummary.grandTotal || created.document.total_amount : 0,
          issueMode: effectiveMode,
          pdfUrl: approved.pdf_url,
          hasHiddenCommission: pricingEnabled && cartSummary.commAmount > 0,
          hidePrice: !pricingEnabled || (effectiveMode === 'challan' && !showPricesOnDc),
        });
        const paidNote = approved.instant_cash_voucher?.voucher_number
          ? ` + Receipt ${approved.instant_cash_voucher.voucher_number}`
          : '';
        showToast(`Issued ${approved.result?.doc_number || 'Order'}${paidNote}`, 'success');
        setInstantPaid(false);
      } else {
        showToast('Saved as Draft (stock not deducted yet) — view in Inbox → Saved Drafts', 'warning');
      }

      setCart({});
      setLineSizeLabels({});
      setSizeCalcOpenId(null);
      setLineGodownMap({});
      setUseSecondaryMap({});
      setDupWarning(false);
      setDupPendingApprove(null);
      setCreditWarning(null);
      setIdempotencyKey(crypto.randomUUID());
      void loadMasterData();
      void refreshShellCounts();
    } catch (err) {
      if (isNetworkError(err)) {
        await queueOrderOffline();
      } else {
        const msg = err instanceof Error ? err.message : 'Order failed';
        if (/credit limit exceeded/i.test(msg)) {
          setCreditWarning({ message: msg, approveNow });
        } else {
          showToast(msg, 'error');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRepeatLastOrder = async () => {
    if (!selectedParty) return;
    const supabase = getSupabaseBrowser();
    if (!supabase) return;
    setRepeatingOrder(true);
    try {
      const { data: lastDoc } = await supabase
        .from('documents')
        .select('doc_number, document_items(item_id, qty)')
        .eq('client_id', staff.client_id)
        .eq('party_id', selectedParty.id)
        .eq('status', 'approved')
        .in('doc_type', ['challan', 'invoice'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const lines = (lastDoc?.document_items || []) as Array<{ item_id: string; qty: number }>;
      if (!lastDoc || lines.length === 0) {
        showToast(`No previous order found for ${selectedParty.name}`, 'warning');
        return;
      }

      const activeIds = new Set(items.map((i) => i.id));
      const nextCart: Record<string, number> = {};
      let added = 0;
      for (const l of lines) {
        if (activeIds.has(l.item_id) && Number(l.qty) > 0) {
          nextCart[l.item_id] = (nextCart[l.item_id] || 0) + Number(l.qty);
          added += 1;
        }
      }
      if (added === 0) {
        showToast('Previous order used custom/inactive items — add lines manually', 'warning');
        return;
      }
      setCart(nextCart);
      showToast(`Loaded ${added} item${added === 1 ? '' : 's'} from ${lastDoc.doc_number || 'last order'}!`, 'success');
    } catch {
      showToast('Could not load last order', 'error');
    } finally {
      setRepeatingOrder(false);
    }
  };

  if (orderFlow === 'custom') {
    return (
      <div className="space-y-4">
        <div className="inline-flex rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] p-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setOrderFlow('standard')}
            className="rounded-lg px-3.5 py-2 text-[#5C6470] hover:bg-white hover:text-[#111827]"
          >
            Standard Order
          </button>
          <button
            type="button"
            onClick={() => setOrderFlow('custom')}
            className="rounded-lg bg-[#111827] px-3.5 py-2 text-white shadow-sm"
          >
            Quick Custom Bill (No Stock)
          </button>
        </div>

        <QuickCustomBillForm
          parties={parties}
          cashAccountId={cashAccountId}
          upiAccountId={upiAccountId}
          onIssued={(payload) => setSharePayload(payload)}
        />

        <DualPdfShareModal payload={sharePayload} onClose={() => setSharePayload(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] p-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setOrderFlow('standard')}
            className="rounded-lg bg-[#111827] px-3.5 py-2 text-white shadow-sm"
          >
            Standard Order
          </button>
          <button
            type="button"
            onClick={() => setOrderFlow('custom')}
            className="rounded-lg px-3.5 py-2 text-[#5C6470] hover:bg-white hover:text-[#111827]"
          >
            Quick Custom Bill (No Stock)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
      {/* Step 1 — Select Buyer */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Step 1</p>
            <h2 className="text-sm font-semibold text-slate-900">Select Buyer</h2>
          </div>
          <div className="flex items-center gap-2">
            {selectedParty && (
              <button
                type="button"
                disabled={repeatingOrder}
                onClick={() => void handleRepeatLastOrder()}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#F2D5C8] bg-[#FBF1EC] px-3 text-xs font-bold text-[#C85A32] transition hover:bg-[#F5E4DC] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {repeatingOrder ? 'Loading…' : 'Repeat Last'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" /> Walk-In / Architect
            </button>
          </div>
        </div>

        {!loaded ? (
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-9 w-28 animate-pulse rounded-full bg-slate-100" />
            ))}
          </div>
        ) : parties.length === 0 ? (
          <p className="text-xs text-slate-500">
            No parties yet — tap <strong>+ Walk-In / Architect</strong> to create your first buyer.
          </p>
        ) : (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            {parties.map((p) => {
              const active = partyId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPartyId(p.id);
                    setDupWarning(false);
                    setDupPendingApprove(null);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                    active
                      ? 'border-[#C85A32] bg-[#C85A32] text-white shadow-sm'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white'
                  }`}
                >
                  <span>{p.name}</span>
                  {p.default_discount_pct > 0 && (
                    <span
                      className={`tabular-nums rounded-full px-1.5 py-0.5 text-[10px] ${
                        active ? 'bg-white/20 text-white' : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {p.default_discount_pct}% off
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Offline Slip Print Banner */}
      {lastOfflineSlip && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-bold">Offline Slip Saved ({lastOfflineSlip.localRef}) — {lastOfflineSlip.partyName}</p>
            <p className="text-[11px] text-amber-900">
              Official GST bill number will auto-assign when internet returns.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openOfflinePrintSlip({ ...lastOfflineSlip, format: 'a5' })}
              className="rounded-lg bg-[#111827] px-3 py-1.5 font-bold text-white"
            >
              Print A5
            </button>
            <button
              type="button"
              onClick={() => openOfflinePrintSlip({ ...lastOfflineSlip, format: 'thermal' })}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-950"
            >
              Print 80mm
            </button>
            <button
              type="button"
              onClick={() => setLastOfflineSlip(null)}
              className="rounded-lg p-1 text-amber-700 hover:bg-amber-100"
              aria-label="Dismiss"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Credit Limit Guardrail Banner */}
      {creditWarning && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2.5">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <div>
              <p className="font-bold">Credit Limit Exceeded</p>
              <p className="mt-0.5">{creditWarning.message}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {staff.role === 'owner' && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitOrder(creditWarning.approveNow, true, true)}
                className="rounded-xl bg-[#111827] px-3 py-1.5 font-bold text-white"
              >
                Approve &amp; Override Limit (Owner)
              </button>
            )}
            <button
              type="button"
              onClick={() => setCreditWarning(null)}
              className="rounded-xl border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-900"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Step 2 — Material Picker */}
      <section className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-5">
        <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#C85A32]">Step 2</p>
              <h2 className="text-sm font-bold text-slate-900">Material Picker</h2>
            </div>
            {godowns.length > 0 && (
              <select
                value={dispatchGodownId}
                onChange={(e) => setDispatchGodownId(e.target.value)}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-800 focus:border-[#C85A32] focus:outline-none"
                title="Default Dispatch Godown for this order"
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    From: {g.name}{g.is_default ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder='Search brand, SKU, or slang (e.g. "balti")...'
              className="w-full rounded-full border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-4 text-xs focus:border-[#C85A32] focus:bg-white focus:outline-none sm:py-2"
            />
          </div>
        </div>

        <OrderSmartAssist
          categories={Object.keys(cart)
            .filter((id) => cart[id] > 0)
            .map((id) => items.find((i) => i.id === id)?.category || '')
            .filter(Boolean)}
          orderTotal={cartSummary.grandTotal}
          onSearchHint={(hint) => {
            setCategoryFilter('all');
            setSearchQuery(hint);
          }}
        />

        {availableCategories.length > 1 && (
          <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('all');
                setShowAllItems(false);
              }}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition sm:py-1 ${
                categoryFilter === 'all'
                  ? 'border-[#0B1221] bg-[#0B1221] text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              All ({items.length})
            </button>
            {availableCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategoryFilter(cat);
                  setShowAllItems(false);
                }}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold capitalize transition sm:py-1 ${
                  categoryFilter === cat
                    ? 'border-[#0B1221] bg-[#0B1221] text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {CATEGORY_LABELS[cat] || cat}
              </button>
            ))}
          </div>
        )}

        {!loaded ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 animate-pulse rounded-xl bg-slate-100" />
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-40 animate-pulse rounded bg-slate-100" />
                    <div className="h-3 w-24 animate-pulse rounded bg-slate-100" />
                  </div>
                </div>
                <div className="h-9 w-16 animate-pulse rounded-xl bg-slate-100" />
              </div>
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            {items.length > 0 ? (
              <>
                No SKUs match <strong>&ldquo;{searchQuery}&rdquo;</strong>. Try another keyword or
                clear your filter.
              </>
            ) : (
              <>
                No SKUs yet. Add stock in the <strong>Stock &amp; MRP Grid</strong> tab.
              </>
            )}
          </p>
        ) : (
          <>
            <div className="divide-y divide-slate-100">
              {visibleItems.map((it) => {
                const batches = it.item_batches || [];
                const avail = batches.reduce((s, b) => s + Number(b.qty_available), 0);
                const activeBatchId =
                  selectedBatchMap[it.id] ||
                  batches.find((b) => Number(b.qty_available) > 0)?.id ||
                  batches[0]?.id ||
                  '';
                const qtyInCart = cart[it.id] || 0;
                const missingMrp = pricingEnabled && it.mrp === null;

                return (
                  <div key={it.id} className="py-3">
                    <div className="flex items-center justify-between gap-2.5 sm:gap-3">
                      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                        <MaterialSwatch category={it.category} size="sm" />
                        <div className="min-w-0">
                          <p className="line-clamp-2 text-[13px] font-bold leading-snug text-slate-900 sm:text-sm">
                            {it.item_name}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                            {pricingEnabled && (
                              <span className="tabular-nums font-semibold text-slate-700">
                                {missingMrp ? 'MRP Missing' : `MRP ${formatINR(it.mrp)}`}
                              </span>
                            )}
                            {it.is_service ? (
                              <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                                Service · No stock
                              </span>
                            ) : (
                              <span
                                className={`tabular-nums rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                  avail > 0
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-600'
                                }`}
                              >
                                {avail} {it.base_uom}
                              </span>
                            )}
                            {qtyInCart > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSizeCalcOpenId((cur) => (cur === it.id ? null : it.id))
                                }
                                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                  sizeCalcOpenId === it.id || lineSizeLabels[it.id]
                                    ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]'
                                    : 'border-slate-200 bg-white text-slate-600'
                                }`}
                                title="Calculate cut size (L × W × Pcs)"
                              >
                                {lineSizeLabels[it.id] ? `Size: ${lineSizeLabels[it.id]}` : 'Size (L×W)'}
                              </button>
                            )}
                            {it.alt_uom && qtyInCart > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setUseSecondaryMap((prev) => ({
                                    ...prev,
                                    [it.id]: !prev[it.id],
                                  }))
                                }
                                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                                  useSecondaryMap[it.id]
                                    ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]'
                                    : 'border-slate-200 bg-white text-slate-600'
                                }`}
                                title={`Toggle between ${it.base_uom} and ${it.alt_uom}`}
                              >
                                Unit: {useSecondaryMap[it.id] ? it.alt_uom : it.base_uom}
                              </button>
                            )}
                            {godowns.length > 1 && qtyInCart > 0 && !it.is_service && (
                              <select
                                value={lineGodownMap[it.id] || dispatchGodownId}
                                onChange={(e) =>
                                  setLineGodownMap((prev) => ({ ...prev, [it.id]: e.target.value }))
                                }
                                className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700"
                                title="Override dispatch godown for this item"
                              >
                                {godowns.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {missingMrp ? (
                          <Link
                            href="/stock?filter=missing_mrp"
                            className="inline-flex h-9 items-center rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800"
                          >
                            Set MRP
                          </Link>
                        ) : qtyInCart === 0 ? (
                          <button
                            type="button"
                            onClick={() => updateCart(it.id, 1)}
                            className="inline-flex h-9 items-center whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-900 shadow-sm transition hover:border-[#C85A32] hover:text-[#C85A32] active:scale-[0.97]"
                          >
                            + Add
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1 rounded-xl border border-[#F2D5C8] bg-[#FBF1EC] p-1">
                            <button
                              type="button"
                              onClick={() => updateCart(it.id, -1)}
                              aria-label="Decrease quantity"
                              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm active:scale-95"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={qtyInCart}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setCart((prev) => {
                                  if (val === 0) {
                                    const copy = { ...prev };
                                    delete copy[it.id];
                                    return copy;
                                  }
                                  return { ...prev, [it.id]: val };
                                });
                              }}
                              aria-label="Quantity"
                              className="tabular-nums h-8 w-14 rounded-lg border border-[#F2D5C8] bg-white px-1 text-center text-xs font-extrabold text-[#111827] focus:border-[#C85A32] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => updateCart(it.id, 1)}
                              aria-label="Increase quantity"
                              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#C85A32] text-white shadow-sm active:scale-95"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {sizeCalcOpenId === it.id && qtyInCart > 0 && (() => {
                      const lenRaw = Math.max(0, Number(sizeCalcLen) || 0);
                      const widRaw = Math.max(0, Number(sizeCalcWid) || 0);
                      const pcsRaw = Math.max(0, Number(sizeCalcPcs) || 0);
                      const toIn = (v: number) =>
                        sizeCalcUnit === 'ft' ? v * 12 : sizeCalcUnit === 'mm' ? v / 25.4 : v;
                      const lenIn = toIn(lenRaw);
                      const widIn = toIn(widRaw);
                      const rnd = (v: number) =>
                        sizeCalcRound > 0 && v > 0
                          ? Math.ceil((v - 1e-9) / sizeCalcRound) * sizeCalcRound
                          : Math.round(v * 100) / 100;
                      const bLenIn = rnd(lenIn);
                      const bWidIn = rnd(widIn);
                      const sqFt = Math.round(((bLenIn * bWidIn) / 144) * pcsRaw * 100) / 100;
                      const pcTag = `${pcsRaw}${pcsRaw === 1 ? 'pc' : 'pcs'}`;
                      const labelPreview =
                        sizeCalcRound > 0 &&
                        (bLenIn !== Math.round(lenIn * 100) / 100 ||
                          bWidIn !== Math.round(widIn * 100) / 100)
                          ? `${lenRaw}×${widRaw}→${bLenIn}×${bWidIn} in (${pcTag}=${sqFt} SqFt)`
                          : `${lenRaw}×${widRaw} ${sizeCalcUnit} (${pcTag}=${sqFt} SqFt)`;

                      return (
                        <div className="mt-2 ml-11 rounded-xl border border-[#F2D5C8] bg-[#FBF1EC] p-2.5 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={sizeCalcLen}
                              onChange={(e) => setSizeCalcLen(e.target.value)}
                              placeholder="L"
                              className="w-14 rounded-lg border border-[#E7E4DC] bg-white px-2 py-1 font-bold text-[#111827]"
                            />
                            <span className="font-bold text-slate-400">×</span>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={sizeCalcWid}
                              onChange={(e) => setSizeCalcWid(e.target.value)}
                              placeholder="W"
                              className="w-14 rounded-lg border border-[#E7E4DC] bg-white px-2 py-1 font-bold text-[#111827]"
                            />
                            <select
                              value={sizeCalcUnit}
                              onChange={(e) => setSizeCalcUnit(e.target.value as 'ft' | 'in' | 'mm')}
                              className="rounded-lg border border-[#E7E4DC] bg-white px-1.5 py-1 font-semibold text-slate-700"
                            >
                              <option value="ft">ft</option>
                              <option value="in">in</option>
                              <option value="mm">mm</option>
                            </select>
                            <span className="text-slate-500">×</span>
                            <input
                              type="number"
                              min={1}
                              step="any"
                              value={sizeCalcPcs}
                              onChange={(e) => setSizeCalcPcs(e.target.value)}
                              placeholder="Pcs"
                              className="w-12 rounded-lg border border-[#E7E4DC] bg-white px-2 py-1 font-bold text-[#111827]"
                            />
                            <span className="text-slate-500">pcs</span>
                            <select
                              value={sizeCalcRound}
                              onChange={(e) => setSizeCalcRound(Number(e.target.value) as 0 | 3 | 6)}
                              className="rounded-lg border border-[#E7E4DC] bg-white px-1.5 py-1 font-semibold text-slate-700"
                              title="Door/Ply slab rounding"
                            >
                              <option value={0}>Exact</option>
                              <option value={3}>Round 3&quot;</option>
                              <option value={6}>Round 6&quot;</option>
                            </select>
                            <span className="tabular-nums font-bold text-[#C85A32]">= {sqFt} SqFt</span>
                            <button
                              type="button"
                              onClick={() => {
                                if (sqFt <= 0) return;
                                const isSqFtAlt = Boolean(
                                  it.alt_uom && /sqft|sq\.?ft/i.test(it.alt_uom)
                                );
                                const isSheetBase =
                                  /sheet|board|ply/i.test(it.base_uom || '') &&
                                  Number(it.conversion_factor || 0) > 1;
                                if (isSqFtAlt) {
                                  setUseSecondaryMap((prev) => ({ ...prev, [it.id]: true }));
                                  setCart((prev) => ({ ...prev, [it.id]: sqFt }));
                                } else if (isSheetBase) {
                                  const sheets =
                                    Math.round((sqFt / Number(it.conversion_factor)) * 1000) / 1000;
                                  setCart((prev) => ({ ...prev, [it.id]: sheets }));
                                } else {
                                  setCart((prev) => ({ ...prev, [it.id]: sqFt }));
                                }
                                setLineSizeLabels((prev) => ({ ...prev, [it.id]: labelPreview }));
                                setSizeCalcOpenId(null);
                              }}
                              className="ml-auto rounded-lg bg-[#111827] px-2.5 py-1 font-bold text-white hover:bg-[#C85A32]"
                            >
                              Apply
                            </button>
                          </div>
                          {lineSizeLabels[it.id] && (
                            <button
                              type="button"
                              onClick={() =>
                                setLineSizeLabels((prev) => {
                                  const copy = { ...prev };
                                  delete copy[it.id];
                                  return copy;
                                })
                              }
                              className="mt-1 text-[10px] font-semibold text-rose-600 underline"
                            >
                              Clear size tag
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {pricingEnabled && qtyInCart > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 pl-11 text-[11px]">
                        <label className="inline-flex items-center gap-1 rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-1 text-slate-600">
                          <span>Rate ₹</span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            placeholder="Auto"
                            value={lineRateOverrides[it.id] || ''}
                            onChange={(e) =>
                              setLineRateOverrides((prev) => ({ ...prev, [it.id]: e.target.value }))
                            }
                            className="w-16 bg-transparent font-bold text-[#111827] focus:outline-none"
                          />
                        </label>
                        <label className="inline-flex items-center gap-1 rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-1 text-slate-600">
                          <span>Disc %</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="any"
                            placeholder="Auto"
                            value={lineDiscOverrides[it.id] || ''}
                            onChange={(e) =>
                              setLineDiscOverrides((prev) => ({ ...prev, [it.id]: e.target.value }))
                            }
                            className="w-12 bg-transparent font-bold text-[#111827] focus:outline-none"
                          />
                        </label>
                      </div>
                    )}

                    {it.track_batch_shade && batches.length > 1 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 pl-11">
                        {batches.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() =>
                              setSelectedBatchMap((prev) => ({ ...prev, [it.id]: b.id }))
                            }
                            className={`tabular-nums rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                              activeBatchId === b.id
                                ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {b.batch_shade_code} • {b.qty_available} avail
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!searchQuery.trim() && (filteredItems.length > visibleItems.length || showAllItems) && (
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <span>
                  Showing {visibleItems.length} of {filteredItems.length} SKUs
                </span>
                {showAllItems ? (
                  <button
                    type="button"
                    onClick={() => setShowAllItems(false)}
                    className="font-semibold text-[#C85A32] hover:text-[#9A3F1F]"
                  >
                    Show less
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAllItems(true)}
                    className="font-semibold text-[#C85A32] hover:text-[#9A3F1F]"
                  >
                    Show all ({filteredItems.length})
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Step 3A — Compact Mobile/Tablet Checkout Bar (leaves full screen for picking materials) */}
      <div className="sticky bottom-[80px] z-20 lg:hidden">
        <button
          type="button"
          onClick={() => setCheckoutSheetOpen(true)}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-left text-slate-900 shadow-lg shadow-slate-900/10 active:scale-[0.99]"
        >
          <div className="min-w-0">
            <p className="tabular-nums truncate text-[11px] font-medium text-slate-500">
              {cartSummary.lineCount} {cartSummary.lineCount === 1 ? 'item' : 'items'}
              {selectedParty ? ` · ${selectedParty.name}` : ' · Pick a buyer'}
            </p>
            <p className="tabular-nums text-base font-bold tracking-tight text-slate-900">
              {pricingEnabled
                ? formatINR(cartSummary.grandTotal, true)
                : `${cartSummary.totalUnits} ${cartSummary.totalUnits === 1 ? 'unit' : 'units'} · A5 DC`}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#C85A32] px-3.5 py-2.5 text-xs font-semibold text-white">
            Review &amp; Issue
            <ChevronUp className="h-4 w-4" />
          </span>
        </button>
      </div>

      {/* Mobile/Tablet Slide-Up Checkout Sheet */}
      {(checkoutSheetOpen || dupWarning) && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-slate-900/35 backdrop-blur-sm lg:hidden"
          onClick={() => {
            if (!dupWarning) setCheckoutSheetOpen(false);
          }}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#0B1221] px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-4 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#F2D5C8]">
                  Step 3 • Checkout
                </p>
                <p className="tabular-nums mt-0.5 text-xs text-slate-400">
                  {cartSummary.lineCount} {cartSummary.lineCount === 1 ? 'item' : 'items'} (
                  {cartSummary.totalUnits} {cartSummary.totalUnits === 1 ? 'unit' : 'units'})
                  {selectedParty
                    ? pricingEnabled
                      ? ` • ${selectedParty.name} (${selectedParty.default_discount_pct}% disc)`
                      : ` • ${selectedParty.name}`
                    : ' • Pick a buyer above'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutSheetOpen(false)}
                aria-label="Close checkout sheet"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {pricingEnabled ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white/10 p-1 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setTaxInclusive(true)}
                    className={`rounded-lg py-1.5 transition ${
                      taxInclusive ? 'bg-[#C85A32] text-white' : 'text-slate-300'
                    }`}
                  >
                    Rates include GST
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxInclusive(false)}
                    className={`rounded-lg py-1.5 transition ${
                      !taxInclusive ? 'bg-[#C85A32] text-white' : 'text-slate-300'
                    }`}
                  >
                    + GST Extra
                  </button>
                </div>
                <div className="space-y-1 rounded-xl bg-white/5 px-3 py-2 text-xs text-slate-300 tabular-nums">
                  <div className="flex justify-between">
                    <span>Taxable Value</span>
                    <span>{formatINR(cartSummary.totalTaxable, true)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{isInterstate ? 'IGST (Inter-state)' : 'CGST + SGST'}</span>
                    <span>{formatINR(cartSummary.totalTax, true)}</span>
                  </div>
                  <div className="flex justify-between border-t border-white/10 pt-1 text-base font-extrabold text-white">
                    <span>Total</span>
                    <span>{formatINR(cartSummary.grandTotal, true)}</span>
                  </div>
                  {staff.role === 'owner' && cartSummary.hasMarginData && (
                    <div className="flex justify-end pt-1">
                      <span
                        className={`tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          cartSummary.estMargin >= 0
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        Est. Margin {cartSummary.estMargin >= 0 ? '+' : ''}
                        {formatINR(cartSummary.estMargin)} ({cartSummary.marginPct}%)
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="tabular-nums text-2xl font-extrabold tracking-tight text-white">
                {`${cartSummary.totalUnits} ${cartSummary.totalUnits === 1 ? 'unit' : 'units'} (DC Only)`}
              </p>
            )}

            {pricingEnabled && cartSummary.commAmount > 0 && (
              <p className="tabular-nums mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                <Lock className="h-3 w-3" /> Hidden referral commission:{' '}
                {formatINR(cartSummary.commAmount)} (off-bill)
              </p>
            )}

            {dupWarning && (
              <div className="mt-3 rounded-2xl border border-amber-300/40 bg-amber-500/15 p-3 text-xs text-amber-200">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                  <span>Same party, item &amp; qty was billed in the last 30 mins.</span>
                </div>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDupWarning(false);
                      setDupPendingApprove(null);
                    }}
                    className="flex-1 rounded-xl border border-white/20 bg-white/10 py-2 font-semibold text-white"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const approve = dupPendingApprove ?? true;
                      setDupWarning(false);
                      setDupPendingApprove(null);
                      setCheckoutSheetOpen(false);
                      handleSubmitOrder(approve, true);
                    }}
                    className="flex-1 rounded-xl bg-amber-500 py-2 font-bold text-slate-950"
                  >
                    Keep &amp; Issue
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-2.5">
              {pricingEnabled && (
                <select
                  value={effectiveMode}
                  onChange={(e) => setIssueMode(e.target.value as 'challan' | 'invoice' | 'both')}
                  className="w-full rounded-xl border border-white/15 bg-white/10 px-3.5 py-3 text-xs font-semibold text-white focus:outline-none"
                >
                  <option value="challan" className="text-slate-900">
                    DC Only
                  </option>
                  <option value="invoice" disabled={dcOnlyLocked} className="text-slate-900">
                    GST Bill Only
                  </option>
                  <option value="both" disabled={dcOnlyLocked} className="text-slate-900">
                    Both (DC + GST Bill)
                  </option>
                </select>
              )}

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/15 bg-white/10 px-3.5 py-2.5 text-xs font-semibold text-white">
                <span>Don&apos;t deduct inventory (bill only)</span>
                <input
                  type="checkbox"
                  checked={skipStockDeduction}
                  onChange={(e) => setSkipStockDeduction(e.target.checked)}
                  className="h-4 w-4 accent-[#C85A32]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={submitting || !selectedParty || cartSummary.lineCount === 0}
                  onClick={() => {
                    setCheckoutSheetOpen(false);
                    handleSubmitOrder(false);
                  }}
                  className="rounded-2xl border border-white/15 bg-white/10 py-3 text-xs font-semibold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={submitting || !selectedParty || cartSummary.lineCount === 0}
                  onClick={() => {
                    setCheckoutSheetOpen(false);
                    handleSubmitOrder(true);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-[#C85A32] py-3 text-sm font-bold text-white shadow-md shadow-[#C85A32]/20 transition disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {submitting ? 'Issuing...' : pricingEnabled ? 'Issue Order' : 'Issue Challan'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      </div>

      {/* Step 3B — Desktop Sticky Calm White Order Slip (Right Column) */}
      <aside className="hidden lg:sticky lg:top-24 lg:col-span-4 lg:block">
        <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Order Summary
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {selectedParty ? selectedParty.name : 'No buyer selected yet'}
            </p>
            <p className="tabular-nums text-xs text-slate-500">
              {cartSummary.lineCount} {cartSummary.lineCount === 1 ? 'item' : 'items'} ·{' '}
              {cartSummary.totalUnits} {cartSummary.totalUnits === 1 ? 'unit' : 'units'}
              {selectedParty && pricingEnabled && selectedParty.default_discount_pct > 0
                ? ` · ${selectedParty.default_discount_pct}% disc`
                : ''}
            </p>
          </div>

          {/* Selected items mini-list */}
          {Object.keys(cart).length > 0 ? (
            <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto border-y border-slate-100 py-1">
              {Object.entries(cart).map(([id, qty]) => {
                const it = items.find((x) => x.id === id);
                if (!it || qty <= 0) return null;
                return (
                  <div key={id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <span className="truncate font-medium text-slate-700">{it.item_name}</span>
                    <span className="tabular-nums shrink-0 font-semibold text-slate-900">
                      {qty} {it.base_uom}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-6 text-center text-xs text-slate-400">
              Add materials from the list to build your order
            </div>
          )}

          <div>
            {pricingEnabled ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] p-1 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setTaxInclusive(true)}
                    className={`rounded-lg py-1.5 transition ${
                      taxInclusive
                        ? 'bg-[#111827] text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Rates incl. GST
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxInclusive(false)}
                    className={`rounded-lg py-1.5 transition ${
                      !taxInclusive
                        ? 'bg-[#111827] text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    + GST Extra
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                  <label className="rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-1">
                    <span className="block text-slate-500">Freight ₹</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={freight}
                      onChange={(e) => setFreight(e.target.value)}
                      className="w-full bg-transparent font-bold text-[#111827] focus:outline-none"
                    />
                  </label>
                  <label className="rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-1">
                    <span className="block text-slate-500">Hamali ₹</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={hamali}
                      onChange={(e) => setHamali(e.target.value)}
                      className="w-full bg-transparent font-bold text-[#111827] focus:outline-none"
                    />
                  </label>
                  <label className="rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-1">
                    <span className="block text-slate-500">Cutting ₹</span>
                    <input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={cutting}
                      onChange={(e) => setCutting(e.target.value)}
                      className="w-full bg-transparent font-bold text-[#111827] focus:outline-none"
                    />
                  </label>
                </div>
                <div className="space-y-1 text-xs text-slate-600 tabular-nums">
                  <div className="flex justify-between">
                    <span>Taxable Value</span>
                    <span className="font-medium text-slate-800">
                      {formatINR(cartSummary.totalTaxable, true)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{isInterstate ? 'IGST (Inter-state)' : 'CGST + SGST'}</span>
                    <span className="font-medium text-slate-800">
                      {formatINR(cartSummary.totalTax, true)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-500">
                      <input
                        type="checkbox"
                        checked={autoRoundOff}
                        onChange={(e) => setAutoRoundOff(e.target.checked)}
                        className="accent-[#C85A32]"
                      />
                      Auto Round-off
                    </label>
                    <span>{cartSummary.roundOff >= 0 ? `+${cartSummary.roundOff.toFixed(2)}` : cartSummary.roundOff.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-1.5 text-lg font-bold tracking-tight text-slate-900">
                    <span>Grand Total</span>
                    <span>{formatINR(cartSummary.grandTotal, true)}</span>
                  </div>
                  {staff.role === 'owner' && cartSummary.hasMarginData && (
                    <div className="flex justify-end pt-0.5">
                      <span
                        className={`tabular-nums inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          cartSummary.estMargin >= 0
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                            : 'bg-rose-50 text-rose-700 border border-rose-200/70'
                        }`}
                        title="Owner-only live margin estimate based on weighted avg purchase cost"
                      >
                        Est. Margin {cartSummary.estMargin >= 0 ? '+' : ''}
                        {formatINR(cartSummary.estMargin)} ({cartSummary.marginPct}%)
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="tabular-nums text-xl font-bold tracking-tight text-slate-900">
                {`${cartSummary.totalUnits} ${cartSummary.totalUnits === 1 ? 'unit' : 'units'} · 2-Copy A4 DC`}
              </p>
            )}
            {pricingEnabled && cartSummary.commAmount > 0 && (
              <p className="tabular-nums mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                <Lock className="h-3 w-3" /> Off-bill commission: {formatINR(cartSummary.commAmount)}
              </p>
            )}
          </div>

          {dupWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="flex items-start gap-2 font-semibold">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>Same party, item &amp; qty was billed in the last 30 mins.</span>
              </div>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDupWarning(false);
                    setDupPendingApprove(null);
                  }}
                  className="flex-1 rounded-lg border border-amber-300 bg-white py-1.5 font-semibold text-amber-800"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const approve = dupPendingApprove ?? true;
                    setDupWarning(false);
                    setDupPendingApprove(null);
                    handleSubmitOrder(approve, true);
                  }}
                  className="flex-1 rounded-lg bg-amber-600 py-1.5 font-semibold text-white"
                >
                  Keep &amp; Issue
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            {pricingEnabled && (
              <select
                value={effectiveMode}
                onChange={(e) => setIssueMode(e.target.value as 'challan' | 'invoice' | 'both')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-semibold text-slate-800 focus:border-[#C85A32] focus:bg-white focus:outline-none"
              >
                <option value="challan">DC Only (A5)</option>
                <option value="invoice" disabled={dcOnlyLocked}>
                  GST Bill Only
                </option>
                <option value="both" disabled={dcOnlyLocked}>
                  Both (DC + GST Bill)
                </option>
              </select>
            )}

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs font-semibold text-[#111827]">
              <span>Don&apos;t deduct inventory (bill only)</span>
              <input
                type="checkbox"
                checked={skipStockDeduction}
                onChange={(e) => setSkipStockDeduction(e.target.checked)}
                className="h-4 w-4 accent-[#C85A32]"
              />
            </label>

            {pricingEnabled && (cashAccountId || upiAccountId) && (
              <div className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 space-y-2">
                <label className="flex items-center justify-between text-xs font-semibold text-[#111827] cursor-pointer">
                  <span>Paid Cash / UPI Now</span>
                  <input
                    type="checkbox"
                    checked={instantPaid}
                    onChange={(e) => setInstantPaid(e.target.checked)}
                    className="h-4 w-4 accent-[#C85A32]"
                  />
                </label>
                {instantPaid && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['cash', 'upi'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setInstantMode(m)}
                        className={`rounded-lg py-1 text-[11px] font-bold uppercase border ${
                          instantMode === m
                            ? 'bg-[#C85A32] text-white border-[#C85A32]'
                            : 'bg-white text-slate-600 border-[#E7E4DC]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={submitting || !selectedParty || cartSummary.lineCount === 0}
              onClick={() => handleSubmitOrder(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#C85A32] py-3 text-sm font-semibold text-white transition hover:bg-[#B24D28] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting ? 'Issuing...' : pricingEnabled ? 'Issue & Print Order' : 'Issue & Print DC (A5)'}
              <ArrowRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              disabled={submitting || !selectedParty || cartSummary.lineCount === 0}
              onClick={() => handleSubmitOrder(false)}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Save as Draft
            </button>
          </div>
        </div>
      </aside>

      <QuickPartyDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onCreated={(party, meta) => {
          setParties((prev) => [party, ...prev]);
          setPartyId(party.id);
          if (meta && meta.commissionPct > 0) {
            setPartyCommissions((prev) => ({ ...prev, [party.id]: meta.commissionPct }));
          }
        }}
      />

      <DualPdfShareModal payload={sharePayload} onClose={() => setSharePayload(null)} />
      </div>
    </div>
  );
}
