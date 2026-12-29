import crypto from 'crypto';
import { Router, Response } from 'express';
import { AuthedRequest, requireStaffAuth } from '../middleware/auth';
import { ramUpload } from '../middleware/upload';
import { getSupabaseAdmin } from '../lib/supabase';
import { isMissingSchemaError } from '../lib/dbErrors';
import { buildEwayBillJsonV103 } from '../services/ewayBillJson';
import { buildNicEInvoiceJsonV11, resolveGstStateCode } from '../services/einvoiceJson';
import { Gstr2bInvoice, reconcileGstr2b } from '../services/gstr2bMatcher';
import { classifyAskIntent } from '../services/askBusiness';
import { parseBulkItemsFile, parseBulkPartiesFile } from '../services/bulkImporter';
import { getDefaultGodownId, resolveBestBatchForOrder } from '../lib/godowns';
import { computeWeightedAvgCost } from '../services/inventoryMath';
import { getIndianFyRange, computeBalanceSheet, CustomLedgerInput } from '../services/financialYear';

export const phase4Router = Router();

function istToday(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

interface JvBalanceEntry {
  date?: string;
  created_at?: string;
  debit_account?: string;
  debit_party_id?: string | null;
  credit_account?: string;
  credit_party_id?: string | null;
  amount?: number;
}

/**
 * Applies Journal Vouchers (JVs) to customer (debtorBal) and supplier (supplierBal) maps.
 * Customer (Sundry Debtor): Debit (+), Credit (-).
 * Supplier (Sundry Creditor): Credit (+), Debit (-).
 */
function applyJvsToPartyMaps(
  jvs: JvBalanceEntry[],
  parties: Array<{ id: string; name: string; party_type: string }>,
  debtorBal: Map<string, number>,
  supplierBal: Map<string, number>,
  start?: string,
  end?: string
) {
  const partyById = new Map(parties.map((p) => [p.id, p]));
  const partyByName = new Map(parties.map((p) => [p.name.trim().toLowerCase(), p]));

  for (const jv of jvs) {
    const dt = String(jv.date || jv.created_at || '').slice(0, 10);
    if (start && end && dt && (dt < start || dt > end)) continue;
    const amt = Number(jv.amount || 0);
    if (amt <= 0) continue;

    const dName = String(jv.debit_account || '').trim().toLowerCase();
    const drParty = jv.debit_party_id ? partyById.get(jv.debit_party_id) : partyByName.get(dName);
    if (drParty) {
      if (drParty.party_type === 'supplier') {
        supplierBal.set(`id:${drParty.id}`, (supplierBal.get(`id:${drParty.id}`) || 0) - amt);
      } else {
        debtorBal.set(drParty.id, (debtorBal.get(drParty.id) || 0) + amt);
      }
    } else if (!jv.debit_party_id && dName) {
      const nameKey = `name:${dName}`;
      if (supplierBal.has(nameKey)) supplierBal.set(nameKey, (supplierBal.get(nameKey) || 0) - amt);
    }

    const cName = String(jv.credit_account || '').trim().toLowerCase();
    const crParty = jv.credit_party_id ? partyById.get(jv.credit_party_id) : partyByName.get(cName);
    if (crParty) {
      if (crParty.party_type === 'supplier') {
        supplierBal.set(`id:${crParty.id}`, (supplierBal.get(`id:${crParty.id}`) || 0) + amt);
      } else {
        debtorBal.set(crParty.id, (debtorBal.get(crParty.id) || 0) - amt);
      }
    } else if (!jv.credit_party_id && cName) {
      const nameKey = `name:${cName}`;
      if (supplierBal.has(nameKey)) supplierBal.set(nameKey, (supplierBal.get(nameKey) || 0) + amt);
    }
  }
}

// GET /ops/dashboard/today — Single aggregated Morning Trade Desk pulse
phase4Router.get('/dashboard/today', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const today = istToday();
  const dayStart = `${today}T00:00:00+05:30`;

  const [docsRes, dcLinksRes, draftsRes, itemsRes, vchRes, pendingRes] = await Promise.all([
    supabase
      .from('documents')
      .select('id, total_amount, paid_amount, doc_type, status')
      .eq('client_id', clientId)
      .eq('status', 'approved')
      .gte('created_at', dayStart),
    supabase
      .from('dc_invoice_links')
      .select('dc_document_id, converted_amount')
      .eq('client_id', clientId),
    supabase
      .from('whatsapp_drafts')
      .select('id', { count: 'exact', head: true })
      .eq('client_id', clientId)
      .in('status', ['pending', 'needs_review']),
    supabase
      .from('client_items')
      .select('id, min_stock_alert, item_batches(qty_available)')
      .eq('client_id', clientId)
      .eq('is_active', true),
    supabase
      .from('vouchers')
      .select('amount, voucher_type, approval_status')
      .eq('client_id', clientId)
      .eq('voucher_date', today)
      .eq('approval_status', 'approved'),
    supabase
      .from('vouchers')
      .select('id', { count: 'exact', head: true })
      .eq('client_id', clientId)
      .eq('approval_status', 'pending_handover'),
  ]);

  const convertedByDc = new Map<string, number>();
  if (!isMissingSchemaError(dcLinksRes.error)) {
    for (const l of dcLinksRes.data || []) {
      convertedByDc.set(l.dc_document_id, (convertedByDc.get(l.dc_document_id) || 0) + Number(l.converted_amount || 0));
    }
  }

  const todaySales = (docsRes.data || [])
    .filter((d) => d.doc_type !== 'return')
    .reduce((s, d) => {
      const conv = d.doc_type === 'challan' ? (convertedByDc.get(d.id) || 0) : 0;
      return s + Math.max(0, Number(d.total_amount || 0) - conv);
    }, 0);

  const moneyInToday = isMissingSchemaError(vchRes.error)
    ? 0
    : (vchRes.data || [])
        .filter((v) => v.voucher_type === 'receipt')
        .reduce((s, v) => s + Number(v.amount || 0), 0);

  let lowStockCount = 0;
  for (const it of itemsRes.data || []) {
    const qty = (Array.isArray(it.item_batches) ? it.item_batches : []).reduce(
      (s: number, b: { qty_available?: number }) => s + Number(b.qty_available || 0),
      0
    );
    if (qty <= Number(it.min_stock_alert || 5)) lowStockCount += 1;
  }

  res.json({
    ok: true,
    today,
    todaySales: Math.round(todaySales * 100) / 100,
    moneyInToday: Math.round(moneyInToday * 100) / 100,
    pendingDrafts: draftsRes.count || 0,
    pendingHandovers: isMissingSchemaError(pendingRes.error) ? 0 : pendingRes.count || 0,
    lowStockCount,
  });
});

// POST /ops/ask — Safe allowlisted 8-intent "Ask Your Business" bar (NO raw LLM SQL!)
phase4Router.post('/ask', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, role } = req.staff!;
  const query = String(req.body?.query || '');
  const { intent, keyword } = classifyAskIntent(query);

  if (role === 'godown' && ['overdue_parties', 'party_due', 'commission_pending', 'brand_sales_month'].includes(intent)) {
    res.json({ ok: true, intent, title: 'Restricted in Godown Mode', rows: [], ctaRoute: '/stock' });
    return;
  }

  switch (intent) {
    case 'overdue_parties': {
      const { data } = await supabase
        .from('documents')
        .select('party_id, total_amount, paid_amount, parties!documents_party_id_fkey(name)')
        .eq('client_id', clientId)
        .eq('status', 'approved')
        .in('doc_type', ['invoice', 'challan']);
      const map = new Map<string, number>();
      for (const d of data || []) {
        const p = Array.isArray(d.parties) ? d.parties[0] : d.parties;
        const due = Math.max(0, Number(d.total_amount || 0) - Number(d.paid_amount || 0));
        if (due > 0.01) map.set(p?.name || 'Party', (map.get(p?.name || 'Party') || 0) + due);
      }
      const rows = Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([label, value]) => ({ label, value: `₹${Math.round(value).toLocaleString('en-IN')}` }));
      res.json({ ok: true, intent, title: 'Top Pending Receivables', rows, ctaRoute: '/money' });
      return;
    }
    case 'low_stock': {
      const { data } = await supabase
        .from('client_items')
        .select('item_name, base_uom, min_stock_alert, item_batches(qty_available)')
        .eq('client_id', clientId)
        .eq('is_active', true);
      const rows = (data || [])
        .map((it) => {
          const qty = (Array.isArray(it.item_batches) ? it.item_batches : []).reduce(
            (s: number, b: { qty_available?: number }) => s + Number(b.qty_available || 0),
            0
          );
          return { label: it.item_name, qty, min: Number(it.min_stock_alert || 5), uom: it.base_uom };
        })
        .filter((x) => x.qty <= x.min)
        .slice(0, 8)
        .map((x) => ({ label: x.label, value: `${x.qty} ${x.uom} (min ${x.min})` }));
      res.json({ ok: true, intent, title: 'Low Stock Alerts', rows, ctaRoute: '/stock' });
      return;
    }
    case 'item_stock': {
      const { data } = await supabase
        .from('client_items')
        .select('item_name, base_uom, item_batches(qty_available)')
        .eq('client_id', clientId)
        .eq('is_active', true)
        .ilike('item_name', `%${keyword}%`)
        .limit(8);
      const rows = (data || []).map((it) => {
        const qty = (Array.isArray(it.item_batches) ? it.item_batches : []).reduce(
          (s: number, b: { qty_available?: number }) => s + Number(b.qty_available || 0),
          0
        );
        return { label: it.item_name, value: `${qty} ${it.base_uom}` };
      });
      res.json({ ok: true, intent, title: `Stock for "${keyword || 'all'}"`, rows, ctaRoute: '/stock' });
      return;
    }
    case 'commission_pending': {
      const { data } = await supabase
        .from('commission_ledger')
        .select('commission_amount, parties(name)')
        .eq('client_id', clientId)
        .eq('payout_status', 'pending');
      const map = new Map<string, number>();
      for (const c of data || []) {
        const p = Array.isArray(c.parties) ? c.parties[0] : c.parties;
        map.set(p?.name || 'Partner', (map.get(p?.name || 'Partner') || 0) + Number(c.commission_amount || 0));
      }
      const rows = Array.from(map.entries()).map(([label, val]) => ({
        label,
        value: `₹${Math.round(val).toLocaleString('en-IN')}`,
      }));
      res.json({ ok: true, intent, title: 'Pending Commissions', rows, ctaRoute: '/parties' });
      return;
    }
    case 'dead_stock': {
      const cutoff = new Date(Date.now() - 90 * 86400000).toISOString();
      const [itemsRes, soldRes] = await Promise.all([
        supabase.from('client_items').select('id, item_name, base_uom, created_at, item_batches(qty_available)').eq('client_id', clientId).eq('is_active', true),
        supabase.from('document_items').select('item_id, documents!inner(status, created_at)').eq('client_id', clientId).gte('documents.created_at', cutoff),
      ]);
      const activeIds = new Set((soldRes.data || []).map((s) => s.item_id));
      const rows = (itemsRes.data || [])
        .filter((it) => !activeIds.has(it.id) && String(it.created_at || '') <= cutoff)
        .map((it) => {
          const qty = (Array.isArray(it.item_batches) ? it.item_batches : []).reduce(
            (s: number, b: { qty_available?: number }) => s + Number(b.qty_available || 0),
            0
          );
          return { label: it.item_name, value: `${qty} ${it.base_uom} idle 90d+`, qty };
        })
        .filter((r) => r.qty > 0)
        .slice(0, 8);
      res.json({ ok: true, intent, title: 'Dead Stock (90+ Days)', rows, ctaRoute: '/stock' });
      return;
    }
    case 'brand_sales_month': {
      const monthStart = `${istToday().slice(0, 7)}-01T00:00:00+05:30`;
      const { data } = await supabase
        .from('document_items')
        .select('line_total, client_items(brand), documents!inner(status, doc_type, created_at)')
        .eq('client_id', clientId)
        .eq('documents.status', 'approved')
        .gte('documents.created_at', monthStart);
      const map = new Map<string, number>();
      for (const r of data || []) {
        const ci = Array.isArray(r.client_items) ? r.client_items[0] : r.client_items;
        const brand = ci?.brand || 'Unbranded';
        map.set(brand, (map.get(brand) || 0) + Number(r.line_total || 0));
      }
      const rows = Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([label, val]) => ({ label, value: `₹${Math.round(val).toLocaleString('en-IN')}` }));
      res.json({ ok: true, intent, title: 'Top Brands This Month', rows, ctaRoute: '/history' });
      return;
    }
    case 'party_due': {
      const { data } = await supabase
        .from('documents')
        .select('total_amount, paid_amount, parties!documents_party_id_fkey(name)')
        .eq('client_id', clientId)
        .eq('status', 'approved');
      const map = new Map<string, number>();
      for (const d of data || []) {
        const p = Array.isArray(d.parties) ? d.parties[0] : d.parties;
        const name = p?.name || 'Party';
        if (keyword && !name.toLowerCase().includes(keyword)) continue;
        const due = Math.max(0, Number(d.total_amount || 0) - Number(d.paid_amount || 0));
        map.set(name, (map.get(name) || 0) + due);
      }
      const rows = Array.from(map.entries()).slice(0, 6).map(([label, v]) => ({
        label,
        value: `₹${Math.round(v).toLocaleString('en-IN')}`,
      }));
      res.json({ ok: true, intent, title: `Party Due (${keyword || 'all'})`, rows, ctaRoute: '/money' });
      return;
    }
    default: {
      const today = istToday();
      const { data } = await supabase
        .from('documents')
        .select('total_amount')
        .eq('client_id', clientId)
        .eq('status', 'approved')
        .gte('created_at', `${today}T00:00:00+05:30`);
      const sum = (data || []).reduce((s, d) => s + Number(d.total_amount || 0), 0);
      res.json({
        ok: true,
        intent: 'today_pulse',
        title: intent === 'unknown' ? 'Try: "overdue parties", "low stock", "dead stock", "brand sales"' : "Today's Pulse",
        rows: [
          { label: "Today's Dispatched Value", value: `₹${Math.round(sum).toLocaleString('en-IN')}` },
          { label: 'Bills / DCs Issued Today', value: String((data || []).length) },
        ],
        ctaRoute: '/money',
      });
    }
  }
});

// ── GODOWNS & INTER-GODOWN TRANSFERS ──────────────────────────────────────────
phase4Router.get('/godowns', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('godowns')
    .select('*')
    .eq('client_id', req.staff!.clientId)
    .eq('is_active', true)
    .order('is_default', { ascending: false });
  if (isMissingSchemaError(error)) {
    res.json({ ok: true, migrationPending: true, godowns: [] });
    return;
  }
  res.json({ ok: true, godowns: data || [] });
});

phase4Router.post('/godowns', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Godown name required' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('godowns')
    .insert({ client_id: req.staff!.clientId, name, address: req.body?.address || null })
    .select('*')
    .single();
  if (isMissingSchemaError(error)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }
  res.status(201).json({ ok: true, godown: data });
});

phase4Router.post('/godowns/transfer', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase.rpc('transfer_stock_atomic', {
    p_client_id: req.staff!.clientId,
    p_from_batch_id: req.body?.from_batch_id,
    p_to_godown_id: req.body?.to_godown_id,
    p_qty: Number(req.body?.qty || 0),
    p_note: req.body?.note || null,
    p_staff_id: req.staff!.staffUserId,
  });
  if (isMissingSchemaError(error)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  if (error) {
    res.status(409).json({ error: error.message });
    return;
  }
  res.json({ ok: true, result: data });
});

// ── DEAD STOCK RADAR ──────────────────────────────────────────────────────────
phase4Router.get('/stock/dead-stock', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const days = Math.max(30, Number(req.query.days || 90));
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  const supabase = getSupabaseAdmin()!;
  const [itemsRes, soldRes] = await Promise.all([
    supabase
      .from('client_items')
      .select('id, item_name, brand, category, base_uom, mrp, created_at, item_batches(qty_available)')
      .eq('client_id', req.staff!.clientId)
      .eq('is_active', true),
    supabase
      .from('document_items')
      .select('item_id, documents!inner(created_at, status)')
      .eq('client_id', req.staff!.clientId)
      .gte('documents.created_at', cutoff),
  ]);
  const soldSet = new Set((soldRes.data || []).map((s) => s.item_id));
  const dead = (itemsRes.data || [])
    .filter((it) => !soldSet.has(it.id) && String(it.created_at || '') <= cutoff)
    .map((it) => {
      const qty = (Array.isArray(it.item_batches) ? it.item_batches : []).reduce(
        (s: number, b: { qty_available?: number }) => s + Number(b.qty_available || 0),
        0
      );
      return {
        id: it.id,
        item_name: it.item_name,
        brand: it.brand,
        category: it.category,
        uom: it.base_uom,
        qty,
        est_value: Math.round(qty * Number(it.mrp || 0)),
      };
    })
    .filter((x) => x.qty > 0)
    .sort((a, b) => b.est_value - a.est_value);

  res.json({ ok: true, days, items: dead });
});

// ── SALES ORDERS (PARTIAL DISPATCHES) ─────────────────────────────────────────
phase4Router.get('/sales-orders', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('sales_orders')
    .select('*, parties(name), sales_order_items(*)')
    .eq('client_id', req.staff!.clientId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (isMissingSchemaError(error)) {
    res.json({ ok: true, migrationPending: true, salesOrders: [] });
    return;
  }
  res.json({ ok: true, salesOrders: data || [] });
});

phase4Router.post('/sales-orders', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const partyId = String(req.body?.party_id || '');
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!partyId || items.length === 0) {
    res.status(400).json({ error: 'Party and at least 1 item required' });
    return;
  }
  const { count, error: countErr } = await supabase
    .from('sales_orders')
    .select('*', { count: 'exact', head: true })
    .eq('client_id', clientId);
  if (isMissingSchemaError(countErr)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  const soNumber = `SO/${String((count || 0) + 1).padStart(4, '0')}`;
  const { data: so, error } = await supabase
    .from('sales_orders')
    .insert({
      client_id: clientId,
      so_number: soNumber,
      party_id: partyId,
      site_name: req.body?.site_name || null,
      notes: req.body?.notes || null,
      created_by: staffUserId,
    })
    .select('*')
    .single();
  if (error || !so) {
    res.status(500).json({ error: error?.message || 'Failed to create sales order' });
    return;
  }
  await supabase.from('sales_order_items').insert(
    items.map((i: { client_item_id: string; item_name: string; uom?: string; ordered_qty: number; unit_rate?: number }) => ({
      client_id: clientId,
      sales_order_id: so.id,
      client_item_id: i.client_item_id,
      item_name: i.item_name,
      uom: i.uom || 'Nos',
      ordered_qty: Number(i.ordered_qty),
      unit_rate: Number(i.unit_rate || 0),
    }))
  );
  res.status(201).json({ ok: true, salesOrder: so });
});

phase4Router.post('/sales-orders/:id/dispatch', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const soId = String(req.params.id);
  const dispatchQty = Number(req.body?.qty || 0);
  const itemId = String(req.body?.sales_order_item_id || '');
  const createChallan = Boolean(req.body?.create_challan);
  const requestedGodownId = req.body?.godown_id ? String(req.body.godown_id) : null;

  if (!itemId || dispatchQty <= 0) {
    res.status(400).json({ error: 'Valid item and quantity required' });
    return;
  }
  const { data: soi } = await supabase
    .from('sales_order_items')
    .select('*')
    .eq('id', itemId)
    .eq('client_id', clientId)
    .single();
  if (!soi) {
    res.status(404).json({ error: 'Sales order item not found' });
    return;
  }

  let challanDocumentId: string | null = null;
  let challanDocNumber: string | null = null;

  if (createChallan) {
    const { data: so } = await supabase
      .from('sales_orders')
      .select('id, so_number, party_id, site_name')
      .eq('id', soId)
      .eq('client_id', clientId)
      .single();
    if (!so) {
      res.status(404).json({ error: 'Sales order not found' });
      return;
    }

    const picked = await resolveBestBatchForOrder(
      supabase,
      clientId,
      soi.client_item_id,
      requestedGodownId,
      dispatchQty
    );
    const resolvedGodownId = picked.godownId || requestedGodownId || (await getDefaultGodownId(supabase, clientId));
    const unitRate = Number(soi.unit_rate || 0);
    const lineTotal = Math.round(dispatchQty * unitRate * 100) / 100;

    const docPayload: Record<string, unknown> = {
      client_id: clientId,
      doc_type: 'challan',
      book_type: 'memo',
      status: 'draft',
      party_id: so.party_id,
      idempotency_key: crypto.randomUUID(),
      subtotal_taxable: lineTotal,
      total_cgst: 0,
      total_sgst: 0,
      total_igst: 0,
      total_amount: lineTotal,
      return_note: `Dispatched from ${so.so_number}${so.site_name ? ` (${so.site_name})` : ''}`,
      created_by: staffUserId,
    };
    if (resolvedGodownId) docPayload.godown_id = resolvedGodownId;

    let docIns = await supabase.from('documents').insert(docPayload).select('id').single();
    if (docIns.error && isMissingSchemaError(docIns.error) && 'godown_id' in docPayload) {
      delete docPayload.godown_id;
      docIns = await supabase.from('documents').insert(docPayload).select('id').single();
    }
    if (docIns.error || !docIns.data) {
      res.status(500).json({ error: docIns.error?.message || 'Failed to create Delivery Challan' });
      return;
    }
    challanDocumentId = docIns.data.id as string;

    const itemPayload: Record<string, unknown> = {
      client_id: clientId,
      document_id: challanDocumentId,
      item_id: soi.client_item_id,
      batch_id: picked.batchId,
      qty: dispatchQty,
      uom: soi.uom || 'Nos',
      mrp: unitRate,
      discount_pct: 0,
      unit_rate: unitRate,
      taxable_value: lineTotal,
      gst_rate: 0,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
      line_total: lineTotal,
    };
    if (resolvedGodownId) itemPayload.godown_id = resolvedGodownId;

    let itemIns = await supabase.from('document_items').insert(itemPayload);
    if (itemIns.error && isMissingSchemaError(itemIns.error) && 'godown_id' in itemPayload) {
      delete itemPayload.godown_id;
      itemIns = await supabase.from('document_items').insert(itemPayload);
    }
    if (itemIns.error) {
      await supabase.from('documents').delete().eq('id', challanDocumentId).eq('client_id', clientId);
      res.status(500).json({ error: itemIns.error.message });
      return;
    }

    const { data: rpcRes, error: rpcErr } = await supabase.rpc('deduct_stock_atomic', {
      p_client_id: clientId,
      p_document_id: challanDocumentId,
      p_staff_user_id: staffUserId,
    });
    if (rpcErr) {
      await supabase.from('documents').delete().eq('id', challanDocumentId).eq('client_id', clientId);
      res.status(409).json({ error: rpcErr.message });
      return;
    }

    const rpcObj = (rpcRes && typeof rpcRes === 'object' ? rpcRes : null) as Record<string, unknown> | null;
    challanDocNumber = typeof rpcObj?.doc_number === 'string' ? rpcObj.doc_number : null;
    if (!challanDocNumber) {
      const { data: approvedDoc } = await supabase
        .from('documents')
        .select('doc_number')
        .eq('id', challanDocumentId)
        .eq('client_id', clientId)
        .maybeSingle();
      challanDocNumber = (approvedDoc?.doc_number as string | null) || null;
    }
  }

  const nextDisp = Math.min(Number(soi.ordered_qty), Number(soi.dispatched_qty || 0) + dispatchQty);
  await supabase.from('sales_order_items').update({ dispatched_qty: nextDisp }).eq('id', itemId);

  const { data: allItems } = await supabase.from('sales_order_items').select('ordered_qty, dispatched_qty').eq('sales_order_id', soId);
  const allDone = (allItems || []).every((i) => Number(i.dispatched_qty) >= Number(i.ordered_qty) - 0.001);
  await supabase.from('sales_orders').update({ status: allDone ? 'completed' : 'partial' }).eq('id', soId);

  res.json({
    ok: true,
    dispatched_qty: nextDisp,
    status: allDone ? 'completed' : 'partial',
    ...(challanDocumentId ? { challan_document_id: challanDocumentId, challan_doc_number: challanDocNumber } : {}),
  });
});

// ── POD & LR/BILTY ────────────────────────────────────────────────────────────
phase4Router.post('/documents/:id/pod', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { error } = await supabase
    .from('documents')
    .update({
      lr_number: req.body?.lr_number || null,
      transporter_name: req.body?.transporter_name || null,
      pod_image_data: req.body?.pod_image_data || null,
    })
    .eq('id', String(req.params.id))
    .eq('client_id', req.staff!.clientId);
  if (isMissingSchemaError(error)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }
  res.json({ ok: true });
});

// ── FACTORY BREAKAGE CLAIM SHEET ──────────────────────────────────────────────
phase4Router.get('/returns/breakage-claims', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data } = await supabase
    .from('client_items')
    .select('id, item_name, brand, category, base_uom, mrp, item_batches(qty_damaged, batch_shade_code)')
    .eq('client_id', req.staff!.clientId)
    .eq('is_active', true);

  const brandMap = new Map<string, { brand: string; totalQty: number; estValue: number; items: Array<{ item_name: string; qty: number; uom: string; shade: string }> }>();
  for (const it of data || []) {
    for (const b of (Array.isArray(it.item_batches) ? it.item_batches : []) as Array<{ qty_damaged?: number; batch_shade_code?: string }>) {
      const dmg = Number(b.qty_damaged || 0);
      if (dmg <= 0) continue;
      const brand = it.brand || 'Unbranded';
      const cur: { brand: string; totalQty: number; estValue: number; items: Array<{ item_name: string; qty: number; uom: string; shade: string }> } =
        brandMap.get(brand) || { brand, totalQty: 0, estValue: 0, items: [] };
      cur.totalQty += dmg;
      cur.estValue += Math.round(dmg * Number(it.mrp || 0));
      cur.items.push({ item_name: String(it.item_name), qty: dmg, uom: String(it.base_uom), shade: b.batch_shade_code || '-' });
      brandMap.set(brand, cur);
    }
  }
  res.json({ ok: true, claims: Array.from(brandMap.values()).sort((a, b) => b.estValue - a.estValue) });
});

// ── GOVT E-WAY BILL JSON v1.03 DOWNLOAD ───────────────────────────────────────
phase4Router.get('/exports/eway-bill/:docId', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data: doc } = await supabase
    .from('documents')
    .select('*, clients(business_name, gstin, city, state, template_settings), parties!documents_party_id_fkey(name, gstin, address, city, state), document_items(*, client_items(item_name, hsn_code))')
    .eq('id', String(req.params.docId))
    .eq('client_id', req.staff!.clientId)
    .maybeSingle();

  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }

  const client = Array.isArray(doc.clients) ? doc.clients[0] : doc.clients;
  const party = Array.isArray(doc.parties) ? doc.parties[0] : doc.parties;
  const items = Array.isArray(doc.document_items) ? doc.document_items : [];
  const interstate = Number(doc.total_igst || 0) > 0;

  const fromStateCode = Number(resolveGstStateCode(client?.gstin, client?.state, '27'));
  const toStateCode = Number(resolveGstStateCode(party?.gstin, party?.state, String(fromStateCode)));

  const json = buildEwayBillJsonV103({
    docNumber: doc.doc_number || 'INV',
    docType: doc.doc_type === 'challan' ? 'CHL' : 'INV',
    docDateIso: String(doc.created_at).slice(0, 10),
    fromGstin: client?.gstin || 'URP',
    fromTrdName: client?.business_name || 'Distributor',
    fromPlace: client?.city || '',
    fromStateCode,
    toGstin: party?.gstin || 'URP',
    toTrdName: party?.name || 'Buyer',
    toAddr1: party?.address || '',
    toPlace: party?.city || '',
    toStateCode,
    transporterName: (doc as { transporter_name?: string }).transporter_name || '',
    items: items.map((l: Record<string, unknown>) => {
      const ci = Array.isArray(l.client_items) ? l.client_items[0] : (l.client_items as Record<string, unknown> | null);
      const gst = Number(l.gst_rate || 18);
      return {
        productName: String(ci?.item_name || 'Material'),
        hsnCode: String(ci?.hsn_code || '0'),
        quantity: Number(l.qty || 1),
        qtyUnit: String(l.uom || 'NOS'),
        taxableAmount: Number(l.taxable_value || 0),
        cgstRate: interstate ? 0 : gst / 2,
        sgstRate: interstate ? 0 : gst / 2,
        igstRate: interstate ? gst : 0,
      };
    }),
  });

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="eway-${(doc.doc_number || 'doc').replace(/[^a-z0-9]/gi, '-')}.json"`);
  res.send(JSON.stringify(json, null, 2));
});

// ── FREE OFFICIAL NIC E-INVOICE v1.1 JSON DOWNLOAD (Upload at einvoice1.gst.gov.in) ─
phase4Router.get('/exports/einvoice-json/:docId', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data: doc } = await supabase
    .from('documents')
    .select('*, clients(business_name, gstin, city, state, template_settings), parties!documents_party_id_fkey(name, gstin, address, city, state), document_items(*, client_items(item_name, hsn_code))')
    .eq('id', String(req.params.docId))
    .eq('client_id', req.staff!.clientId)
    .maybeSingle();

  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const client = Array.isArray(doc.clients) ? doc.clients[0] : doc.clients;
  const party = Array.isArray(doc.parties) ? doc.parties[0] : doc.parties;
  if (!party?.gstin) {
    res.status(400).json({ error: 'E-Invoice JSON applies only to B2B invoices with a buyer GSTIN.' });
    return;
  }
  const tpl = (client?.template_settings || {}) as Record<string, unknown>;
  const sellerStateCode = resolveGstStateCode(client?.gstin, client?.state, '27');
  const buyerStateCode = resolveGstStateCode(party?.gstin, party?.state, sellerStateCode);
  const items = Array.isArray(doc.document_items) ? doc.document_items : [];

  const payload = buildNicEInvoiceJsonV11({
    docNumber: doc.doc_number || 'INV',
    docType: doc.doc_type === 'return' ? 'CRN' : 'INV',
    docDateIso: String(doc.created_at).slice(0, 10),
    sellerGstin: client?.gstin || '',
    sellerLegalName: client?.business_name || 'Distributor',
    sellerAddress: String(tpl.shop_address || client?.city || 'Main Road'),
    sellerLocation: client?.city || 'City',
    sellerPin: Number(tpl.shop_pincode || 400001) || 400001,
    sellerStateCode,
    buyerGstin: party.gstin,
    buyerLegalName: party.name || 'Buyer',
    buyerAddress: party.address || party.city || 'Market',
    buyerLocation: party.city || 'City',
    buyerPin: 400001,
    buyerStateCode,
    items: items.map((l: Record<string, unknown>) => {
      const ci = Array.isArray(l.client_items) ? l.client_items[0] : (l.client_items as Record<string, unknown> | null);
      return {
        itemName: String(ci?.item_name || 'Material'),
        hsnCode: String(ci?.hsn_code || '6907'),
        qty: Number(l.qty || 1),
        unit: String(l.uom || 'NOS'),
        unitPrice: Number(l.unit_rate || 0),
        discount: 0,
        taxableValue: Number(l.taxable_value || 0),
        gstRate: Number(l.gst_rate || 18),
        cgstAmount: Number(l.cgst_amount || 0),
        sgstAmount: Number(l.sgst_amount || 0),
        igstAmount: Number(l.igst_amount || 0),
        totalItemVal: Number(l.line_total || 0),
      };
    }),
  });

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="einvoice-${(doc.doc_number || 'doc').replace(/[^a-z0-9]/gi, '-')}.json"`);
  res.send(JSON.stringify([payload], null, 2));
});

// ── E-INVOICE IRN ADAPTER (NEVER WRITE FAKE IRNs) ─────────────────────────────
phase4Router.post('/gst/einvoice/:docId', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const docId = String(req.params.docId);
  const { data: doc } = await supabase
    .from('documents')
    .select('id, doc_number, total_amount, irn, parties!documents_party_id_fkey(gstin)')
    .eq('id', docId)
    .eq('client_id', req.staff!.clientId)
    .maybeSingle();
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const p = Array.isArray(doc.parties) ? doc.parties[0] : doc.parties;
  if (!p?.gstin) {
    res.status(400).json({ error: 'IRN applies only to B2B invoices with a buyer GSTIN.' });
    return;
  }
  if (!process.env.GSP_API_KEY) {
    res.status(400).json({
      error:
        'Live 1-click IRN requires a GSP API key. Use "Download E-Invoice JSON" to upload free on einvoice1.gst.gov.in.',
      code: 'GSP_NOT_CONFIGURED',
    });
    return;
  }
  res.status(501).json({
    error: 'Live GSP adapter ready — configure your GSP endpoint URL to generate production IRNs.',
    code: 'GSP_ENDPOINT_PENDING',
  });
});

// ── GSTR-2B RECONCILIATION (RAM-only JSON) ────────────────────────────────────
phase4Router.post('/gst/gstr2b/reconcile', requireStaffAuth, ramUpload.single('file'), async (req: AuthedRequest, res: Response) => {
  if (!req.file?.buffer) {
    res.status(400).json({ error: 'Upload a Govt GSTR-2B JSON file' });
    return;
  }
  let portal: Gstr2bInvoice[] = [];
  try {
    const parsed = JSON.parse(req.file.buffer.toString('utf8'));
    const b2b = parsed?.data?.docdata?.b2b || parsed?.b2b || [];
    for (const sup of b2b) {
      for (const inv of sup.inv || []) {
        portal.push({
          supplier_gstin: sup.ctin || sup.gstin || '',
          inv_number: inv.inum || '',
          taxable_amount: Number(inv.txval || inv.val || 0),
          tax_amount: Number(inv.igst || 0) + Number(inv.cgst || 0) + Number(inv.sgst || 0),
          total_amount: Number(inv.val || 0),
        });
      }
    }
  } catch {
    res.status(400).json({ error: 'Invalid GSTR-2B JSON format' });
    return;
  } finally {
    (req.file as unknown as { buffer: Buffer | null }).buffer = null;
  }

  const supabase = getSupabaseAdmin()!;
  const { data: bills, error } = await supabase
    .from('purchase_bills')
    .select('supplier_gstin, supplier_inv_no, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_amount')
    .eq('client_id', req.staff!.clientId);

  const books: Gstr2bInvoice[] = isMissingSchemaError(error)
    ? []
    : (bills || []).map((b) => ({
        supplier_gstin: b.supplier_gstin || '',
        inv_number: b.supplier_inv_no,
        taxable_amount: Number(b.taxable_amount || 0),
        tax_amount: Number(b.cgst_amount || 0) + Number(b.sgst_amount || 0) + Number(b.igst_amount || 0),
        total_amount: Number(b.total_amount || 0),
      }));

  const out = reconcileGstr2b(books, portal);
  res.json({ ok: true, ...out, portalCount: portal.length, booksCount: books.length });
});

// ── PDC CHEQUES LIFECYCLE ─────────────────────────────────────────────────────
phase4Router.get('/pdc', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('pdc_cheques')
    .select('*, parties(name), bank_accounts(account_name)')
    .eq('client_id', req.staff!.clientId)
    .order('cheque_date', { ascending: true });
  if (isMissingSchemaError(error)) {
    res.json({ ok: true, migrationPending: true, pdcs: [] });
    return;
  }
  res.json({ ok: true, pdcs: data || [] });
});

phase4Router.post('/pdc', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('pdc_cheques')
    .insert({
      client_id: req.staff!.clientId,
      party_id: req.body?.party_id,
      bank_account_id: req.body?.bank_account_id || null,
      cheque_number: String(req.body?.cheque_number || '').trim(),
      drawer_bank: req.body?.drawer_bank || null,
      cheque_date: req.body?.cheque_date || istToday(),
      amount: Number(req.body?.amount || 0),
      book_type: req.body?.book_type === 'memo' ? 'memo' : 'gst',
      note: req.body?.note || null,
    })
    .select('*')
    .single();
  if (isMissingSchemaError(error)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }
  res.status(201).json({ ok: true, pdc: data });
});

phase4Router.post('/pdc/:id/status', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const id = String(req.params.id);
  const nextStatus = String(req.body?.status || '');
  if (!['deposited', 'cleared', 'bounced'].includes(nextStatus)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }

  if (nextStatus === 'bounced') {
    const { data, error } = await supabase.rpc('bounce_pdc_atomic', {
      p_client_id: clientId,
      p_pdc_id: id,
      p_bounce_charges: Number(req.body?.bounce_charges || 0),
      p_staff_id: staffUserId,
    });
    if (error) {
      res.status(409).json({ error: error.message });
      return;
    }
    res.json({ ok: true, result: data });
    return;
  }

  if (nextStatus === 'cleared') {
    const { data: pdc, error: pdcErr } = await supabase
      .from('pdc_cheques')
      .select('id, party_id, bank_account_id, cheque_number, drawer_bank, cheque_date, amount, book_type, status, linked_voucher_id')
      .eq('id', id)
      .eq('client_id', clientId)
      .maybeSingle();

    if (pdcErr || !pdc) {
      res.status(404).json({ error: 'PDC cheque not found' });
      return;
    }
    if (pdc.status === 'cleared') {
      res.json({ ok: true, status: 'cleared', voucher_id: pdc.linked_voucher_id || null, alreadyCleared: true });
      return;
    }
    if (pdc.status === 'bounced') {
      res.status(409).json({ error: 'Cannot clear a bounced cheque' });
      return;
    }

    // Resolve target bank account (prefer bank/upi over cash)
    let bankAccountId: string | null = (req.body?.bank_account_id as string | null) || (pdc.bank_account_id as string | null) || null;
    if (!bankAccountId) {
      const { data: accts } = await supabase
        .from('bank_accounts')
        .select('id, account_type')
        .eq('client_id', clientId)
        .eq('is_active', true)
        .order('created_at', { ascending: true });
      const list = (accts || []) as Array<{ id: string; account_type: string }>;
      const preferred = list.find((a) => a.account_type === 'bank') || list.find((a) => a.account_type === 'upi') || list[0];
      bankAccountId = preferred?.id || null;
    }
    if (!bankAccountId) {
      res.status(400).json({ error: 'Add a Bank Account in Money tab before clearing this cheque' });
      return;
    }

    const bookType = pdc.book_type === 'memo' ? 'memo' : 'gst';
    const clearedDate = req.body?.cleared_date ? String(req.body.cleared_date).slice(0, 10) : istToday();
    const amount = Number(pdc.amount || 0);

    // Auto-FIFO allocate receipt against unpaid approved bills in the same book
    const allocations: Array<{ document_id: string; amount: number }> = [];
    const { data: unpaid } = await supabase
      .from('documents')
      .select('id, total_amount, paid_amount')
      .eq('client_id', clientId)
      .eq('party_id', pdc.party_id)
      .eq('book_type', bookType)
      .eq('status', 'approved')
      .in('doc_type', ['invoice', 'challan'])
      .order('created_at', { ascending: true });

    let remaining = amount;
    for (const d of unpaid || []) {
      if (remaining <= 0.01) break;
      const due = Math.max(0, Number(d.total_amount || 0) - Number(d.paid_amount || 0));
      if (due <= 0.01) continue;
      const take = Math.min(remaining, due);
      allocations.push({ document_id: d.id, amount: Number(take.toFixed(2)) });
      remaining -= take;
    }

    const { data: vchRes, error: vchErr } = await supabase.rpc('record_voucher_atomic', {
      p_client_id: clientId,
      p_voucher_type: 'receipt',
      p_book_type: bookType,
      p_voucher_date: clearedDate,
      p_party_id: pdc.party_id,
      p_bank_account_id: bankAccountId,
      p_contra_to_account_id: null,
      p_payment_mode: 'cheque',
      p_reference_no: pdc.cheque_number || null,
      p_expense_category: null,
      p_amount: amount,
      p_narration: `PDC Cleared — Chq #${pdc.cheque_number}${pdc.drawer_bank ? ` (${pdc.drawer_bank})` : ''}`,
      p_idempotency_key: crypto.randomUUID(),
      p_created_by: staffUserId,
      p_pending_handover: false,
      p_allocations: allocations,
    });

    if (vchErr) {
      res.status(409).json({ error: `Could not post cheque receipt voucher: ${vchErr.message}` });
      return;
    }

    const rpcObj = (vchRes && typeof vchRes === 'object' ? vchRes : null) as Record<string, unknown> | null;
    const voucherId = typeof rpcObj?.voucher_id === 'string' ? rpcObj.voucher_id : null;
    const voucherNumber = typeof rpcObj?.voucher_number === 'string' ? rpcObj.voucher_number : null;

    await supabase
      .from('pdc_cheques')
      .update({
        status: 'cleared',
        bank_account_id: bankAccountId,
        ...(voucherId ? { linked_voucher_id: voucherId } : {}),
      })
      .eq('id', id)
      .eq('client_id', clientId);

    res.json({ ok: true, status: 'cleared', voucher_id: voucherId, voucher_number: voucherNumber });
    return;
  }

  await supabase.from('pdc_cheques').update({ status: nextStatus }).eq('id', id).eq('client_id', clientId);
  res.json({ ok: true, status: nextStatus });
});

// ── SUPPLIER PURCHASE BILLS (UNIFIED STOCK + PAYABLES + GSTR-2B) ───────────────
async function readTplSettings(supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>, clientId: string) {
  const { data } = await supabase
    .from('clients')
    .select('gstin, state, template_settings')
    .eq('id', clientId)
    .single();
  return {
    gstin: (data?.gstin as string | null) || null,
    state: (data?.state as string | null) || null,
    tpl: ((data?.template_settings as Record<string, unknown> | null) || {}),
  };
}

async function saveTplKey(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  clientId: string,
  tpl: Record<string, unknown>,
  key: string,
  value: unknown
) {
  const next = { ...tpl, [key]: value };
  const { error } = await supabase.from('clients').update({ template_settings: next }).eq('id', clientId);
  if (error) throw new Error(error.message);
}

phase4Router.get('/purchases', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('purchase_bills')
    .select('*, purchase_bill_items(*)')
    .eq('client_id', req.staff!.clientId)
    .order('bill_date', { ascending: false })
    .limit(100);
  if (isMissingSchemaError(error)) {
    res.json({ ok: true, migrationPending: true, purchases: [] });
    return;
  }
  res.json({ ok: true, purchases: data || [] });
});

phase4Router.post('/purchases', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const supplierName = String(req.body?.supplier_name || '').trim();
  const invNo = String(req.body?.supplier_inv_no || '').trim();
  if (!supplierName || !invNo) {
    res.status(400).json({ error: 'Supplier name and bill/invoice number are required' });
    return;
  }

  const rawItems = Array.isArray(req.body?.items)
    ? (req.body.items as Array<{
        client_item_id?: string;
        item_name?: string;
        qty?: number;
        uom?: string;
        unit_rate?: number;
        unit_cost?: number;
        gst_rate?: number;
        batch_shade_code?: string;
        godown_id?: string | null;
      }>)
    : [];

  const targetGodownId = (req.body?.godown_id ? String(req.body.godown_id) : null) || (await getDefaultGodownId(supabase, clientId));

  const supplierGstin = req.body?.supplier_gstin ? String(req.body.supplier_gstin).trim().toUpperCase() : null;
  const { gstin: clientGstin, state: clientState, tpl } = await readTplSettings(supabase, clientId);
  const sellerCode = resolveGstStateCode(clientGstin, clientState, '');
  const supCode = resolveGstStateCode(supplierGstin, null, '');
  const isInterstate = Boolean(sellerCode && supCode && sellerCode !== supCode);

  let taxable = Number(req.body?.taxable_amount || 0);
  let cgst = Number(req.body?.cgst_amount || 0);
  let sgst = Number(req.body?.sgst_amount || 0);
  let igst = Number(req.body?.igst_amount || 0);

  if (rawItems.length > 0 && taxable <= 0) {
    taxable = 0;
    cgst = 0;
    sgst = 0;
    igst = 0;
    for (const ln of rawItems) {
      const q = Math.max(0, Number(ln.qty || 0));
      const r = Math.max(0, Number(ln.unit_rate ?? ln.unit_cost ?? 0));
      const g = Math.max(0, Number(ln.gst_rate ?? 18));
      const lineTaxable = q * r;
      const lineTax = (lineTaxable * g) / 100;
      taxable += lineTaxable;
      if (isInterstate) igst += lineTax;
      else {
        cgst += lineTax / 2;
        sgst += lineTax / 2;
      }
    }
  }

  const total = Number(req.body?.total_amount || taxable + cgst + sgst + igst);

  const insertBillPayload: Record<string, unknown> = {
    client_id: clientId,
    supplier_party_id: req.body?.supplier_party_id || null,
    supplier_name: supplierName,
    supplier_gstin: supplierGstin,
    supplier_inv_no: invNo,
    bill_date: req.body?.bill_date || istToday(),
    taxable_amount: Math.round(taxable * 100) / 100,
    cgst_amount: Math.round(cgst * 100) / 100,
    sgst_amount: Math.round(sgst * 100) / 100,
    igst_amount: Math.round(igst * 100) / 100,
    total_amount: Math.round(total * 100) / 100,
    created_by: staffUserId,
  };
  if (targetGodownId) insertBillPayload.godown_id = targetGodownId;

  let insBill = await supabase.from('purchase_bills').insert(insertBillPayload).select('*').single();
  if (insBill.error && isMissingSchemaError(insBill.error) && 'godown_id' in insertBillPayload) {
    // Graceful pre-migration-010 fallback
    const msg = String(insBill.error.message || '');
    if (msg.includes('godown_id')) {
      delete insertBillPayload.godown_id;
      insBill = await supabase.from('purchase_bills').insert(insertBillPayload).select('*').single();
    }
  }

  const { data, error } = insBill;
  if (isMissingSchemaError(error)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  if (error || !data) {
    res.status(500).json({ error: error?.message || 'Failed to save purchase bill' });
    return;
  }

  // Unified Purchase: Insert line items, add stock to chosen godown, and update weighted avg cost
  const validLines = rawItems.filter((l) => Number(l.qty || 0) > 0 && (l.client_item_id || l.item_name));
  if (validLines.length > 0) {
    await supabase.from('purchase_bill_items').insert(
      validLines.map((l) => {
        const qty = Number(l.qty || 0);
        const unitCost = Number(l.unit_rate ?? l.unit_cost ?? 0);
        const gstRate = Number(l.gst_rate ?? 18);
        return {
          client_id: clientId,
          purchase_bill_id: data.id,
          client_item_id: l.client_item_id || null,
          item_name: String(l.item_name || 'Item'),
          qty,
          unit_cost: unitCost,
          gst_rate: gstRate,
          line_total: Math.round(qty * unitCost * (1 + gstRate / 100) * 100) / 100,
        };
      })
    );

    for (const l of validLines) {
      if (!l.client_item_id) continue;
      const qtyIn = Number(l.qty || 0);
      const unitCostIn = Number(l.unit_rate ?? l.unit_cost ?? 0);
      const shade = String(l.batch_shade_code || 'STD').trim() || 'STD';
      const lineGodownId = l.godown_id || targetGodownId;

      // Capture total existing qty across all batches BEFORE adding for weighted avg cost calculation
      const { data: allBatches } = await supabase
        .from('item_batches')
        .select('id, qty_available')
        .eq('client_id', clientId)
        .eq('item_id', l.client_item_id);
      const totalExistingQty = (allBatches || []).reduce((sum, b) => sum + Number(b.qty_available || 0), 0);

      let existingBatch: { id: string; qty_available: number } | null = null;
      let godownSupported = true;
      if (lineGodownId) {
        const bq = await supabase
          .from('item_batches')
          .select('id, qty_available')
          .eq('client_id', clientId)
          .eq('item_id', l.client_item_id)
          .eq('batch_shade_code', shade)
          .eq('godown_id', lineGodownId)
          .maybeSingle();
        if (isMissingSchemaError(bq.error)) {
          godownSupported = false;
        } else {
          existingBatch = (bq.data as { id: string; qty_available: number } | null) || null;
        }
      }
      if (!existingBatch && (!lineGodownId || !godownSupported)) {
        const bq = await supabase
          .from('item_batches')
          .select('id, qty_available')
          .eq('client_id', clientId)
          .eq('item_id', l.client_item_id)
          .eq('batch_shade_code', shade)
          .maybeSingle();
        existingBatch = (bq.data as { id: string; qty_available: number } | null) || null;
      }

      let batchId: string | null = null;
      let nextBal = qtyIn;
      if (existingBatch) {
        nextBal = Number(existingBatch.qty_available || 0) + qtyIn;
        await supabase
          .from('item_batches')
          .update({ qty_available: nextBal, updated_at: new Date().toISOString() })
          .eq('id', existingBatch.id);
        batchId = existingBatch.id;
      } else {
        const batchInsPayload: Record<string, unknown> = {
          client_id: clientId,
          item_id: l.client_item_id,
          batch_shade_code: shade,
          qty_available: qtyIn,
        };
        if (godownSupported && lineGodownId) batchInsPayload.godown_id = lineGodownId;
        let insB = await supabase.from('item_batches').insert(batchInsPayload).select('id').single();
        if (insB.error && isMissingSchemaError(insB.error) && 'godown_id' in batchInsPayload) {
          delete batchInsPayload.godown_id;
          insB = await supabase.from('item_batches').insert(batchInsPayload).select('id').single();
        }
        batchId = insB.data?.id || null;
      }

      if (batchId) {
        await supabase.from('stock_ledger').insert({
          client_id: clientId,
          item_id: l.client_item_id,
          batch_id: batchId,
          movement_type: 'stock_in',
          qty_change: qtyIn,
          balance_after: nextBal,
          reference_type: 'purchase',
          note: `Purchase ${invNo} (${supplierName})`,
          created_by: staffUserId,
        });
      }

      // Update weighted average purchase cost & last purchase rate (gracefully skip if migration 010 pending)
      if (unitCostIn > 0) {
        const { data: skuRow, error: skuErr } = await supabase
          .from('client_items')
          .select('avg_cost_rate')
          .eq('id', l.client_item_id)
          .eq('client_id', clientId)
          .maybeSingle();
        if (!skuErr && !isMissingSchemaError(skuErr)) {
          const prevAvg = Number((skuRow as { avg_cost_rate?: number } | null)?.avg_cost_rate || 0);
          const nextAvg = computeWeightedAvgCost(totalExistingQty, prevAvg, qtyIn, unitCostIn);
          await supabase
            .from('client_items')
            .update({ avg_cost_rate: nextAvg, last_purchase_rate: Math.round(unitCostIn * 100) / 100 })
            .eq('id', l.client_item_id)
            .eq('client_id', clientId);
        }
      }
    }
  }

  // If converted from a PO, mark PO received
  if (req.body?.po_id) {
    const pos = Array.isArray(tpl.purchase_orders) ? (tpl.purchase_orders as Array<Record<string, unknown>>) : [];
    const nextPos = pos.map((po) => (po.id === req.body.po_id ? { ...po, status: 'received', bill_no: invNo } : po));
    await saveTplKey(supabase, clientId, tpl, 'purchase_orders', nextPos);
  }

  res.status(201).json({ ok: true, purchase: data, stockAddedCount: validLines.filter((l) => l.client_item_id).length });
});

// ── PURCHASE ORDERS (PO → CONVERT TO PURCHASE BILL) ────────────────────────────
phase4Router.get('/purchase-orders', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { tpl } = await readTplSettings(supabase, req.staff!.clientId);
  const pos = Array.isArray(tpl.purchase_orders) ? tpl.purchase_orders : [];
  res.json({ ok: true, purchaseOrders: pos });
});

phase4Router.post('/purchase-orders', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const supplierName = String(req.body?.supplier_name || '').trim();
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!supplierName || items.length === 0) {
    res.status(400).json({ error: 'Supplier name and at least 1 item are required' });
    return;
  }
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.purchase_orders) ? (tpl.purchase_orders as Array<Record<string, unknown>>) : [];
  const poNumber = `PO/${String(existing.length + 1).padStart(4, '0')}`;
  const totalEst = items.reduce(
    (s: number, i: { qty?: number; unit_rate?: number; gst_rate?: number }) =>
      s + Number(i.qty || 0) * Number(i.unit_rate || 0) * (1 + Number(i.gst_rate ?? 18) / 100),
    0
  );
  const newPo = {
    id: crypto.randomUUID(),
    po_number: poNumber,
    supplier_party_id: req.body?.supplier_party_id || null,
    supplier_name: supplierName,
    supplier_gstin: req.body?.supplier_gstin ? String(req.body.supplier_gstin).trim().toUpperCase() : null,
    expected_date: req.body?.expected_date || null,
    notes: req.body?.notes ? String(req.body.notes).trim() : null,
    status: 'pending',
    total_estimated: Math.round(totalEst * 100) / 100,
    items,
    created_at: new Date().toISOString(),
  };
  await saveTplKey(supabase, clientId, tpl, 'purchase_orders', [newPo, ...existing].slice(0, 200));
  res.status(201).json({ ok: true, purchaseOrder: newPo });
});

phase4Router.patch('/purchase-orders/:id/status', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const nextStatus = String(req.body?.status || 'cancelled');
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.purchase_orders) ? (tpl.purchase_orders as Array<Record<string, unknown>>) : [];
  const updated = existing.map((po) => (po.id === String(req.params.id) ? { ...po, status: nextStatus } : po));
  await saveTplKey(supabase, clientId, tpl, 'purchase_orders', updated);
  res.json({ ok: true });
});

// ── DEBIT NOTES (PURCHASE RETURN TO SUPPLIER) ──────────────────────────────────
phase4Router.get('/debit-notes', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { tpl } = await readTplSettings(supabase, req.staff!.clientId);
  const notes = Array.isArray(tpl.debit_notes) ? tpl.debit_notes : [];
  res.json({ ok: true, debitNotes: notes });
});

phase4Router.post('/debit-notes', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const supplierName = String(req.body?.supplier_name || '').trim();
  const amount = Number(req.body?.amount || 0);
  if (!supplierName || amount <= 0) {
    res.status(400).json({ error: 'Supplier name and positive amount are required' });
    return;
  }

  const itemId = req.body?.client_item_id ? String(req.body.client_item_id) : null;
  const qtyOut = Number(req.body?.qty || 0);
  if (itemId && qtyOut > 0) {
    const { data: batches } = await supabase
      .from('item_batches')
      .select('id, qty_available')
      .eq('client_id', clientId)
      .eq('item_id', itemId)
      .order('qty_available', { ascending: false })
      .limit(1);
    const b = batches?.[0];
    if (b) {
      const nextBal = Math.max(0, Number(b.qty_available || 0) - qtyOut);
      await supabase
        .from('item_batches')
        .update({ qty_available: nextBal, updated_at: new Date().toISOString() })
        .eq('id', b.id);
      await supabase.from('stock_ledger').insert({
        client_id: clientId,
        item_id: itemId,
        batch_id: b.id,
        movement_type: 'stock_out',
        qty_change: -qtyOut,
        balance_after: nextBal,
        reference_type: 'debit_note',
        note: `Debit Note to ${supplierName}: ${String(req.body?.reason || 'Purchase Return')}`,
        created_by: staffUserId,
      });
    }
  }

  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.debit_notes) ? (tpl.debit_notes as Array<Record<string, unknown>>) : [];
  const dnNumber = `DN/${String(existing.length + 1).padStart(4, '0')}`;
  const note = {
    id: crypto.randomUUID(),
    dn_number: dnNumber,
    supplier_party_id: req.body?.supplier_party_id || null,
    supplier_name: supplierName,
    original_bill_no: req.body?.original_bill_no ? String(req.body.original_bill_no).trim() : null,
    reason: String(req.body?.reason || 'Purchase Return / Rate Difference').trim(),
    item_name: req.body?.item_name ? String(req.body.item_name) : null,
    qty: qtyOut > 0 ? qtyOut : null,
    taxable_amount: Number(req.body?.taxable_amount || amount),
    gst_amount: Number(req.body?.gst_amount || 0),
    amount: Math.round(amount * 100) / 100,
    date: req.body?.date || istToday(),
    created_at: new Date().toISOString(),
  };
  await saveTplKey(supabase, clientId, tpl, 'debit_notes', [note, ...existing].slice(0, 300));
  res.status(201).json({ ok: true, debitNote: note });
});

// ── STOCK AUDIT / PHYSICAL SHORTAGE-EXCESS JOURNAL ─────────────────────────────
phase4Router.post('/stock-adjust', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const itemId = String(req.body?.item_id || '');
  const batchId = req.body?.batch_id ? String(req.body.batch_id) : null;
  const delta = Number(req.body?.qty_delta || 0);
  const reason = String(req.body?.reason || 'Physical Stock Audit').trim();
  if (!itemId || !delta) {
    res.status(400).json({ error: 'Item and non-zero quantity adjustment required' });
    return;
  }

  let targetBatchId = batchId;
  let currentQty = 0;
  if (targetBatchId) {
    const { data: b } = await supabase
      .from('item_batches')
      .select('id, qty_available')
      .eq('id', targetBatchId)
      .eq('client_id', clientId)
      .single();
    if (!b) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    currentQty = Number(b.qty_available || 0);
  } else {
    const { data: batches } = await supabase
      .from('item_batches')
      .select('id, qty_available')
      .eq('client_id', clientId)
      .eq('item_id', itemId)
      .limit(1);
    if (batches?.[0]) {
      targetBatchId = batches[0].id;
      currentQty = Number(batches[0].qty_available || 0);
    } else {
      const { data: ins } = await supabase
        .from('item_batches')
        .insert({ client_id: clientId, item_id: itemId, batch_shade_code: 'STD', qty_available: 0 })
        .select('id')
        .single();
      targetBatchId = ins?.id || null;
      currentQty = 0;
    }
  }

  if (!targetBatchId) {
    res.status(500).json({ error: 'Could not resolve batch' });
    return;
  }

  const nextBal = Math.max(0, currentQty + delta);
  await supabase
    .from('item_batches')
    .update({ qty_available: nextBal, updated_at: new Date().toISOString() })
    .eq('id', targetBatchId);

  await supabase.from('stock_ledger').insert({
    client_id: clientId,
    item_id: itemId,
    batch_id: targetBatchId,
    movement_type: delta > 0 ? 'audit_excess' : 'audit_shortage',
    qty_change: delta,
    balance_after: nextBal,
    reference_type: 'stock_journal',
    note: reason,
    created_by: staffUserId,
  });

  res.json({ ok: true, balance_after: nextBal });
});

// ── SUPPLIER PAYABLES ("TO PAY SUPPLIERS") ─────────────────────────────────────
interface SupplierPayableAcc {
  supplier_key: string;
  supplier_name: string;
  supplier_party_id: string | null;
  opening_balance: number;
  billed: number;
  debit_notes: number;
  paid: number;
  jv_adjustment: number;
  balance_payable: number;
  bill_count: number;
}

phase4Router.get('/payables', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const [{ data: bills }, { data: payouts }, { data: supplierParties }, { tpl }] = await Promise.all([
    supabase.from('purchase_bills').select('*').eq('client_id', clientId),
    supabase
      .from('vouchers')
      .select('party_id, amount, parties(name)')
      .eq('client_id', clientId)
      .eq('voucher_type', 'payment')
      .eq('approval_status', 'approved'),
    supabase
      .from('parties')
      .select('id, name, party_type, opening_balance')
      .eq('client_id', clientId)
      .eq('is_active', true)
      .in('party_type', ['supplier', 'both']),
    readTplSettings(supabase, clientId),
  ]);

  const debitNotes = Array.isArray(tpl.debit_notes)
    ? (tpl.debit_notes as Array<{ supplier_name?: string; supplier_party_id?: string | null; amount?: number }>)
    : [];
  const jvs = Array.isArray(tpl.journal_vouchers)
    ? (tpl.journal_vouchers as Array<{
        debit_account?: string;
        debit_party_id?: string | null;
        credit_account?: string;
        credit_party_id?: string | null;
        amount?: number;
      }>)
    : [];

  const map = new Map<string, SupplierPayableAcc>();
  const normKey = (name?: string | null, pid?: string | null) =>
    pid ? `id:${pid}` : `name:${String(name || 'Supplier').trim().toLowerCase()}`;

  // Seed with supplier parties (so imported supplier opening_balance shows up even with 0 purchase bills)
  const partyIdByName = new Map<string, string>();
  for (const sp of supplierParties || []) {
    partyIdByName.set(sp.name.trim().toLowerCase(), sp.id);
    const ob = Number(sp.opening_balance || 0);
    if (Math.abs(ob) > 0.01) {
      const k = normKey(sp.name, sp.id);
      map.set(k, {
        supplier_key: k,
        supplier_name: sp.name,
        supplier_party_id: sp.id,
        opening_balance: ob,
        billed: 0,
        debit_notes: 0,
        paid: 0,
        jv_adjustment: 0,
        balance_payable: 0,
        bill_count: 0,
      });
    }
  }

  for (const b of bills || []) {
    const pid = b.supplier_party_id || partyIdByName.get(String(b.supplier_name || '').trim().toLowerCase()) || null;
    const k = normKey(b.supplier_name, pid);
    const cur = map.get(k) || {
      supplier_key: k,
      supplier_name: b.supplier_name,
      supplier_party_id: pid,
      opening_balance: 0,
      billed: 0,
      debit_notes: 0,
      paid: 0,
      jv_adjustment: 0,
      balance_payable: 0,
      bill_count: 0,
    };
    cur.billed += Number(b.total_amount || 0);
    cur.bill_count += 1;
    map.set(k, cur);
  }

  for (const dn of debitNotes) {
    const pid = dn.supplier_party_id || partyIdByName.get(String(dn.supplier_name || '').trim().toLowerCase()) || null;
    const k = normKey(dn.supplier_name, pid);
    const cur = map.get(k);
    if (cur) cur.debit_notes += Number(dn.amount || 0);
  }

  for (const p of payouts || []) {
    const partyObj = Array.isArray(p.parties) ? p.parties[0] : p.parties;
    const pname = (partyObj as { name?: string } | null)?.name || '';
    for (const [k, cur] of map.entries()) {
      if ((p.party_id && cur.supplier_party_id === p.party_id) || (pname && cur.supplier_name.toLowerCase() === pname.toLowerCase())) {
        cur.paid += Number(p.amount || 0);
        map.set(k, cur);
        break;
      }
    }
  }

  // Apply JVs to suppliers: Crediting a supplier increases payable (+), Debiting a supplier reduces payable (-)
  for (const jv of jvs) {
    const amt = Number(jv.amount || 0);
    if (amt <= 0) continue;
    const dName = String(jv.debit_account || '').trim().toLowerCase();
    const cName = String(jv.credit_account || '').trim().toLowerCase();
    for (const [k, cur] of map.entries()) {
      const sName = cur.supplier_name.trim().toLowerCase();
      if (
        (jv.credit_party_id && cur.supplier_party_id === jv.credit_party_id) ||
        (!jv.credit_party_id && cName === sName)
      ) {
        cur.jv_adjustment += amt;
        map.set(k, cur);
      }
      if (
        (jv.debit_party_id && cur.supplier_party_id === jv.debit_party_id) ||
        (!jv.debit_party_id && dName === sName)
      ) {
        cur.jv_adjustment -= amt;
        map.set(k, cur);
      }
    }
  }

  const suppliers = Array.from(map.values())
    .map((s) => ({
      ...s,
      opening_balance: Math.round(s.opening_balance * 100) / 100,
      billed: Math.round(s.billed * 100) / 100,
      debit_notes: Math.round(s.debit_notes * 100) / 100,
      paid: Math.round(s.paid * 100) / 100,
      jv_adjustment: Math.round(s.jv_adjustment * 100) / 100,
      balance_payable: Math.max(
        0,
        Math.round((s.opening_balance + s.billed - s.debit_notes - s.paid + s.jv_adjustment) * 100) / 100
      ),
    }))
    .sort((a, b) => b.balance_payable - a.balance_payable);

  const totalPayable = Math.round(suppliers.reduce((s, r) => s + r.balance_payable, 0) * 100) / 100;
  res.json({ ok: true, totalPayable, suppliers });
});

async function buildSupplierStatement(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  clientId: string,
  supplierNameParam: string,
  supplierPartyIdParam?: string | null
) {
  const targetName = supplierNameParam.trim();
  const targetLower = targetName.toLowerCase();

  const [{ data: party }, { data: bills }, { data: payouts }, { tpl }] = await Promise.all([
    supplierPartyIdParam
      ? supabase.from('parties').select('*').eq('client_id', clientId).eq('id', supplierPartyIdParam).maybeSingle()
      : supabase.from('parties').select('*').eq('client_id', clientId).ilike('name', targetName).maybeSingle(),
    supabase.from('purchase_bills').select('*').eq('client_id', clientId).order('bill_date', { ascending: true }),
    supabase
      .from('vouchers')
      .select('voucher_number, voucher_date, payment_mode, amount, narration, party_id, created_at, parties(name)')
      .eq('client_id', clientId)
      .eq('voucher_type', 'payment')
      .eq('approval_status', 'approved')
      .order('voucher_date', { ascending: true }),
    readTplSettings(supabase, clientId),
  ]);

  const pid = supplierPartyIdParam || party?.id || null;
  const displayName = party?.name || targetName || 'Supplier';
  const openingBalance = Number(party?.opening_balance || 0);

  const entries: Array<{
    date: string;
    ref_number: string;
    narration: string;
    debit: number;
    credit: number;
    running_balance: number;
    ts: string;
  }> = [];

  for (const b of bills || []) {
    const match =
      (pid && b.supplier_party_id === pid) ||
      String(b.supplier_name || '').trim().toLowerCase() === displayName.trim().toLowerCase();
    if (!match) continue;
    const bDate = String(b.bill_date || b.created_at || istToday()).slice(0, 10);
    entries.push({
      date: bDate,
      ref_number: b.supplier_inv_no || 'PUR',
      narration: `Purchase Bill (${b.supplier_inv_no || 'Bill'})`,
      debit: 0,
      credit: Number(b.total_amount || 0),
      running_balance: 0,
      ts: String(b.created_at || `${bDate}T10:00:00Z`),
    });
  }

  const debitNotes = Array.isArray(tpl.debit_notes)
    ? (tpl.debit_notes as Array<{ dn_number?: string; supplier_name?: string; supplier_party_id?: string | null; amount?: number; reason?: string; date?: string; created_at?: string }>)
    : [];
  for (const dn of debitNotes) {
    const match =
      (pid && dn.supplier_party_id === pid) ||
      String(dn.supplier_name || '').trim().toLowerCase() === displayName.trim().toLowerCase();
    if (!match) continue;
    const dDate = String(dn.date || dn.created_at || istToday()).slice(0, 10);
    entries.push({
      date: dDate,
      ref_number: dn.dn_number || 'DN',
      narration: dn.reason || 'Purchase Return / Debit Note',
      debit: Number(dn.amount || 0),
      credit: 0,
      running_balance: 0,
      ts: String(dn.created_at || `${dDate}T11:00:00Z`),
    });
  }

  for (const p of payouts || []) {
    const partyObj = Array.isArray(p.parties) ? p.parties[0] : p.parties;
    const pname = String((partyObj as { name?: string } | null)?.name || '').trim().toLowerCase();
    const match = (pid && p.party_id === pid) || pname === displayName.trim().toLowerCase() || pname === targetLower;
    if (!match) continue;
    const pDate = String(p.voucher_date || p.created_at || istToday()).slice(0, 10);
    entries.push({
      date: pDate,
      ref_number: p.voucher_number || 'PAY',
      narration: p.narration || `Payment (${String(p.payment_mode || '').toUpperCase()})`,
      debit: Number(p.amount || 0),
      credit: 0,
      running_balance: 0,
      ts: `${pDate}T12:00:00Z`,
    });
  }

  const jvs = Array.isArray(tpl.journal_vouchers)
    ? (tpl.journal_vouchers as Array<{
        jv_number?: string;
        date?: string;
        debit_account?: string;
        debit_party_id?: string | null;
        credit_account?: string;
        credit_party_id?: string | null;
        amount?: number;
        narration?: string;
        created_at?: string;
      }>)
    : [];
  for (const jv of jvs) {
    const amt = Number(jv.amount || 0);
    if (amt <= 0) continue;
    const isDr = (pid && jv.debit_party_id === pid) || (!jv.debit_party_id && String(jv.debit_account || '').trim().toLowerCase() === displayName.trim().toLowerCase());
    const isCr = (pid && jv.credit_party_id === pid) || (!jv.credit_party_id && String(jv.credit_account || '').trim().toLowerCase() === displayName.trim().toLowerCase());
    if (!isDr && !isCr) continue;
    const jDate = String(jv.date || jv.created_at || istToday()).slice(0, 10);
    entries.push({
      date: jDate,
      ref_number: jv.jv_number || 'JV',
      narration: jv.narration || `JV (${jv.debit_account} -> ${jv.credit_account})`,
      debit: isDr ? amt : 0,
      credit: isCr ? amt : 0,
      running_balance: 0,
      ts: String(jv.created_at || `${jDate}T13:00:00Z`),
    });
  }

  entries.sort((a, b) => a.ts.localeCompare(b.ts));
  // For Supplier Payable: Credit (+) increases payable, Debit (-) reduces payable
  let running = openingBalance;
  for (const e of entries) {
    running = Math.round((running + e.credit - e.debit) * 100) / 100;
    e.running_balance = running;
  }

  return { party, displayName, openingBalance, closingBalance: running, entries };
}

phase4Router.get('/payables/statement', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const supplierName = String(req.query.supplier_name || '').trim();
  const supplierPartyId = req.query.supplier_party_id ? String(req.query.supplier_party_id) : null;
  if (!supplierName && !supplierPartyId) {
    res.status(400).json({ error: 'supplier_name or supplier_party_id is required' });
    return;
  }
  const stmt = await buildSupplierStatement(supabase, req.staff!.clientId, supplierName, supplierPartyId);
  res.json({ ok: true, ...stmt });
});

phase4Router.get('/payables/statement/pdf', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const { generateKhataPdfBuffer } = await import('../services/khataPdf');
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const supplierName = String(req.query.supplier_name || '').trim();
  const supplierPartyId = req.query.supplier_party_id ? String(req.query.supplier_party_id) : null;
  if (!supplierName && !supplierPartyId) {
    res.status(400).json({ error: 'supplier_name or supplier_party_id is required' });
    return;
  }
  const [{ data: clientRow }, stmt] = await Promise.all([
    supabase.from('clients').select('business_name, city, gstin').eq('id', clientId).maybeSingle(),
    buildSupplierStatement(supabase, clientId, supplierName, supplierPartyId),
  ]);
  const pdfBuffer = await generateKhataPdfBuffer({
    businessName: clientRow?.business_name || 'CounterSlate Business',
    businessCity: clientRow?.city,
    businessGstin: clientRow?.gstin,
    partyName: `${stmt.displayName} (Supplier / Creditor)`,
    partyAddress: stmt.party?.address,
    partyGstin: stmt.party?.gstin,
    bookLabel: 'Supplier Payable Ledger',
    openingBalance: stmt.openingBalance,
    closingBalance: stmt.closingBalance,
    entries: stmt.entries,
  });
  const safeName = stmt.displayName.replace(/[^a-zA-Z0-9_-]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Supplier-Ledger-${safeName}.pdf"`);
  res.send(pdfBuffer);
});

// ── JOURNAL VOUCHERS (JV — LEDGER ADJUSTMENTS / ROUND-OFF / TDS) ───────────────
phase4Router.get('/journal-vouchers', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { tpl } = await readTplSettings(supabase, req.staff!.clientId);
  const jvs = Array.isArray(tpl.journal_vouchers) ? tpl.journal_vouchers : [];
  res.json({ ok: true, journalVouchers: jvs });
});

phase4Router.post('/journal-vouchers', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const debitAccount = String(req.body?.debit_account || '').trim();
  const creditAccount = String(req.body?.credit_account || '').trim();
  const debitPartyId = req.body?.debit_party_id ? String(req.body.debit_party_id) : null;
  const creditPartyId = req.body?.credit_party_id ? String(req.body.credit_party_id) : null;
  const amount = Number(req.body?.amount || 0);
  if (!debitAccount || !creditAccount || amount <= 0) {
    res.status(400).json({ error: 'Debit account, Credit account, and positive amount required' });
    return;
  }
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.journal_vouchers) ? (tpl.journal_vouchers as Array<Record<string, unknown>>) : [];
  const jvNumber = `JV/${String(existing.length + 1).padStart(4, '0')}`;
  const jv = {
    id: crypto.randomUUID(),
    jv_number: jvNumber,
    date: req.body?.date || istToday(),
    debit_account: debitAccount,
    debit_party_id: debitPartyId,
    credit_account: creditAccount,
    credit_party_id: creditPartyId,
    amount: Math.round(amount * 100) / 100,
    narration: String(req.body?.narration || '').trim() || 'Adjustment Journal Entry',
    created_at: new Date().toISOString(),
  };
  await saveTplKey(supabase, clientId, tpl, 'journal_vouchers', [jv, ...existing].slice(0, 300));
  res.status(201).json({ ok: true, journalVoucher: jv });
});

// ── OWNER MONTHLY PULSE: GSTR-3B NET TAX + P&L SNAPSHOT ───────────────────────
phase4Router.get('/reports/monthly-pulse', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const monthParam = String(req.query.month || istToday().slice(0, 7)); // YYYY-MM
  const monthStart = `${monthParam}-01`;
  const [y, m] = monthParam.split('-').map(Number);
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

  const [{ data: docs }, dcLinksRes, { data: purchases }, { data: expenses }, { tpl }] = await Promise.all([
    supabase
      .from('documents')
      .select('id, doc_type, total_amount, subtotal_taxable, total_cgst, total_sgst, total_igst')
      .eq('client_id', clientId)
      .eq('status', 'approved')
      .gte('created_at', `${monthStart}T00:00:00+05:30`)
      .lt('created_at', `${nextMonth}T00:00:00+05:30`),
    supabase
      .from('dc_invoice_links')
      .select('dc_document_id, converted_amount')
      .eq('client_id', clientId),
    supabase
      .from('purchase_bills')
      .select('taxable_amount, cgst_amount, sgst_amount, igst_amount, total_amount')
      .eq('client_id', clientId)
      .gte('bill_date', monthStart)
      .lt('bill_date', nextMonth),
    supabase
      .from('vouchers')
      .select('amount')
      .eq('client_id', clientId)
      .eq('voucher_type', 'expense')
      .eq('approval_status', 'approved')
      .gte('voucher_date', monthStart)
      .lt('voucher_date', nextMonth),
    readTplSettings(supabase, clientId),
  ]);

  const pulseConvertedByDc = new Map<string, number>();
  if (!isMissingSchemaError(dcLinksRes.error)) {
    for (const l of dcLinksRes.data || []) {
      pulseConvertedByDc.set(l.dc_document_id, (pulseConvertedByDc.get(l.dc_document_id) || 0) + Number(l.converted_amount || 0));
    }
  }

  let gstSales = 0;
  let memoSales = 0;
  let returnsVal = 0;
  let outputGst = 0;

  for (const d of docs || []) {
    const amt = Number(d.total_amount || 0);
    if (d.doc_type === 'return') {
      returnsVal += amt;
    } else if (d.doc_type === 'invoice') {
      gstSales += amt;
      outputGst += Number(d.total_cgst || 0) + Number(d.total_sgst || 0) + Number(d.total_igst || 0);
    } else {
      const conv = d.doc_type === 'challan' ? (pulseConvertedByDc.get(d.id) || 0) : 0;
      memoSales += Math.max(0, amt - conv);
    }
  }

  let purchaseTotal = 0;
  let inputItc = 0;
  for (const p of purchases || []) {
    purchaseTotal += Number(p.total_amount || 0);
    inputItc += Number(p.cgst_amount || 0) + Number(p.sgst_amount || 0) + Number(p.igst_amount || 0);
  }

  const debitNotes = Array.isArray(tpl.debit_notes)
    ? (tpl.debit_notes as Array<{ date?: string; amount?: number; gst_amount?: number }>)
    : [];
  let dnTotal = 0;
  let dnGst = 0;
  for (const dn of debitNotes) {
    if (String(dn.date || '').slice(0, 7) === monthParam) {
      dnTotal += Number(dn.amount || 0);
      dnGst += Number(dn.gst_amount || 0);
    }
  }

  const expenseTotal = (expenses || []).reduce((s, e) => s + Number(e.amount || 0), 0);
  const netSales = Math.max(0, gstSales + memoSales - returnsVal);
  const netPurchases = Math.max(0, purchaseTotal - dnTotal);
  const netInputItc = Math.max(0, inputItc - dnGst);
  const netGstPayable = Math.round((outputGst - netInputItc) * 100) / 100;
  const estSurplus = Math.round((netSales - netPurchases - expenseTotal) * 100) / 100;

  res.json({
    ok: true,
    month: monthParam,
    gstr3b: {
      outputGst: Math.round(outputGst * 100) / 100,
      inputItc: Math.round(netInputItc * 100) / 100,
      netGstPayable,
    },
    pnl: {
      gstSales: Math.round(gstSales * 100) / 100,
      memoSales: Math.round(memoSales * 100) / 100,
      returnsVal: Math.round(returnsVal * 100) / 100,
      netSales: Math.round(netSales * 100) / 100,
      netPurchases: Math.round(netPurchases * 100) / 100,
      expenseTotal: Math.round(expenseTotal * 100) / 100,
      estSurplus,
    },
  });
});

// ── TRIAL BALANCE SNAPSHOT (ALL LEDGER GROUPS) ────────────────────────────────
phase4Router.get('/reports/trial-balance', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;

  const [
    { data: parties },
    { data: docs },
    { data: dcLinks },
    { data: vouchers },
    { data: purchases },
    { data: banks },
    { tpl },
  ] = await Promise.all([
    supabase.from('parties').select('id, name, party_type, opening_balance').eq('client_id', clientId).eq('is_active', true),
    supabase.from('documents').select('id, party_id, doc_type, book_type, subtotal_taxable, total_cgst, total_sgst, total_igst, total_amount').eq('client_id', clientId).eq('status', 'approved'),
    supabase.from('dc_invoice_links').select('dc_document_id, converted_amount').eq('client_id', clientId),
    supabase.from('vouchers').select('party_id, voucher_type, payment_mode, amount').eq('client_id', clientId).eq('approval_status', 'approved'),
    supabase.from('purchase_bills').select('supplier_party_id, supplier_name, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_amount').eq('client_id', clientId),
    supabase.from('bank_accounts').select('account_name, account_type, current_balance').eq('client_id', clientId).eq('is_active', true),
    readTplSettings(supabase, clientId),
  ]);

  const convertedByDc = new Map<string, number>();
  for (const l of dcLinks || []) {
    convertedByDc.set(l.dc_document_id, (convertedByDc.get(l.dc_document_id) || 0) + Number(l.converted_amount || 0));
  }

  let sundryDebtorsDr = 0;
  let customerAdvancesCr = 0;
  const debtorBal = new Map<string, number>();
  const supplierBal = new Map<string, number>();
  const partyById = new Map<string, { id: string; name: string; party_type: string }>();

  for (const p of parties || []) {
    partyById.set(p.id, p);
    const ob = Number(p.opening_balance || 0);
    if (p.party_type === 'supplier') {
      supplierBal.set(`id:${p.id}`, ob);
    } else {
      debtorBal.set(p.id, ob);
    }
  }

  let salesTaxableCr = 0;
  let outputGstCr = 0;
  for (const d of docs || []) {
    const conv = d.doc_type === 'challan' ? (convertedByDc.get(d.id) || 0) : 0;
    const netAmt = Math.max(0, Number(d.total_amount || 0) - conv);
    if (d.doc_type === 'return') {
      salesTaxableCr -= Number(d.subtotal_taxable || d.total_amount || 0);
      outputGstCr -= Number(d.total_cgst || 0) + Number(d.total_sgst || 0) + Number(d.total_igst || 0);
      if (d.party_id) debtorBal.set(d.party_id, (debtorBal.get(d.party_id) || 0) - Number(d.total_amount || 0));
    } else {
      if (d.doc_type === 'invoice') {
        salesTaxableCr += Number(d.subtotal_taxable || 0);
        outputGstCr += Number(d.total_cgst || 0) + Number(d.total_sgst || 0) + Number(d.total_igst || 0);
      } else {
        // Unconverted challan memo value
        salesTaxableCr += netAmt;
      }
      if (d.party_id) debtorBal.set(d.party_id, (debtorBal.get(d.party_id) || 0) + netAmt);
    }
  }

  let purchaseTaxableDr = 0;
  let inputItcDr = 0;
  for (const pb of purchases || []) {
    purchaseTaxableDr += Number(pb.taxable_amount || 0);
    inputItcDr += Number(pb.cgst_amount || 0) + Number(pb.sgst_amount || 0) + Number(pb.igst_amount || 0);
    const key = pb.supplier_party_id
      ? `id:${pb.supplier_party_id}`
      : `name:${String(pb.supplier_name || 'Supplier').trim().toLowerCase()}`;
    supplierBal.set(key, (supplierBal.get(key) || 0) + Number(pb.total_amount || 0));
  }

  const debitNotes = Array.isArray(tpl.debit_notes)
    ? (tpl.debit_notes as Array<{ supplier_name?: string; supplier_party_id?: string | null; amount?: number; gst_amount?: number }>)
    : [];
  for (const dn of debitNotes) {
    const amt = Number(dn.amount || 0);
    const gst = Number(dn.gst_amount || 0);
    purchaseTaxableDr -= Math.max(0, amt - gst);
    inputItcDr -= gst;
    const key = dn.supplier_party_id
      ? `id:${dn.supplier_party_id}`
      : `name:${String(dn.supplier_name || 'Supplier').trim().toLowerCase()}`;
    supplierBal.set(key, (supplierBal.get(key) || 0) - amt);
  }

  let expensesDr = 0;
  for (const v of vouchers || []) {
    const amt = Number(v.amount || 0);
    if (v.voucher_type === 'receipt') {
      if (v.party_id) debtorBal.set(v.party_id, (debtorBal.get(v.party_id) || 0) - amt);
    } else if (v.voucher_type === 'payment') {
      const p = v.party_id ? partyById.get(v.party_id) : null;
      if (p?.party_type === 'supplier') {
        supplierBal.set(`id:${p.id}`, (supplierBal.get(`id:${p.id}`) || 0) - amt);
      } else if (v.party_id) {
        debtorBal.set(v.party_id, (debtorBal.get(v.party_id) || 0) + amt);
      }
    } else if (v.voucher_type === 'expense') {
      expensesDr += amt;
    }
  }

  const jvs = Array.isArray(tpl.journal_vouchers) ? (tpl.journal_vouchers as JvBalanceEntry[]) : [];
  applyJvsToPartyMaps(jvs, (parties || []) as Array<{ id: string; name: string; party_type: string }>, debtorBal, supplierBal);

  for (const bal of debtorBal.values()) {
    if (bal > 0.01) sundryDebtorsDr += bal;
    else if (bal < -0.01) customerAdvancesCr += Math.abs(bal);
  }

  let sundryCreditorsCr = 0;
  for (const bal of supplierBal.values()) {
    if (bal > 0.01) sundryCreditorsCr += bal;
  }

  const cashTotal = (banks || [])
    .filter((b) => b.account_type === 'cash')
    .reduce((s, b) => s + Number(b.current_balance || 0), 0);
  const bankTotal = (banks || [])
    .filter((b) => b.account_type !== 'cash')
    .reduce((s, b) => s + Number(b.current_balance || 0), 0);

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rows = [
    { group: 'Sundry Debtors (Receivables)', debit: r2(sundryDebtorsDr), credit: r2(customerAdvancesCr) },
    { group: 'Sundry Creditors (Payables)', debit: 0, credit: r2(sundryCreditorsCr) },
    { group: 'Cash-in-Hand (Galla)', debit: cashTotal >= 0 ? r2(cashTotal) : 0, credit: cashTotal < 0 ? r2(Math.abs(cashTotal)) : 0 },
    { group: 'Bank Accounts', debit: bankTotal >= 0 ? r2(bankTotal) : 0, credit: bankTotal < 0 ? r2(Math.abs(bankTotal)) : 0 },
    { group: 'Sales Accounts (Net)', debit: 0, credit: r2(Math.max(0, salesTaxableCr)) },
    { group: 'Purchase Accounts (Net)', debit: r2(Math.max(0, purchaseTaxableDr)), credit: 0 },
    { group: 'Indirect Expenses', debit: r2(expensesDr), credit: 0 },
    { group: 'Output GST (Collected)', debit: 0, credit: r2(Math.max(0, outputGstCr)) },
    { group: 'Input GST (ITC)', debit: r2(Math.max(0, inputItcDr)), credit: 0 },
  ];

  const totalDebit = r2(rows.reduce((s, r) => s + r.debit, 0));
  const totalCredit = r2(rows.reduce((s, r) => s + r.credit, 0));

  res.json({ ok: true, rows, totalDebit, totalCredit });
});

// ── LR / TRANSPORTER / POD DISPATCH UPDATE ────────────────────────────────────
phase4Router.patch('/orders/:id/dispatch', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const docId = String(req.params.id);
  const update: Record<string, unknown> = {};
  if (req.body?.transporter_name !== undefined) update.transporter_name = String(req.body.transporter_name || '').trim() || null;
  if (req.body?.lr_number !== undefined) update.lr_number = String(req.body.lr_number || '').trim() || null;
  if (req.body?.vehicle_no !== undefined) update.return_note = `Vehicle: ${String(req.body.vehicle_no).trim()}`;
  const { data, error } = await supabase
    .from('documents')
    .update(update)
    .eq('id', docId)
    .eq('client_id', req.staff!.clientId)
    .select('id, lr_number, transporter_name')
    .single();
  if (isMissingSchemaError(error)) {
    res.status(409).json({ error: 'Run ALL_PHASE2A_TO_4_MASTER.sql in Supabase first.', migrationPending: true });
    return;
  }
  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }
  res.json({ ok: true, document: data });
});

// ── BULK IMPORT FROM TALLY XML / MIRACLE / BUSY / EXCEL / CSV (RAM-ONLY) ─────
phase4Router.post('/import', requireStaffAuth, ramUpload.single('file'), async (req: AuthedRequest, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'Upload a .csv, .xlsx, or Tally .xml file' });
    return;
  }
  const kind = String(req.body?.kind || 'items') === 'parties' ? 'parties' : 'items';
  const dryRun = String(req.body?.dry_run ?? 'true') !== 'false';
  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;

  try {
    if (kind === 'items') {
      const parsed = await parseBulkItemsFile(req.file.buffer, req.file.originalname || 'import.csv');
      if (parsed.length === 0) {
        res.status(400).json({ error: 'No items found in file. Check column headers (Item Name, MRP, Unit, Qty).' });
        return;
      }

      const { data: existing } = await supabase
        .from('client_items')
        .select('item_name')
        .eq('client_id', clientId)
        .eq('is_active', true);
      const existingSet = new Set((existing || []).map((e) => String(e.item_name || '').trim().toLowerCase()));

      const seenInFile = new Set<string>();
      const ready = [];
      let duplicateCount = 0;
      for (const row of parsed) {
        const key = row.item_name.trim().toLowerCase();
        if (existingSet.has(key) || seenInFile.has(key)) {
          duplicateCount += 1;
          continue;
        }
        seenInFile.add(key);
        ready.push(row);
      }

      if (dryRun) {
        res.json({
          ok: true,
          dryRun: true,
          kind,
          totalParsed: parsed.length,
          duplicateCount,
          readyCount: ready.length,
          sample: ready.slice(0, 25),
        });
        return;
      }

      let importedCount = 0;
      for (let i = 0; i < ready.length; i += 100) {
        const chunk = ready.slice(i, i + 100);
        const { data: inserted, error: insErr } = await supabase
          .from('client_items')
          .insert(
            chunk.map((r) => ({
              client_id: clientId,
              item_name: r.item_name,
              tally_item_name: r.tally_item_name,
              brand: r.brand,
              category: r.category,
              hsn_code: r.hsn_code,
              gst_rate: r.gst_rate,
              mrp: r.mrp,
              base_uom: r.base_uom,
              track_batch_shade: r.shade_code !== 'STD',
              is_active: true,
            }))
          )
          .select('id, item_name');

        if (insErr) {
          res.status(500).json({ error: insErr.message });
          return;
        }
        importedCount += (inserted || []).length;

        const idByName = new Map((inserted || []).map((x) => [String(x.item_name).toLowerCase(), x.id]));
        const withStock = chunk.filter((r) => r.opening_qty > 0 && idByName.has(r.item_name.toLowerCase()));
        if (withStock.length > 0) {
          const { data: batches } = await supabase
            .from('item_batches')
            .insert(
              withStock.map((r) => ({
                client_id: clientId,
                item_id: idByName.get(r.item_name.toLowerCase())!,
                batch_shade_code: r.shade_code || 'STD',
                qty_available: r.opening_qty,
              }))
            )
            .select('id, item_id, qty_available');

          if (batches && batches.length > 0) {
            await supabase.from('stock_ledger').insert(
              batches.map((b) => ({
                client_id: clientId,
                item_id: b.item_id,
                batch_id: b.id,
                movement_type: 'stock_in',
                qty_change: Number(b.qty_available),
                balance_after: Number(b.qty_available),
                reference_type: 'opening_import',
                note: 'Bulk Opening Stock Import',
                created_by: staffUserId,
              }))
            );
          }
        }
      }

      res.json({
        ok: true,
        dryRun: false,
        kind,
        totalParsed: parsed.length,
        duplicateCount,
        readyCount: ready.length,
        importedCount,
        sample: ready.slice(0, 10),
      });
      return;
    }

    // kind === 'parties'
    const parsed = await parseBulkPartiesFile(req.file.buffer, req.file.originalname || 'parties.csv');
    if (parsed.length === 0) {
      res.status(400).json({ error: 'No parties found in file. Check column headers (Party Name, GSTIN, Opening Balance).' });
      return;
    }

    const { data: existing } = await supabase
      .from('parties')
      .select('name')
      .eq('client_id', clientId)
      .eq('is_active', true);
    const existingSet = new Set((existing || []).map((e) => String(e.name || '').trim().toLowerCase()));

    const seenInFile = new Set<string>();
    const ready = [];
    let duplicateCount = 0;
    for (const row of parsed) {
      const key = row.name.trim().toLowerCase();
      if (existingSet.has(key) || seenInFile.has(key)) {
        duplicateCount += 1;
        continue;
      }
      seenInFile.add(key);
      ready.push(row);
    }

    if (dryRun) {
      res.json({
        ok: true,
        dryRun: true,
        kind,
        totalParsed: parsed.length,
        duplicateCount,
        readyCount: ready.length,
        sample: ready.slice(0, 25),
      });
      return;
    }

    let importedCount = 0;
    for (let i = 0; i < ready.length; i += 100) {
      const chunk = ready.slice(i, i + 100);
      const { data: inserted, error: insErr } = await supabase
        .from('parties')
        .insert(
          chunk.map((r) => ({
            client_id: clientId,
            name: r.name,
            party_type: r.party_type,
            phone: r.phone,
            gstin: r.gstin,
            state: r.state,
            city: r.city,
            address: r.address,
            opening_balance: r.opening_balance,
            credit_limit: r.credit_limit,
            credit_days: r.credit_days,
            is_active: true,
          }))
        )
        .select('id');
      if (insErr) {
        res.status(500).json({ error: insErr.message });
        return;
      }
      importedCount += (inserted || []).length;
    }

    res.json({
      ok: true,
      dryRun: false,
      kind,
      totalParsed: parsed.length,
      duplicateCount,
      readyCount: ready.length,
      importedCount,
      sample: ready.slice(0, 10),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not parse file' });
  }
});

// ── STOCK VALUATION, MOVEMENT & 30-DAY PROFIT MARGIN REPORT ───────────────────
phase4Router.get('/reports/stock-valuation', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const sinceIso = new Date(Date.now() - 30 * 86400000).toISOString();

  const [itemsRes, batchesRes, ledgerRes, salesDocsRes] = await Promise.all([
    supabase
      .from('client_items')
      .select('id, item_name, brand, category, base_uom, mrp, avg_cost_rate, last_purchase_rate, secondary_uom, uom_conversion_factor')
      .eq('client_id', clientId)
      .eq('is_active', true)
      .order('item_name'),
    supabase
      .from('item_batches')
      .select('item_id, godown_id, qty_available, godowns(name)')
      .eq('client_id', clientId),
    supabase
      .from('stock_ledger')
      .select('item_id, qty_change')
      .eq('client_id', clientId)
      .gte('created_at', sinceIso),
    supabase
      .from('documents')
      .select('id, doc_type, document_items(item_id, qty, taxable_value, line_total)')
      .eq('client_id', clientId)
      .eq('status', 'approved')
      .in('doc_type', ['invoice', 'challan', 'return'])
      .gte('created_at', sinceIso),
  ]);

  let items = (itemsRes.data || []) as Array<{
    id: string;
    item_name: string;
    brand?: string | null;
    category?: string | null;
    base_uom: string;
    mrp: number | null;
    avg_cost_rate?: number | null;
    last_purchase_rate?: number | null;
    secondary_uom?: string | null;
    uom_conversion_factor?: number | null;
  }>;
  if (isMissingSchemaError(itemsRes.error)) {
    const fb = await supabase
      .from('client_items')
      .select('id, item_name, brand, category, base_uom, mrp')
      .eq('client_id', clientId)
      .eq('is_active', true)
      .order('item_name');
    items = (fb.data || []) as typeof items;
  }

  let batches = (batchesRes.data || []) as Array<{
    item_id: string;
    godown_id?: string | null;
    qty_available: number;
    godowns?: { name?: string } | Array<{ name?: string }> | null;
  }>;
  if (isMissingSchemaError(batchesRes.error)) {
    const fb = await supabase
      .from('item_batches')
      .select('item_id, qty_available')
      .eq('client_id', clientId);
    batches = (fb.data || []) as typeof batches;
  }

  const qtyByItem = new Map<string, number>();
  const godownMapByItem = new Map<string, Map<string, number>>();
  for (const b of batches) {
    const q = Number(b.qty_available || 0);
    qtyByItem.set(b.item_id, (qtyByItem.get(b.item_id) || 0) + q);
    const gObj = Array.isArray(b.godowns) ? b.godowns[0] : b.godowns;
    const gName = gObj?.name || 'Main Godown';
    const gm = godownMapByItem.get(b.item_id) || new Map<string, number>();
    gm.set(gName, Math.round(((gm.get(gName) || 0) + q) * 1000) / 1000);
    godownMapByItem.set(b.item_id, gm);
  }

  const inward30d = new Map<string, number>();
  const outward30d = new Map<string, number>();
  for (const lg of ledgerRes.data || []) {
    const delta = Number(lg.qty_change || 0);
    if (delta > 0) inward30d.set(lg.item_id, (inward30d.get(lg.item_id) || 0) + delta);
    else if (delta < 0) outward30d.set(lg.item_id, (outward30d.get(lg.item_id) || 0) + Math.abs(delta));
  }

  const salesQtyByItem = new Map<string, number>();
  const salesRevByItem = new Map<string, number>();
  for (const doc of salesDocsRes.data || []) {
    const sign = doc.doc_type === 'return' ? -1 : 1;
    const dItems = Array.isArray(doc.document_items)
      ? (doc.document_items as Array<{ item_id: string; qty: number; taxable_value: number; line_total: number }>)
      : [];
    for (const di of dItems) {
      salesQtyByItem.set(di.item_id, (salesQtyByItem.get(di.item_id) || 0) + sign * Number(di.qty || 0));
      salesRevByItem.set(di.item_id, (salesRevByItem.get(di.item_id) || 0) + sign * Number(di.taxable_value || di.line_total || 0));
    }
  }

  const r2 = (n: number) => Math.round(n * 100) / 100;
  let totalClosingStockValue = 0;
  let totalSales30d = 0;
  let totalMargin30d = 0;

  const rows = items.map((sku) => {
    const totalQty = Math.round((qtyByItem.get(sku.id) || 0) * 1000) / 1000;
    const avgCost = Number(sku.avg_cost_rate || 0);
    const lastCost = Number(sku.last_purchase_rate || 0);
    const effectiveCost = avgCost > 0 ? avgCost : lastCost;
    const closingStockValue = r2(Math.max(0, totalQty) * effectiveCost);
    const sQty = Math.round((salesQtyByItem.get(sku.id) || 0) * 1000) / 1000;
    const sRev = r2(Math.max(0, salesRevByItem.get(sku.id) || 0));
    const estCogs = r2(Math.max(0, sQty) * effectiveCost);
    const estMargin = effectiveCost > 0 ? r2(sRev - estCogs) : 0;

    totalClosingStockValue += closingStockValue;
    totalSales30d += sRev;
    totalMargin30d += estMargin;

    const gm = godownMapByItem.get(sku.id);
    const godown_breakdown = gm
      ? Array.from(gm.entries()).map(([godown_name, qty]) => ({ godown_name, qty }))
      : [];

    return {
      item_id: sku.id,
      item_name: sku.item_name,
      brand: sku.brand || null,
      base_uom: sku.base_uom,
      secondary_uom: sku.secondary_uom || null,
      uom_conversion_factor: Number(sku.uom_conversion_factor || 1),
      total_qty: totalQty,
      godown_breakdown,
      inward_30d: Math.round((inward30d.get(sku.id) || 0) * 1000) / 1000,
      outward_30d: Math.round((outward30d.get(sku.id) || 0) * 1000) / 1000,
      avg_cost_rate: r2(avgCost),
      last_purchase_rate: r2(lastCost),
      mrp: r2(Number(sku.mrp || 0)),
      closing_stock_value: closingStockValue,
      sales_30d_qty: sQty,
      sales_30d_revenue: sRev,
      est_30d_cogs: estCogs,
      est_30d_margin: estMargin,
    };
  });

  res.json({
    ok: true,
    migrationPending: isMissingSchemaError(itemsRes.error),
    totalClosingStockValue: r2(totalClosingStockValue),
    totalSales30d: r2(totalSales30d),
    totalMargin30d: r2(totalMargin30d),
    rows,
  });
});

// ── IMMUTABLE AUDIT LOGS (MCA EDIT TRAIL) ─────────────────────────────────────
phase4Router.get('/audit-logs', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, entity_type, entity_id, action, actor_name, reason, before_json, after_json, created_at')
    .eq('client_id', req.staff!.clientId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (isMissingSchemaError(error)) {
    res.json({ ok: true, migrationPending: true, logs: [] });
    return;
  }
  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }
  res.json({ ok: true, logs: data || [] });
});

// ── MULTI-COMPANY / MULTI-GSTIN SWITCHER ──────────────────────────────────────
phase4Router.get('/companies', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { data: memberships, error } = await supabase
    .from('staff_users')
    .select('client_id, role, clients(id, business_name, gstin, city, state)')
    .eq('auth_user_id', req.staff!.authUserId)
    .eq('is_active', true);

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  const companies = (memberships || []).map((m) => {
    const c = (Array.isArray(m.clients) ? m.clients[0] : m.clients) as {
      id?: string;
      business_name?: string;
      gstin?: string | null;
      city?: string | null;
      state?: string | null;
    } | null;
    return {
      client_id: m.client_id,
      role: m.role,
      business_name: c?.business_name || 'Company',
      gstin: c?.gstin || null,
      city: c?.city || null,
      state: c?.state || null,
      is_active_firm: m.client_id === req.staff!.clientId,
    };
  });

  res.json({ ok: true, companies });
});

phase4Router.post('/companies', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role !== 'owner') {
    res.status(403).json({ error: 'Only Owner can create a sister firm' });
    return;
  }
  const businessName = String(req.body?.business_name || '').trim();
  const gstin = req.body?.gstin ? String(req.body.gstin).trim().toUpperCase() : null;
  const city = req.body?.city ? String(req.body.city).trim() : null;
  const state = req.body?.state ? String(req.body.state).trim() : null;
  if (!businessName) {
    res.status(400).json({ error: 'Business name is required' });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { data: newClient, error: cErr } = await supabase
    .from('clients')
    .insert({
      business_name: businessName,
      gstin,
      city,
      state,
      template_settings: { pricing_enabled: true, show_prices_on_dc: true },
    })
    .select('id, business_name, gstin, city, state')
    .single();

  if (cErr || !newClient) {
    res.status(500).json({ error: cErr?.message || 'Failed to create company' });
    return;
  }

  const { error: sErr } = await supabase.from('staff_users').insert({
    client_id: newClient.id,
    auth_user_id: req.staff!.authUserId,
    name: req.staff!.name,
    role: 'owner',
    is_active: true,
  });
  if (sErr) {
    res.status(500).json({ error: sErr.message });
    return;
  }

  // Seed default Cash Drawer & Main Godown cleanly (ignore if table absent)
  await Promise.all([
    supabase.from('bank_accounts').insert({
      client_id: newClient.id,
      account_name: 'Cash Drawer (Galla)',
      account_type: 'cash',
      opening_balance: 0,
      current_balance: 0,
      is_active: true,
    }),
    supabase.from('godowns').insert({
      client_id: newClient.id,
      name: 'Main Godown',
      is_default: true,
      is_active: true,
    }),
  ]);

  res.status(201).json({
    ok: true,
    company: {
      client_id: newClient.id,
      role: 'owner',
      business_name: newClient.business_name,
      gstin: newClient.gstin,
      city: newClient.city,
      state: newClient.state,
    },
  });
});

// ── CUSTOM CHART OF ACCOUNTS (CAPITAL, LOANS, FIXED ASSETS, DEPOSITS) ─────────
phase4Router.get('/ledgers', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { tpl } = await readTplSettings(supabase, req.staff!.clientId);
  const ledgers = Array.isArray(tpl.custom_ledgers) ? tpl.custom_ledgers : [];
  res.json({ ok: true, ledgers });
});

phase4Router.post('/ledgers', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const name = String(req.body?.name || '').trim();
  const group = String(req.body?.group || 'Capital Account').trim();
  const balance = Number(req.body?.balance || 0);
  const drCr: 'Dr' | 'Cr' = req.body?.dr_cr === 'Dr' ? 'Dr' : 'Cr';
  const note = String(req.body?.note || '').trim() || null;
  if (!name || !Number.isFinite(balance)) {
    res.status(400).json({ error: 'Ledger name and numeric balance required' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.custom_ledgers) ? (tpl.custom_ledgers as Array<Record<string, unknown>>) : [];
  const ledger = {
    id: crypto.randomUUID(),
    name,
    group,
    balance: Math.round(Math.abs(balance) * 100) / 100,
    dr_cr: drCr,
    note,
    created_at: new Date().toISOString(),
  };
  await saveTplKey(supabase, clientId, tpl, 'custom_ledgers', [ledger, ...existing]);
  res.status(201).json({ ok: true, ledger });
});

phase4Router.delete('/ledgers/:id', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.custom_ledgers) ? (tpl.custom_ledgers as Array<{ id?: string }>) : [];
  const next = existing.filter((l) => l.id !== req.params.id);
  await saveTplKey(supabase, clientId, tpl, 'custom_ledgers', next);
  res.json({ ok: true });
});

// ── RCM (FREIGHT/GTA) & TDS (194C/194Q) REGISTER ──────────────────────────────
phase4Router.get('/rcm-tds', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { tpl } = await readTplSettings(supabase, req.staff!.clientId);
  const entries = Array.isArray(tpl.rcm_tds_entries) ? tpl.rcm_tds_entries : [];
  res.json({ ok: true, entries });
});

phase4Router.post('/rcm-tds', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const entryType: 'rcm' | 'tds' = req.body?.entry_type === 'tds' ? 'tds' : 'rcm';
  const partyName = String(req.body?.party_name || '').trim();
  const taxableAmount = Number(req.body?.taxable_amount || 0);
  const ratePct = Number(req.body?.rate_pct ?? (entryType === 'rcm' ? 5 : 1));
  if (!partyName || taxableAmount <= 0) {
    res.status(400).json({ error: 'Party name and positive taxable amount required' });
    return;
  }
  const taxAmount = Math.round(((taxableAmount * ratePct) / 100) * 100) / 100;
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.rcm_tds_entries) ? (tpl.rcm_tds_entries as Array<Record<string, unknown>>) : [];
  const entry = {
    id: crypto.randomUUID(),
    entry_type: entryType,
    date: String(req.body?.date || istToday()).slice(0, 10),
    party_name: partyName,
    pan_or_gstin: req.body?.pan_or_gstin ? String(req.body.pan_or_gstin).trim().toUpperCase() : null,
    section: String(req.body?.section || (entryType === 'rcm' ? 'GTA 5% RCM' : '194C')).trim(),
    taxable_amount: Math.round(taxableAmount * 100) / 100,
    rate_pct: ratePct,
    tax_amount: taxAmount,
    narration: String(req.body?.narration || '').trim() || null,
    created_at: new Date().toISOString(),
  };
  await saveTplKey(supabase, clientId, tpl, 'rcm_tds_entries', [entry, ...existing].slice(0, 500));
  res.status(201).json({ ok: true, entry });
});

phase4Router.delete('/rcm-tds/:id', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.rcm_tds_entries) ? (tpl.rcm_tds_entries as Array<{ id?: string }>) : [];
  await saveTplKey(supabase, clientId, tpl, 'rcm_tds_entries', existing.filter((e) => e.id !== req.params.id));
  res.json({ ok: true });
});

// ── STATUTORY BALANCE SHEET (FY-AWARE) ────────────────────────────────────────
phase4Router.get('/reports/balance-sheet', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role === 'godown') {
    res.status(403).json({ error: 'Restricted' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const { fy, start, end } = getIndianFyRange(req.query.fy ? String(req.query.fy) : undefined);

  const [
    { data: parties },
    { data: docs },
    { data: dcLinks },
    { data: vouchers },
    { data: purchases },
    { data: banks },
    itemsRes,
    { data: batches },
    { tpl },
  ] = await Promise.all([
    supabase.from('parties').select('id, name, party_type, opening_balance').eq('client_id', clientId).eq('is_active', true),
    supabase
      .from('documents')
      .select('id, party_id, doc_type, subtotal_taxable, total_cgst, total_sgst, total_igst, total_amount')
      .eq('client_id', clientId)
      .eq('status', 'approved')
      .gte('created_at', `${start}T00:00:00+05:30`)
      .lte('created_at', `${end}T23:59:59+05:30`),
    supabase.from('dc_invoice_links').select('dc_document_id, converted_amount').eq('client_id', clientId),
    supabase
      .from('vouchers')
      .select('party_id, voucher_type, payment_mode, amount')
      .eq('client_id', clientId)
      .eq('approval_status', 'approved')
      .gte('voucher_date', start)
      .lte('voucher_date', end),
    supabase
      .from('purchase_bills')
      .select('supplier_party_id, supplier_name, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_amount')
      .eq('client_id', clientId)
      .gte('bill_date', start)
      .lte('bill_date', end),
    supabase.from('bank_accounts').select('account_type, current_balance').eq('client_id', clientId).eq('is_active', true),
    supabase.from('client_items').select('id, avg_cost_rate, last_purchase_rate').eq('client_id', clientId).eq('is_active', true),
    supabase.from('item_batches').select('item_id, qty_available').eq('client_id', clientId),
    readTplSettings(supabase, clientId),
  ]);

  // Closing Stock Value from weighted avg cost
  const costMap = new Map<string, number>();
  if (!isMissingSchemaError(itemsRes.error)) {
    for (const sku of (itemsRes.data || []) as Array<{ id: string; avg_cost_rate?: number; last_purchase_rate?: number }>) {
      const c = Number(sku.avg_cost_rate || 0) > 0 ? Number(sku.avg_cost_rate) : Number(sku.last_purchase_rate || 0);
      costMap.set(sku.id, c);
    }
  }
  const qtyByItem = new Map<string, number>();
  for (const b of batches || []) {
    qtyByItem.set(b.item_id, (qtyByItem.get(b.item_id) || 0) + Number(b.qty_available || 0));
  }
  let closingStock = 0;
  for (const [id, q] of qtyByItem.entries()) {
    if (q > 0) closingStock += q * (costMap.get(id) || 0);
  }

  const convertedByDc = new Map<string, number>();
  for (const l of dcLinks || []) {
    convertedByDc.set(l.dc_document_id, (convertedByDc.get(l.dc_document_id) || 0) + Number(l.converted_amount || 0));
  }

  const debtorBal = new Map<string, number>();
  const supplierBal = new Map<string, number>();
  const partyTypeMap = new Map<string, string>();
  for (const p of parties || []) {
    partyTypeMap.set(p.id, p.party_type);
    const ob = Number(p.opening_balance || 0);
    if (p.party_type === 'supplier') supplierBal.set(`id:${p.id}`, ob);
    else debtorBal.set(p.id, ob);
  }

  let salesTaxable = 0;
  let outputGst = 0;
  for (const d of docs || []) {
    const conv = d.doc_type === 'challan' ? (convertedByDc.get(d.id) || 0) : 0;
    const netAmt = Math.max(0, Number(d.total_amount || 0) - conv);
    if (d.doc_type === 'return') {
      salesTaxable -= Number(d.subtotal_taxable || d.total_amount || 0);
      outputGst -= Number(d.total_cgst || 0) + Number(d.total_sgst || 0) + Number(d.total_igst || 0);
      if (d.party_id) debtorBal.set(d.party_id, (debtorBal.get(d.party_id) || 0) - Number(d.total_amount || 0));
    } else {
      if (d.doc_type === 'invoice') {
        salesTaxable += Number(d.subtotal_taxable || 0);
        outputGst += Number(d.total_cgst || 0) + Number(d.total_sgst || 0) + Number(d.total_igst || 0);
      } else {
        salesTaxable += netAmt;
      }
      if (d.party_id) debtorBal.set(d.party_id, (debtorBal.get(d.party_id) || 0) + netAmt);
    }
  }

  let purchaseTaxable = 0;
  let inputItc = 0;
  for (const pb of purchases || []) {
    purchaseTaxable += Number(pb.taxable_amount || 0);
    inputItc += Number(pb.cgst_amount || 0) + Number(pb.sgst_amount || 0) + Number(pb.igst_amount || 0);
    const key = pb.supplier_party_id
      ? `id:${pb.supplier_party_id}`
      : `name:${String(pb.supplier_name || 'Supplier').trim().toLowerCase()}`;
    supplierBal.set(key, (supplierBal.get(key) || 0) + Number(pb.total_amount || 0));
  }

  const debitNotes = Array.isArray(tpl.debit_notes)
    ? (tpl.debit_notes as Array<{ date?: string; supplier_name?: string; supplier_party_id?: string | null; amount?: number; gst_amount?: number }>)
    : [];
  for (const dn of debitNotes) {
    const dt = String(dn.date || '').slice(0, 10);
    if (dt && (dt < start || dt > end)) continue;
    const amt = Number(dn.amount || 0);
    const gst = Number(dn.gst_amount || 0);
    purchaseTaxable -= Math.max(0, amt - gst);
    inputItc -= gst;
    const key = dn.supplier_party_id
      ? `id:${dn.supplier_party_id}`
      : `name:${String(dn.supplier_name || 'Supplier').trim().toLowerCase()}`;
    supplierBal.set(key, (supplierBal.get(key) || 0) - amt);
  }

  let expenses = 0;
  for (const v of vouchers || []) {
    const amt = Number(v.amount || 0);
    if (v.voucher_type === 'receipt') {
      if (v.party_id) debtorBal.set(v.party_id, (debtorBal.get(v.party_id) || 0) - amt);
    } else if (v.voucher_type === 'payment') {
      const pType = v.party_id ? partyTypeMap.get(v.party_id) : null;
      if (pType === 'supplier') supplierBal.set(`id:${v.party_id}`, (supplierBal.get(`id:${v.party_id}`) || 0) - amt);
      else if (v.party_id) debtorBal.set(v.party_id, (debtorBal.get(v.party_id) || 0) + amt);
    } else if (v.voucher_type === 'expense') {
      expenses += amt;
    }
  }

  const jvs = Array.isArray(tpl.journal_vouchers) ? (tpl.journal_vouchers as JvBalanceEntry[]) : [];
  applyJvsToPartyMaps(
    jvs,
    (parties || []) as Array<{ id: string; name: string; party_type: string }>,
    debtorBal,
    supplierBal,
    start,
    end
  );

  let sundryDebtors = 0;
  let customerAdvances = 0;
  for (const bal of debtorBal.values()) {
    if (bal > 0.01) sundryDebtors += bal;
    else if (bal < -0.01) customerAdvances += Math.abs(bal);
  }

  let sundryCreditors = 0;
  for (const bal of supplierBal.values()) {
    if (bal > 0.01) sundryCreditors += bal;
  }

  const cashInHand = (banks || [])
    .filter((b) => b.account_type === 'cash')
    .reduce((s, b) => s + Number(b.current_balance || 0), 0);
  const bankBalance = (banks || [])
    .filter((b) => b.account_type !== 'cash')
    .reduce((s, b) => s + Number(b.current_balance || 0), 0);

  const rcmTds = Array.isArray(tpl.rcm_tds_entries)
    ? (tpl.rcm_tds_entries as Array<{ entry_type?: string; date?: string; tax_amount?: number }>)
    : [];
  let rcmPayable = 0;
  let tdsPayable = 0;
  for (const e of rcmTds) {
    const dt = String(e.date || '').slice(0, 10);
    if (dt && (dt < start || dt > end)) continue;
    if (e.entry_type === 'tds') tdsPayable += Number(e.tax_amount || 0);
    else rcmPayable += Number(e.tax_amount || 0);
  }

  const netProfit = Math.round((salesTaxable - purchaseTaxable - expenses + closingStock) * 100) / 100;
  const customLedgers = Array.isArray(tpl.custom_ledgers) ? (tpl.custom_ledgers as CustomLedgerInput[]) : [];

  const bs = computeBalanceSheet({
    closingStock,
    sundryDebtors,
    customerAdvances,
    sundryCreditors,
    cashInHand,
    bankBalance,
    inputItc: Math.max(0, inputItc),
    outputGst: Math.max(0, outputGst),
    rcmPayable,
    tdsPayable,
    netProfit,
    customLedgers,
  });

  res.json({
    ok: true,
    fy,
    start,
    end,
    closingStock: Math.round(closingStock * 100) / 100,
    netProfit,
    salesTaxable: Math.round(salesTaxable * 100) / 100,
    purchaseTaxable: Math.round(purchaseTaxable * 100) / 100,
    expenses: Math.round(expenses * 100) / 100,
    ...bs,
  });
});

// ── FINANCIAL YEAR ROLLOVER SNAPSHOT ──────────────────────────────────────────
phase4Router.post('/fy/rollover', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role !== 'owner') {
    res.status(403).json({ error: 'Only Owner can run Financial Year rollover' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const fyLabel = String(req.body?.fy || getIndianFyRange().fy);
  const resetSequences = Boolean(req.body?.reset_sequences);

  const { tpl } = await readTplSettings(supabase, clientId);
  const snapshots = Array.isArray(tpl.fy_snapshots) ? (tpl.fy_snapshots as Array<Record<string, unknown>>) : [];
  const snap = {
    id: crypto.randomUUID(),
    fy: fyLabel,
    closed_at: new Date().toISOString(),
    closed_by: req.staff!.name,
    reset_sequences: resetSequences,
    note: String(req.body?.note || `FY ${fyLabel} closing snapshot`),
  };
  await saveTplKey(supabase, clientId, tpl, 'fy_snapshots', [snap, ...snapshots]);

  if (resetSequences) {
    await supabase.from('clients').update({ inv_seq: 0, dc_seq: 0 }).eq('id', clientId);
  }

  res.json({ ok: true, snapshot: snap });
});

// ── CNC / CUSTOM DOOR / WORKSHOP JOB CARDS ────────────────────────────────────
const JOB_STAGES = ['design', 'cnc_cutting', 'finishing', 'ready', 'delivered'] as const;

phase4Router.get('/job-cards', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { tpl } = await readTplSettings(supabase, req.staff!.clientId);
  const jobCards = Array.isArray(tpl.job_cards) ? tpl.job_cards : [];
  res.json({ ok: true, jobCards });
});

phase4Router.post('/job-cards', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const itemName = String(req.body?.item_name || '').trim();
  const sizeSpec = String(req.body?.size_spec || '').trim();
  if (!itemName || !sizeSpec) {
    res.status(400).json({ error: 'Item/job name and size specification are required' });
    return;
  }

  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.job_cards)
    ? (tpl.job_cards as Array<Record<string, unknown>>)
    : [];
  const nextNum = existing.length + 1;
  const card = {
    id: crypto.randomUUID(),
    job_number: `JC-${String(nextNum).padStart(4, '0')}`,
    party_id: req.body?.party_id ? String(req.body.party_id) : null,
    party_name: String(req.body?.party_name || 'Walk-in').trim(),
    item_name: itemName,
    size_spec: sizeSpec,
    material_source: req.body?.material_source === 'customer_own' ? 'customer_own' : 'shop',
    design_note: String(req.body?.design_note || '').trim(),
    stage: 'design',
    due_date: req.body?.due_date ? String(req.body.due_date).slice(0, 10) : null,
    estimated_amount: Math.max(0, Number(req.body?.estimated_amount || 0)),
    created_at: new Date().toISOString(),
  };

  await saveTplKey(supabase, clientId, tpl, 'job_cards', [card, ...existing].slice(0, 300));
  res.status(201).json({ ok: true, jobCard: card });
});

phase4Router.patch('/job-cards/:id', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const id = String(req.params.id);
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.job_cards)
    ? (tpl.job_cards as Array<Record<string, unknown>>)
    : [];

  let updatedCard: Record<string, unknown> | null = null;
  const nextList = existing.map((jc) => {
    if (String(jc.id) !== id) return jc;
    const nextStage =
      req.body?.stage && (JOB_STAGES as readonly string[]).includes(String(req.body.stage))
        ? String(req.body.stage)
        : jc.stage;
    updatedCard = {
      ...jc,
      stage: nextStage,
      ...(req.body?.design_note !== undefined
        ? { design_note: String(req.body.design_note || '').trim() }
        : {}),
      ...(req.body?.due_date !== undefined
        ? { due_date: req.body.due_date ? String(req.body.due_date).slice(0, 10) : null }
        : {}),
      ...(req.body?.estimated_amount !== undefined
        ? { estimated_amount: Math.max(0, Number(req.body.estimated_amount || 0)) }
        : {}),
    };
    return updatedCard;
  });

  if (!updatedCard) {
    res.status(404).json({ error: 'Job card not found' });
    return;
  }
  await saveTplKey(supabase, clientId, tpl, 'job_cards', nextList);
  res.json({ ok: true, jobCard: updatedCard });
});

phase4Router.delete('/job-cards/:id', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const id = String(req.params.id);
  const { tpl } = await readTplSettings(supabase, clientId);
  const existing = Array.isArray(tpl.job_cards)
    ? (tpl.job_cards as Array<Record<string, unknown>>)
    : [];
  const nextList = existing.filter((jc) => String(jc.id) !== id);
  await saveTplKey(supabase, clientId, tpl, 'job_cards', nextList);
  res.json({ ok: true });
});
