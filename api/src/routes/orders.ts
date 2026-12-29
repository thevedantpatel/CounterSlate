import { Router, Response } from 'express';
import { z } from 'zod';
import { AuthedRequest, requireStaffAuth } from '../middleware/auth';
import { getSupabaseAdmin } from '../lib/supabase';
import {
  calculateLinePricing,
  calculateCommissionAmount,
  PricingRule,
} from '../services/pricingEngine';
import { generateDocumentPdfBuffer } from '../services/pdfGenerator';
import { sendStaffWhatsAppLink } from './whatsapp';
import { isMissingSchemaError } from '../lib/dbErrors';
import { checkGstPeriodLock } from '../lib/gstLock';
import { resolveGstStateCode } from '../services/einvoiceJson';
import { getDefaultGodownId, resolveBestBatchForOrder } from '../lib/godowns';
import { writeAuditLog } from '../lib/audit';
import { checkCreditLimit, convertToBaseQty } from '../services/inventoryMath';
import crypto from 'crypto';

export const ordersRouter = Router();

function resolveCustomDisplayLine(
  ci: { item_name?: unknown; hsn_code?: unknown } | null | undefined,
  shadeCode: unknown
): { itemName: string; hsnCode: string | null; shadeCode: string | null } {
  const rawName = ci?.item_name ? String(ci.item_name) : 'Item';
  const rawShade = shadeCode ? String(shadeCode) : null;
  if (rawName === '__CUSTOM__' && rawShade) {
    const [desc, hsn] = rawShade.split('||');
    return {
      itemName: (desc || 'Custom Item').trim(),
      hsnCode: hsn ? hsn.trim() : null,
      shadeCode: null,
    };
  }
  return {
    itemName: rawName,
    hsnCode: ci?.hsn_code ? String(ci.hsn_code) : null,
    shadeCode: rawShade,
  };
}

async function getOrCreateCustomServiceItemId(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  clientId: string
): Promise<string> {
  const { data: existing } = await supabase
    .from('client_items')
    .select('id')
    .eq('client_id', clientId)
    .eq('item_name', '__CUSTOM__')
    .limit(1)
    .maybeSingle();

  if (existing?.id) return existing.id as string;

  const basePayload: Record<string, unknown> = {
    client_id: clientId,
    item_name: '__CUSTOM__',
    category: 'custom',
    base_uom: 'pcs',
    gst_rate: 18,
    is_service: true,
    is_active: false,
    track_batch_shade: false,
  };

  let ins = await supabase.from('client_items').insert(basePayload).select('id').single();
  if (ins.error && isMissingSchemaError(ins.error)) {
    delete basePayload.is_service;
    ins = await supabase.from('client_items').insert(basePayload).select('id').single();
  }
  if (ins.error || !ins.data) {
    throw new Error(ins.error?.message || 'Could not initialize custom billing item');
  }
  return ins.data.id as string;
}

const checkDuplicateSchema = z.object({
  party_id: z.string().uuid(),
  items: z.array(z.object({ item_id: z.string().uuid(), qty: z.number().positive() })).min(1),
});

const createOrderSchema = z.object({
  party_id: z.string().uuid(),
  referrer_party_id: z.string().uuid().nullable().optional(),
  godown_id: z.string().uuid().nullable().optional(),
  doc_type: z.enum(['challan', 'invoice']),
  idempotency_key: z.string().uuid(),
  wa_draft_id: z.string().uuid().nullable().optional(),
  allow_msp_override: z.boolean().optional(),
  allow_credit_override: z.boolean().optional(),
  skip_stock_deduction: z.boolean().optional(),
  tax_inclusive: z.boolean().optional(),
  extra_charges: z
    .object({
      freight: z.number().nonnegative().optional(),
      hamali: z.number().nonnegative().optional(),
      cutting: z.number().nonnegative().optional(),
      round_off: z.number().optional(),
    })
    .optional(),
  items: z
    .array(
      z.object({
        item_id: z.string().uuid(),
        batch_id: z.string().uuid().nullable().optional(),
        godown_id: z.string().uuid().nullable().optional(),
        shade_code: z.string().nullable().optional(),
        qty: z.number().positive(),
        uom: z.string().min(1),
        use_secondary_uom: z.boolean().optional(),
        manual_discount_pct: z.number().min(0).max(100).nullable().optional(),
        manual_unit_rate: z.number().nonnegative().nullable().optional(),
      })
    )
    .min(1),
  commissions: z
    .array(
      z.object({
        beneficiary_party_id: z.string().uuid(),
        beneficiary_role: z.enum(['buyer', 'referrer']),
        calc_mode: z.enum(['pct_taxable', 'flat_per_uom']),
        rate_value: z.number().nonnegative(),
      })
    )
    .optional(),
});

const approveSchema = z.object({
  document_id: z.string().uuid(),
  instant_cash: z
    .object({
      bank_account_id: z.string().uuid(),
      payment_mode: z.enum(['cash', 'upi', 'neft_rtgs', 'cheque', 'card']).default('cash'),
      reference_no: z.string().max(100).optional(),
    })
    .optional(),
});

const clubToInvoiceSchema = z.object({
  party_id: z.string().uuid(),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().max(400).optional(),
  dc_items: z
    .array(
      z.object({
        dc_item_id: z.string().uuid(),
        qty: z.number().positive(),
        unit_rate: z.number().nonnegative().optional(),
      })
    )
    .min(1),
});

// POST /orders/check-duplicate — 30-min Soft Warning (Section 3.4b)
ordersRouter.post('/check-duplicate', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = checkDuplicateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid duplicate check payload' });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const since = new Date(Date.now() - 30 * 60 * 1000).toISOString();

  const { data: recentDocs } = await supabase
    .from('documents')
    .select('id, doc_number, created_at, document_items(item_id, qty)')
    .eq('client_id', clientId)
    .eq('party_id', parsed.data.party_id)
    .eq('status', 'approved')
    .in('doc_type', ['challan', 'invoice'])
    .gte('created_at', since);

  const matches: Array<{ document_id: string; doc_number: string | null; item_id: string; qty: number }> = [];
  for (const doc of recentDocs || []) {
    const docItems = Array.isArray(doc.document_items) ? doc.document_items : [];
    for (const incoming of parsed.data.items) {
      const hit = docItems.find(
        (di: { item_id: string; qty: number }) =>
          di.item_id === incoming.item_id && Number(di.qty) === Number(incoming.qty)
      );
      if (hit) {
        matches.push({
          document_id: doc.id,
          doc_number: doc.doc_number,
          item_id: incoming.item_id,
          qty: incoming.qty,
        });
      }
    }
  }

  res.json({ hasDuplicateWarning: matches.length > 0, matches });
});

// POST /orders — Creates a draft document using Pricing Waterfall + Hidden Commissions
ordersRouter.post('/', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order payload', details: parsed.error.flatten() });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const body = parsed.data;
  const orderBook = body.doc_type === 'challan' ? 'memo' : 'gst';
  const lockCheck = await checkGstPeriodLock(supabase, clientId, orderBook, new Date().toISOString().slice(0, 10));
  if (lockCheck.locked) {
    res.status(403).json({
      error: `GST period is locked until ${lockCheck.lockUntil}. Unlock in Settings → CA & GST to create GST bills.`,
      code: 'GST_PERIOD_LOCKED',
    });
    return;
  }

  // Check idempotency hard block first
  const { data: existingDoc } = await supabase
    .from('documents')
    .select('id, doc_number, status, total_amount')
    .eq('client_id', clientId)
    .eq('idempotency_key', body.idempotency_key)
    .maybeSingle();

  if (existingDoc) {
    res.json({ ok: true, idempotentHit: true, document: existingDoc });
    return;
  }

  const [{ data: client }, { data: party }, { data: rules }, catalogRes] =
    await Promise.all([
      supabase.from('clients').select('*').eq('id', clientId).single(),
      supabase.from('parties').select('*').eq('id', body.party_id).eq('client_id', clientId).single(),
      supabase
        .from('party_pricing_rules')
        .select('scope_type, item_id, brand, category, discount_pct')
        .eq('client_id', clientId)
        .eq('party_id', body.party_id),
      supabase
        .from('client_items')
        .select('id, item_name, brand, category, hsn_code, base_uom, mrp, min_selling_price, gst_rate, secondary_uom, uom_conversion_factor, is_service')
        .eq('client_id', clientId)
        .in(
          'id',
          body.items.map((i) => i.item_id)
        ),
    ]);

  let catalogItems = (catalogRes.data || []) as Array<{
    id: string;
    item_name: string;
    brand: string | null;
    category: string | null;
    hsn_code?: string | null;
    base_uom?: string | null;
    mrp: number | null;
    min_selling_price: number | null;
    gst_rate: number | null;
    secondary_uom?: string | null;
    uom_conversion_factor?: number | null;
    is_service?: boolean | null;
  }>;
  if (isMissingSchemaError(catalogRes.error)) {
    const fb1 = await supabase
      .from('client_items')
      .select('id, item_name, brand, category, hsn_code, base_uom, mrp, min_selling_price, gst_rate, secondary_uom, uom_conversion_factor')
      .eq('client_id', clientId)
      .in('id', body.items.map((i) => i.item_id));
    if (isMissingSchemaError(fb1.error)) {
      const fb2 = await supabase
        .from('client_items')
        .select('id, item_name, brand, category, hsn_code, base_uom, mrp, min_selling_price, gst_rate')
        .eq('client_id', clientId)
        .in('id', body.items.map((i) => i.item_id));
      catalogItems = (fb2.data || []) as typeof catalogItems;
    } else {
      catalogItems = (fb1.data || []) as typeof catalogItems;
    }
  }

  if (!client || !party) {
    res.status(404).json({ error: 'Client or Party not found' });
    return;
  }

  const orderDefaultGodownId = body.godown_id || (await getDefaultGodownId(supabase, clientId));
  const skipStock = Boolean(body.skip_stock_deduction);
  const customServiceItemId = skipStock
    ? await getOrCreateCustomServiceItemId(supabase, clientId)
    : null;

  const clientTpl = (client.template_settings as Record<string, unknown> | null) || {};
  const pricingEnabled = clientTpl.pricing_enabled !== false;

  if (!pricingEnabled && body.doc_type === 'invoice') {
    res.status(422).json({
      error:
        'Inventory Pricing is turned off. Issue a Delivery Challan instead, or enable pricing in Settings.',
      code: 'PRICING_DISABLED',
    });
    return;
  }

  // Auto-detect intra-state (CGST+SGST) vs inter-state (IGST) from GSTIN/state codes
  const sellerStateCode = resolveGstStateCode(client.gstin, client.state, '');
  const buyerStateCode = resolveGstStateCode(party.gstin, party.state, '');
  const isInterstate =
    Boolean(sellerStateCode && buyerStateCode) && sellerStateCode !== buyerStateCode;

  const itemMap = new Map(catalogItems.map((c) => [c.id, c]));
  const computedLines: Array<Record<string, unknown>> = [];
  let subtotalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalAmount = 0;
  let totalQty = 0;

  for (const line of body.items) {
    const sku = itemMap.get(line.item_id);
    if (!sku) {
      res.status(400).json({ error: `Item not found: ${line.item_id}` });
      return;
    }

    const effectiveQty = convertToBaseQty(
      line.qty,
      Boolean(line.use_secondary_uom),
      Number(sku.uom_conversion_factor || 1)
    );
    const effectiveUom = line.use_secondary_uom && sku.base_uom ? sku.base_uom : line.uom;

    let resolvedBatchId: string | null = line.batch_id || null;
    let resolvedGodownId: string | null = line.godown_id || body.godown_id || null;
    const isNonStock = Boolean(sku.is_service || skipStock);
    if (isNonStock) {
      resolvedBatchId = null;
      resolvedGodownId = null;
    } else if (!resolvedBatchId) {
      const picked = await resolveBestBatchForOrder(
        supabase,
        clientId,
        sku.id,
        resolvedGodownId,
        effectiveQty,
        line.shade_code
      );
      resolvedBatchId = picked.batchId;
      resolvedGodownId = picked.godownId || orderDefaultGodownId;
    } else if (!resolvedGodownId) {
      resolvedGodownId = orderDefaultGodownId;
    }

    const targetItemId = skipStock && customServiceItemId ? customServiceItemId : sku.id;
    const targetShadeCode =
      skipStock && customServiceItemId
        ? `${sku.item_name}${line.shade_code ? ` [${line.shade_code}]` : ''}||${sku.hsn_code || ''}`
        : line.shade_code || null;

    if (!pricingEnabled) {
      totalQty += effectiveQty;
      computedLines.push({
        client_id: clientId,
        item_id: targetItemId,
        batch_id: resolvedBatchId,
        godown_id: resolvedGodownId,
        shade_code: targetShadeCode,
        qty: effectiveQty,
        uom: effectiveUom,
        mrp: 0,
        discount_pct: 0,
        unit_rate: 0,
        taxable_value: 0,
        gst_rate: Number(sku.gst_rate ?? 0),
        cgst_amount: 0,
        sgst_amount: 0,
        igst_amount: 0,
        line_total: 0,
      });
      continue;
    }

    const pricing = calculateLinePricing({
      item_id: sku.id,
      brand: sku.brand,
      category: sku.category || '',
      mrp: Number(sku.mrp ?? 0),
      min_selling_price: sku.min_selling_price != null ? Number(sku.min_selling_price) : null,
      gst_rate: Number(sku.gst_rate ?? 18),
      qty: effectiveQty,
      party_default_discount_pct: Number(party.default_discount_pct ?? 0),
      party_rules: (rules || []) as PricingRule[],
      manual_discount_pct: line.manual_discount_pct,
      manual_unit_rate: line.manual_unit_rate,
      is_interstate: isInterstate,
      tax_inclusive: body.tax_inclusive,
    });

    if (pricing.msp_violation && !body.allow_msp_override) {
      res.status(422).json({
        error: `Unit rate Rs ${pricing.unit_rate} is below MSP floor Rs ${sku.min_selling_price} for ${sku.item_name}`,
        code: 'MSP_VIOLATION',
      });
      return;
    }

    subtotalTaxable += pricing.taxable_value;
    totalCgst += pricing.cgst_amount;
    totalSgst += pricing.sgst_amount;
    totalIgst += pricing.igst_amount;
    totalAmount += pricing.line_total;
    totalQty += effectiveQty;

    computedLines.push({
      client_id: clientId,
      item_id: targetItemId,
      batch_id: resolvedBatchId,
      godown_id: resolvedGodownId,
      shade_code: targetShadeCode,
      qty: effectiveQty,
      uom: effectiveUom,
      mrp: pricing.mrp,
      discount_pct: pricing.discount_pct,
      unit_rate: pricing.unit_rate,
      taxable_value: pricing.taxable_value,
      gst_rate: Number(sku.gst_rate ?? 18),
      cgst_amount: pricing.cgst_amount,
      sgst_amount: pricing.sgst_amount,
      igst_amount: pricing.igst_amount,
      line_total: pricing.line_total,
    });
  }

  const ec = body.extra_charges || {};
  const freight = Math.max(0, Number(ec.freight || 0));
  const hamali = Math.max(0, Number(ec.hamali || 0));
  const cutting = Math.max(0, Number(ec.cutting || 0));
  const roundOff = Number(ec.round_off || 0);
  const chargesSum = freight + hamali + cutting + roundOff;
  const finalTotalAmount = Math.round((totalAmount + chargesSum) * 100) / 100;
  const chargeParts: string[] = [];
  if (freight > 0) chargeParts.push(`Freight ₹${freight}`);
  if (hamali > 0) chargeParts.push(`Hamali ₹${hamali}`);
  if (cutting > 0) chargeParts.push(`Cutting ₹${cutting}`);
  if (Math.abs(roundOff) >= 0.01) chargeParts.push(`Round-off ₹${roundOff}`);

  // Credit Limit Guardrail (checks party opening_balance + approved docs - returns - converted DCs - receipts + payments)
  const partyCreditLimit = Number(party.credit_limit || 0);
  if (partyCreditLimit > 0 && pricingEnabled) {
    const [pDocsRes, pVchRes, pLinksRes] = await Promise.all([
      supabase
        .from('documents')
        .select('id, doc_type, total_amount')
        .eq('client_id', clientId)
        .eq('party_id', body.party_id)
        .eq('status', 'approved'),
      supabase
        .from('vouchers')
        .select('voucher_type, amount')
        .eq('client_id', clientId)
        .eq('party_id', body.party_id)
        .eq('approval_status', 'approved')
        .in('voucher_type', ['receipt', 'payment']),
      supabase
        .from('dc_invoice_links')
        .select('dc_document_id, converted_amount')
        .eq('client_id', clientId),
    ]);
    const pDocs = pDocsRes.data || [];
    const pDocIds = new Set(pDocs.map((d) => d.id));
    let currentDue = Number(party.opening_balance || 0);
    for (const d of pDocs) {
      if (d.doc_type === 'return') currentDue -= Number(d.total_amount || 0);
      else currentDue += Number(d.total_amount || 0);
    }
    if (!isMissingSchemaError(pLinksRes.error)) {
      for (const l of pLinksRes.data || []) {
        if (pDocIds.has(l.dc_document_id)) currentDue -= Number(l.converted_amount || 0);
      }
    }
    if (!isMissingSchemaError(pVchRes.error)) {
      for (const v of pVchRes.data || []) {
        if (v.voucher_type === 'receipt') currentDue -= Number(v.amount || 0);
        else if (v.voucher_type === 'payment') currentDue += Number(v.amount || 0);
      }
    }
    const creditCheck = checkCreditLimit(partyCreditLimit, currentDue, finalTotalAmount);
    if (creditCheck.exceeded && !(body.allow_credit_override && req.staff!.role === 'owner')) {
      res.status(422).json({
        error: `Credit limit exceeded! Limit ₹${partyCreditLimit.toLocaleString('en-IN')}, Current Due ₹${Math.round(currentDue).toLocaleString('en-IN')}, New Bill ₹${Math.round(finalTotalAmount).toLocaleString('en-IN')} → Projected Due ₹${Math.round(creditCheck.projectedDue).toLocaleString('en-IN')}.`,
        code: 'CREDIT_LIMIT_EXCEEDED',
        creditLimit: partyCreditLimit,
        currentDue: Math.round(currentDue * 100) / 100,
        projectedDue: creditCheck.projectedDue,
        excessAmount: creditCheck.excessAmount,
      });
      return;
    }
  }

  const docInsertPayload: Record<string, unknown> = {
    client_id: clientId,
    doc_type: body.doc_type,
    book_type: body.doc_type === 'challan' ? 'memo' : 'gst',
    status: 'draft',
    party_id: body.party_id,
    referrer_party_id: body.referrer_party_id || null,
    idempotency_key: body.idempotency_key,
    wa_draft_id: body.wa_draft_id || null,
    subtotal_taxable: Math.round(subtotalTaxable * 100) / 100,
    total_cgst: Math.round(totalCgst * 100) / 100,
    total_sgst: Math.round(totalSgst * 100) / 100,
    total_igst: Math.round(totalIgst * 100) / 100,
    total_amount: finalTotalAmount,
    return_note: chargeParts.length > 0 ? chargeParts.join(' · ') : null,
    created_by: staffUserId,
  };
  if (orderDefaultGodownId) docInsertPayload.godown_id = orderDefaultGodownId;

  let docIns = await supabase.from('documents').insert(docInsertPayload).select('*').single();
  if (docIns.error && isMissingSchemaError(docIns.error) && 'godown_id' in docInsertPayload) {
    delete docInsertPayload.godown_id;
    docIns = await supabase.from('documents').insert(docInsertPayload).select('*').single();
  }

  const { data: doc, error: docErr } = docIns;
  if (docErr || !doc) {
    res.status(500).json({ error: docErr?.message || 'Failed to create document' });
    return;
  }

  const lineInsertRows: Array<Record<string, unknown>> = computedLines.map((l) => ({ ...l, document_id: doc.id }));
  const lineIns = await supabase.from('document_items').insert(lineInsertRows);
  if (lineIns.error && isMissingSchemaError(lineIns.error)) {
    const stripped = lineInsertRows.map((l) => {
      const copy = { ...l };
      delete copy.godown_id;
      return copy;
    });
    await supabase.from('document_items').insert(stripped);
  }

  // Hidden commission ledger entries (never shown on customer bill)
  if (body.commissions && body.commissions.length > 0) {
    const ledgerRows = body.commissions
      .filter((c) => c.rate_value > 0)
      .map((c) => ({
        client_id: clientId,
        document_id: doc.id,
        beneficiary_party_id: c.beneficiary_party_id,
        beneficiary_role: c.beneficiary_role,
        calc_mode: c.calc_mode,
        rate_value: c.rate_value,
        commission_amount: calculateCommissionAmount({
          ...c,
          taxable_value: subtotalTaxable,
          total_qty: totalQty,
        }),
      }));

    if (ledgerRows.length > 0) {
      await supabase.from('commission_ledger').insert(ledgerRows);
    }
  }

  res.status(201).json({ ok: true, document: doc });
});

const assetCache = new Map<string, { buf: Buffer; expiresAt: number }>();

async function downloadCachedAsset(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  path: unknown
): Promise<Buffer | null> {
  if (!path || typeof path !== 'string') return null;
  const hit = assetCache.get(path);
  if (hit && Date.now() < hit.expiresAt) return hit.buf;
  const { data: blob } = await supabase.storage.from('documents').download(path);
  if (!blob) return null;
  const buf = Buffer.from(await blob.arrayBuffer());
  assetCache.set(path, { buf, expiresAt: Date.now() + 5 * 60 * 1000 });
  return buf;
}

// POST /orders/approve — Atomic stock deduction + PDF generation + Storage upload + Staff WA link
ordersRouter.post('/approve', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = approveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid approve payload', details: parsed.error.flatten() });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const { document_id } = parsed.data;

  const { data: docMeta } = await supabase
    .from('documents')
    .select('doc_type, book_type, created_at')
    .eq('id', document_id)
    .eq('client_id', clientId)
    .maybeSingle();

  if (docMeta) {
    const docBook = docMeta.doc_type === 'challan' || docMeta.book_type === 'memo' ? 'memo' : 'gst';
    const lockCheck = await checkGstPeriodLock(supabase, clientId, docBook, String(docMeta.created_at || ''));
    if (lockCheck.locked) {
      res.status(403).json({
        error: `GST period is locked until ${lockCheck.lockUntil}. Unlock in Settings → CA & GST to approve this GST bill.`,
        code: 'GST_PERIOD_LOCKED',
      });
      return;
    }
  }

  const { data: rpcResult, error: rpcErr } = await supabase.rpc('deduct_stock_atomic', {
    p_client_id: clientId,
    p_document_id: document_id,
    p_staff_user_id: staffUserId,
  });

  if (rpcErr) {
    res.status(409).json({ error: rpcErr.message });
    return;
  }

  // Fetch full approved document for PDF generation
  const { data: fullDoc } = await supabase
    .from('documents')
    .select(
      '*, clients(business_name, gstin, city, template_settings), parties!documents_party_id_fkey(name, phone, gstin, address), document_items(*, client_items(item_name, hsn_code))'
    )
    .eq('id', document_id)
    .eq('client_id', clientId)
    .single();

  let signedPdfUrl: string | null = null;
  if (fullDoc) {
    const clientInfo = Array.isArray(fullDoc.clients) ? fullDoc.clients[0] : fullDoc.clients;
    const partyInfo = Array.isArray(fullDoc.parties) ? fullDoc.parties[0] : fullDoc.parties;
    const lines = Array.isArray(fullDoc.document_items) ? fullDoc.document_items : [];
    const tpl = (clientInfo?.template_settings as Record<string, unknown> | null) || null;

    // Fetch logo & signature in parallel using 5-minute in-memory cache
    const [logoBuffer, signatureBuffer] = await Promise.all([
      downloadCachedAsset(supabase, tpl?.logo_path),
      downloadCachedAsset(supabase, tpl?.signature_path),
    ]);

    const pdfBuffer = await generateDocumentPdfBuffer({
      docType: fullDoc.doc_type,
      docNumber: fullDoc.doc_number || 'DRAFT',
      docDate: String(fullDoc.created_at).slice(0, 10),
      businessName: clientInfo?.business_name || 'Distributor',
      businessGstin: clientInfo?.gstin,
      businessCity: clientInfo?.city,
      partyName: partyInfo?.name || 'Walk-in',
      partyPhone: partyInfo?.phone || null,
      partyGstin: partyInfo?.gstin,
      partyAddress: partyInfo?.address,
      templateSettings: tpl,
      logoBuffer,
      signatureBuffer,
      items: lines.map((l: Record<string, unknown>) => {
        const ci = Array.isArray(l.client_items) ? l.client_items[0] : (l.client_items as Record<string, unknown> | null);
        const disp = resolveCustomDisplayLine(ci as { item_name?: unknown; hsn_code?: unknown } | null, l.shade_code);
        return {
          itemName: disp.itemName,
          hsnCode: disp.hsnCode,
          shadeCode: disp.shadeCode,
          qty: Number(l.qty),
          uom: String(l.uom),
          mrp: Number(l.mrp),
          discountPct: Number(l.discount_pct),
          unitRate: Number(l.unit_rate),
          gstRate: Number(l.gst_rate),
          lineTotal: Number(l.line_total),
        };
      }),
      subtotalTaxable: Number(fullDoc.subtotal_taxable),
      totalCgst: Number(fullDoc.total_cgst),
      totalSgst: Number(fullDoc.total_sgst),
      totalIgst: Number(fullDoc.total_igst),
      totalAmount: Number(fullDoc.total_amount),
    });

    const storagePath = `${clientId}/${document_id}.pdf`;
    const { error: uploadErr } = await supabase.storage
      .from('documents')
      .upload(storagePath, pdfBuffer, { contentType: 'application/pdf', upsert: true });

    // Parallelize pdf_path DB save, signed URL creation, and WhatsApp draft status update
    const [, signedRes, draftRes] = await Promise.all([
      !uploadErr
        ? supabase.from('documents').update({ pdf_path: storagePath }).eq('id', document_id)
        : Promise.resolve(null),
      !uploadErr
        ? supabase.storage.from('documents').createSignedUrl(storagePath, 60 * 60 * 24 * 7)
        : Promise.resolve({ data: null }),
      fullDoc.wa_draft_id
        ? supabase
            .from('whatsapp_drafts')
            .update({ status: 'approved', linked_document_id: document_id })
            .eq('id', fullDoc.wa_draft_id)
            .select('sender_phone')
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    signedPdfUrl = signedRes?.data?.signedUrl || null;

    // Fire-and-forget WhatsApp confirmation so Meta Graph API latency never slows down the counter UI
    const draftPhone = draftRes?.data?.sender_phone;
    if (draftPhone && signedPdfUrl) {
      const showAmt =
        tpl?.pricing_enabled !== false &&
        (fullDoc.doc_type === 'invoice' || tpl?.show_prices_on_dc !== false) &&
        Number(fullDoc.total_amount) > 0;
      const amtSuffix = showAmt ? ` (Rs ${Number(fullDoc.total_amount).toFixed(2)})` : '';
      void sendStaffWhatsAppLink(
        draftPhone,
        `Approved ${fullDoc.doc_number} for ${partyInfo?.name || 'Party'}${amtSuffix}.\nPDF Link: ${signedPdfUrl}`
      );
    }
  }

  let instantCashVoucher: Record<string, unknown> | null = null;
  if (parsed.data.instant_cash && fullDoc && Number(fullDoc.total_amount || 0) > 0) {
    const bookType = fullDoc.doc_type === 'challan' ? 'memo' : 'gst';
    const { data: vchData, error: vchErr } = await supabase.rpc('record_voucher_atomic', {
      p_client_id: clientId,
      p_voucher_type: 'receipt',
      p_book_type: bookType,
      p_voucher_date: new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10),
      p_party_id: fullDoc.party_id,
      p_bank_account_id: parsed.data.instant_cash.bank_account_id,
      p_contra_to_account_id: null,
      p_payment_mode: parsed.data.instant_cash.payment_mode,
      p_reference_no: parsed.data.instant_cash.reference_no || null,
      p_expense_category: null,
      p_amount: Number(fullDoc.total_amount),
      p_narration: `Instant counter payment for ${fullDoc.doc_number || 'order'}`,
      p_idempotency_key: crypto.randomUUID(),
      p_created_by: staffUserId,
      p_pending_handover: false,
      p_allocations: [{ document_id: fullDoc.id, amount: Number(fullDoc.total_amount) }],
    });
    if (!vchErr && vchData) {
      instantCashVoucher = vchData as Record<string, unknown>;
    }
  }

  res.json({ ok: true, result: rpcResult, pdf_url: signedPdfUrl, instant_cash_voucher: instantCashVoucher });
});

// POST /orders/club-to-invoice — Club or partially convert approved DCs -> 1 GST Tax Invoice
ordersRouter.post('/club-to-invoice', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = clubToInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid club-to-invoice payload', details: parsed.error.flatten() });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const b = parsed.data;

  const { data, error } = await supabase.rpc('club_or_convert_dcs_to_invoice_atomic', {
    p_client_id: clientId,
    p_party_id: b.party_id,
    p_dc_items: b.dc_items,
    p_invoice_date: b.invoice_date || null,
    p_notes: b.notes || null,
    p_created_by: staffUserId,
  });

  if (isMissingSchemaError(error)) {
    res.status(409).json({
      error: 'Please run migration 005_phase2b_khata_quotes_clubbing.sql in Supabase SQL Editor first.',
      migrationPending: true,
    });
    return;
  }

  if (error) {
    res.status(409).json({ error: error.message });
    return;
  }

  res.status(201).json({ ok: true, result: data });
});

// GET /orders/:id/pdf — Returns fresh signed PDF URL for staff sharing
ordersRouter.get('/:id/pdf', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const docId = String(req.params.id);

  const { data: doc } = await supabase
    .from('documents')
    .select('pdf_path, doc_number')
    .eq('id', docId)
    .eq('client_id', clientId)
    .maybeSingle();

  if (!doc?.pdf_path) {
    res.status(404).json({ error: 'PDF not generated for this document yet' });
    return;
  }

  const { data: signed, error } = await supabase.storage
    .from('documents')
    .createSignedUrl(doc.pdf_path, 60 * 60);

  if (error || !signed) {
    res.status(500).json({ error: error?.message || 'Failed to sign PDF URL' });
    return;
  }

  res.json({ ok: true, doc_number: doc.doc_number, pdf_url: signed.signedUrl });
});

// POST /orders/:id/cancel — Owner cancels an approved bill/DC, restores batch stock, and clears pending commission
ordersRouter.post('/:id/cancel', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role !== 'owner') {
    res.status(403).json({ error: 'Only Owner can cancel an approved bill or challan' });
    return;
  }
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const docId = String(req.params.id);

  const { data: doc, error: fetchErr } = await supabase
    .from('documents')
    .select('id, doc_type, book_type, status, created_at, document_items(item_id, batch_id, qty)')
    .eq('id', docId)
    .eq('client_id', clientId)
    .maybeSingle();

  if (fetchErr || !doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  if (doc.status === 'cancelled') {
    res.status(400).json({ error: 'Document is already cancelled' });
    return;
  }

  const docBook = doc.doc_type === 'challan' || doc.book_type === 'memo' ? 'memo' : 'gst';
  const lockCheck = await checkGstPeriodLock(supabase, clientId, docBook, String(doc.created_at || ''));
  if (lockCheck.locked) {
    res.status(403).json({
      error: `GST period is locked until ${lockCheck.lockUntil}. Cannot cancel locked GST bill.`,
      code: 'GST_PERIOD_LOCKED',
    });
    return;
  }

  // Restore stock for approved sales/challans
  if (doc.status === 'approved' && (doc.doc_type === 'invoice' || doc.doc_type === 'challan')) {
    const items = Array.isArray(doc.document_items) ? doc.document_items : [];
    for (const line of items as Array<{ item_id: string; batch_id: string | null; qty: number }>) {
      if (line.batch_id) {
        const { data: b } = await supabase
          .from('item_batches')
          .select('id, qty_available')
          .eq('id', line.batch_id)
          .eq('client_id', clientId)
          .maybeSingle();
        if (b) {
          await supabase
            .from('item_batches')
            .update({ qty_available: Math.round((Number(b.qty_available || 0) + Number(line.qty || 0)) * 1000) / 1000 })
            .eq('id', b.id);
        }
      }
    }
  }

  // Delete unpaid pending commissions linked to this cancelled bill
  await supabase
    .from('commission_ledger')
    .delete()
    .eq('client_id', clientId)
    .eq('document_id', docId)
    .eq('payout_status', 'pending');

  const { error: updErr } = await supabase
    .from('documents')
    .update({ status: 'cancelled' })
    .eq('id', docId)
    .eq('client_id', clientId);

  if (updErr) {
    res.status(500).json({ error: updErr.message });
    return;
  }

  await writeAuditLog(supabase, {
    clientId,
    entityType: 'document',
    entityId: docId,
    action: 'cancel',
    actorStaffId: req.staff!.staffUserId,
    actorName: req.staff!.name,
    reason: typeof req.body?.reason === 'string' ? req.body.reason : 'Cancelled by owner',
    beforeJson: doc,
    afterJson: { status: 'cancelled' },
  });

  res.json({ ok: true, cancelledId: docId });
});

const amendSchema = z.object({
  reason: z.string().min(2).max(500),
  lr_number: z.string().max(120).optional().nullable(),
  transporter_name: z.string().max(160).optional().nullable(),
  extra_charges: z
    .object({
      freight: z.number().nonnegative().optional(),
      hamali: z.number().nonnegative().optional(),
      cutting: z.number().nonnegative().optional(),
      round_off: z.number().optional(),
    })
    .optional(),
  items: z
    .array(
      z.object({
        item_id: z.string().uuid(),
        qty: z.number().positive(),
        unit_rate: z.number().nonnegative(),
        gst_rate: z.number().min(0).max(100).optional(),
        godown_id: z.string().uuid().nullable().optional(),
        batch_id: z.string().uuid().nullable().optional(),
        shade_code: z.string().nullable().optional(),
        uom: z.string().min(1).optional(),
      })
    )
    .optional(),
});

// PATCH /orders/:id/amend — Owner amends a bill or DC with stock reversal/re-deduction & immutable audit log
ordersRouter.patch('/:id/amend', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  if (req.staff!.role !== 'owner') {
    res.status(403).json({ error: 'Only Owner can amend bills' });
    return;
  }
  const parsed = amendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid amend payload (reason is required)', details: parsed.error.flatten() });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId, name: actorName } = req.staff!;
  const docId = String(req.params.id);
  const body = parsed.data;

  const { data: doc, error: fetchErr } = await supabase
    .from('documents')
    .select('*, document_items(*)')
    .eq('id', docId)
    .eq('client_id', clientId)
    .maybeSingle();

  if (fetchErr || !doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  if (doc.status === 'cancelled') {
    res.status(400).json({ error: 'Cannot amend a cancelled document' });
    return;
  }

  const docBook = doc.doc_type === 'challan' || doc.book_type === 'memo' ? 'memo' : 'gst';
  const lockCheck = await checkGstPeriodLock(supabase, clientId, docBook, String(doc.created_at || ''));
  if (lockCheck.locked) {
    res.status(403).json({
      error: `GST period is locked until ${lockCheck.lockUntil}. Cannot amend locked GST bill.`,
      code: 'GST_PERIOD_LOCKED',
    });
    return;
  }

  // Guard against amending a DC already converted into a GST invoice or vice-versa
  const { data: linkedDc } = await supabase
    .from('dc_invoice_links')
    .select('id')
    .eq('client_id', clientId)
    .or(`dc_document_id.eq.${docId},invoice_document_id.eq.${docId}`)
    .limit(1);
  if (body.items && linkedDc && linkedDc.length > 0) {
    res.status(409).json({
      error: 'This document is linked to a DC→Invoice conversion. Cancel and re-issue instead of changing line items.',
      code: 'LINKED_DC_AMEND_BLOCKED',
    });
    return;
  }

  const { data: client } = await supabase.from('clients').select('template_settings').eq('id', clientId).single();
  const tpl = (client?.template_settings as Record<string, unknown> | null) || {};
  const allowNeg = tpl.allow_negative_stock === true;

  const isInterstate = Number(doc.total_igst || 0) > 0;
  let subtotalTaxable = Number(doc.subtotal_taxable || 0);
  let totalCgst = Number(doc.total_cgst || 0);
  let totalSgst = Number(doc.total_sgst || 0);
  let totalIgst = Number(doc.total_igst || 0);
  let baseTotal = subtotalTaxable + totalCgst + totalSgst + totalIgst;

  const oldItems = Array.isArray(doc.document_items)
    ? (doc.document_items as Array<{ id: string; item_id: string; batch_id: string | null; qty: number }>)
    : [];

  let updatedItemsSnapshot: unknown = oldItems;

  if (body.items && body.items.length > 0) {
    const newItemIds = body.items.map((i) => i.item_id);
    const { data: skuRows } = await supabase
      .from('client_items')
      .select('id, item_name, base_uom, gst_rate')
      .eq('client_id', clientId)
      .in('id', newItemIds);
    const skuMap = new Map((skuRows || []).map((s) => [s.id, s]));

    // Restore old batch stock if document was approved
    if (doc.status === 'approved' && (doc.doc_type === 'invoice' || doc.doc_type === 'challan')) {
      for (const oldLine of oldItems) {
        if (!oldLine.batch_id) continue;
        const { data: b } = await supabase
          .from('item_batches')
          .select('id, qty_available')
          .eq('id', oldLine.batch_id)
          .eq('client_id', clientId)
          .maybeSingle();
        if (b) {
          const restored = Math.round((Number(b.qty_available || 0) + Number(oldLine.qty || 0)) * 1000) / 1000;
          await supabase.from('item_batches').update({ qty_available: restored, updated_at: new Date().toISOString() }).eq('id', b.id);
          await supabase.from('stock_ledger').insert({
            client_id: clientId,
            item_id: oldLine.item_id,
            batch_id: b.id,
            movement_type: 'adjustment',
            qty_change: Number(oldLine.qty || 0),
            balance_after: restored,
            reference_type: 'amend_restore',
            reference_id: docId,
            note: `Amend restore: ${body.reason}`,
            created_by: staffUserId,
          });
        }
      }
    }

    subtotalTaxable = 0;
    totalCgst = 0;
    totalSgst = 0;
    totalIgst = 0;
    const newLineRows: Array<Record<string, unknown>> = [];

    for (const line of body.items) {
      const sku = skuMap.get(line.item_id);
      const gstRate = Number(line.gst_rate ?? sku?.gst_rate ?? 18);
      const taxable = Math.round(line.qty * line.unit_rate * 100) / 100;
      const tax = Math.round(((taxable * gstRate) / 100) * 100) / 100;
      const lIgst = isInterstate ? tax : 0;
      const lCgst = isInterstate ? 0 : Math.round((tax / 2) * 100) / 100;
      const lSgst = isInterstate ? 0 : Math.round((tax - lCgst) * 100) / 100;

      subtotalTaxable += taxable;
      totalCgst += lCgst;
      totalSgst += lSgst;
      totalIgst += lIgst;

      let targetBatchId = line.batch_id || null;
      let targetGodownId = line.godown_id || doc.godown_id || null;
      if (!targetBatchId) {
        const picked = await resolveBestBatchForOrder(supabase, clientId, line.item_id, targetGodownId, line.qty, line.shade_code);
        targetBatchId = picked.batchId;
        targetGodownId = picked.godownId;
      }

      if (doc.status === 'approved' && (doc.doc_type === 'invoice' || doc.doc_type === 'challan') && targetBatchId) {
        const { data: b } = await supabase
          .from('item_batches')
          .select('id, qty_available')
          .eq('id', targetBatchId)
          .eq('client_id', clientId)
          .maybeSingle();
        if (b) {
          const nextBal = Math.round((Number(b.qty_available || 0) - Number(line.qty)) * 1000) / 1000;
          if (nextBal < 0 && !allowNeg) {
            res.status(409).json({ error: `Insufficient stock for ${sku?.item_name || line.item_id} (available ${b.qty_available})` });
            return;
          }
          await supabase.from('item_batches').update({ qty_available: nextBal, updated_at: new Date().toISOString() }).eq('id', b.id);
          await supabase.from('stock_ledger').insert({
            client_id: clientId,
            item_id: line.item_id,
            batch_id: b.id,
            movement_type: 'order_deduct',
            qty_change: -Number(line.qty),
            balance_after: nextBal,
            reference_type: 'amend_deduct',
            reference_id: docId,
            note: `Amend deduct: ${body.reason}`,
            created_by: staffUserId,
          });
        }
      }

      newLineRows.push({
        client_id: clientId,
        document_id: docId,
        item_id: line.item_id,
        batch_id: targetBatchId,
        godown_id: targetGodownId,
        shade_code: line.shade_code || null,
        qty: line.qty,
        uom: line.uom || sku?.base_uom || 'Nos',
        mrp: line.unit_rate,
        discount_pct: 0,
        unit_rate: line.unit_rate,
        taxable_value: taxable,
        gst_rate: gstRate,
        cgst_amount: lCgst,
        sgst_amount: lSgst,
        igst_amount: lIgst,
        line_total: Math.round((taxable + tax) * 100) / 100,
      });
    }

    await supabase.from('document_items').delete().eq('document_id', docId).eq('client_id', clientId);
    let insNew = await supabase.from('document_items').insert(newLineRows);
    if (insNew.error && isMissingSchemaError(insNew.error)) {
      const stripped = newLineRows.map((l) => {
        const c = { ...l };
        delete c.godown_id;
        return c;
      });
      insNew = await supabase.from('document_items').insert(stripped);
    }

    baseTotal = subtotalTaxable + totalCgst + totalSgst + totalIgst;
    updatedItemsSnapshot = newLineRows;
  }

  const ec = body.extra_charges || {};
  const chargesSum =
    Math.max(0, Number(ec.freight || 0)) +
    Math.max(0, Number(ec.hamali || 0)) +
    Math.max(0, Number(ec.cutting || 0)) +
    Number(ec.round_off || 0);
  const chargeParts: string[] = [];
  if (Number(ec.freight || 0) > 0) chargeParts.push(`Freight ₹${ec.freight}`);
  if (Number(ec.hamali || 0) > 0) chargeParts.push(`Hamali ₹${ec.hamali}`);
  if (Number(ec.cutting || 0) > 0) chargeParts.push(`Cutting ₹${ec.cutting}`);
  if (Math.abs(Number(ec.round_off || 0)) >= 0.01) chargeParts.push(`Round-off ₹${ec.round_off}`);

  const docUpdate: Record<string, unknown> = {
    subtotal_taxable: Math.round(subtotalTaxable * 100) / 100,
    total_cgst: Math.round(totalCgst * 100) / 100,
    total_sgst: Math.round(totalSgst * 100) / 100,
    total_igst: Math.round(totalIgst * 100) / 100,
    total_amount: Math.round((body.extra_charges || body.items ? baseTotal + chargesSum : Number(doc.total_amount || baseTotal)) * 100) / 100,
  };
  if (body.extra_charges) {
    docUpdate.return_note = chargeParts.length > 0 ? chargeParts.join(' · ') : null;
  }
  if (body.lr_number !== undefined) docUpdate.lr_number = body.lr_number;
  if (body.transporter_name !== undefined) docUpdate.transporter_name = body.transporter_name;

  let updDoc = await supabase.from('documents').update(docUpdate).eq('id', docId).eq('client_id', clientId).select('*').single();
  if (updDoc.error && isMissingSchemaError(updDoc.error)) {
    delete docUpdate.lr_number;
    delete docUpdate.transporter_name;
    updDoc = await supabase.from('documents').update(docUpdate).eq('id', docId).eq('client_id', clientId).select('*').single();
  }

  if (updDoc.error || !updDoc.data) {
    res.status(500).json({ error: updDoc.error?.message || 'Failed to amend document' });
    return;
  }

  await writeAuditLog(supabase, {
    clientId,
    entityType: 'document',
    entityId: docId,
    action: 'amend',
    actorStaffId: staffUserId,
    actorName,
    reason: body.reason,
    beforeJson: {
      doc_number: doc.doc_number,
      subtotal_taxable: doc.subtotal_taxable,
      total_amount: doc.total_amount,
      return_note: doc.return_note,
      items: oldItems,
    },
    afterJson: {
      doc_number: updDoc.data.doc_number,
      subtotal_taxable: updDoc.data.subtotal_taxable,
      total_amount: updDoc.data.total_amount,
      return_note: updDoc.data.return_note,
      items: updatedItemsSnapshot,
    },
  });

  res.json({ ok: true, document: updDoc.data });
});

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// GET /orders/:id/print-html?format=a5|thermal — Ready-to-print A5 half-page or 80mm thermal slip
ordersRouter.get('/:id/print-html', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const supabase = getSupabaseAdmin()!;
  const { clientId } = req.staff!;
  const docId = String(req.params.id);
  const format = String(req.query.format || 'a5').toLowerCase() === 'thermal' ? 'thermal' : 'a5';

  const [{ data: client }, { data: doc }] = await Promise.all([
    supabase.from('clients').select('business_name, gstin, address, city, state, phone').eq('id', clientId).maybeSingle(),
    supabase
      .from('documents')
      .select('*, parties!documents_party_id_fkey(name, phone, gstin, address), document_items(*, client_items(item_name, hsn_code))')
      .eq('id', docId)
      .eq('client_id', clientId)
      .maybeSingle(),
  ]);

  if (!doc) {
    res.status(404).send('Document not found');
    return;
  }

  const partyObj = (Array.isArray(doc.parties) ? doc.parties[0] : doc.parties) as {
    name?: string;
    phone?: string;
    gstin?: string;
    address?: string;
  } | null;
  const items = (Array.isArray(doc.document_items) ? doc.document_items : []) as Array<{
    qty: number;
    uom: string;
    unit_rate: number;
    taxable_value: number;
    gst_rate: number;
    line_total: number;
    shade_code?: string | null;
    client_items?: { item_name?: string; hsn_code?: string } | Array<{ item_name?: string; hsn_code?: string }>;
  }>;

  const isThermal = format === 'thermal';
  const title = doc.doc_type === 'invoice' ? 'TAX INVOICE' : doc.doc_type === 'return' ? 'CREDIT NOTE' : 'DELIVERY CHALLAN';

  const rowsHtml = items
    .map((it) => {
      const ci = Array.isArray(it.client_items) ? it.client_items[0] : it.client_items;
      const disp = resolveCustomDisplayLine(ci, it.shade_code);
      const hasShade = Boolean(disp.shadeCode) && disp.shadeCode!.trim().toUpperCase() !== 'DEFAULT';
      const shadeSub = hasShade ? `<div class="muted">${escHtml(disp.shadeCode!)}</div>` : '';
      return isThermal
        ? `<div class="t-item">
            <div class="t-name">${escHtml(disp.itemName)}</div>
            ${shadeSub}
            <div class="t-row"><span>${it.qty} ${escHtml(it.uom)} × ₹${Number(it.unit_rate || 0).toFixed(2)}</span><span>₹${Number(it.line_total || 0).toFixed(2)}</span></div>
          </div>`
        : `<tr>
            <td>${escHtml(disp.itemName)}${shadeSub}${disp.hsnCode ? `<div class="muted">HSN ${escHtml(disp.hsnCode)}</div>` : ''}</td>
            <td class="r">${it.qty} ${escHtml(it.uom)}</td>
            <td class="r">₹${Number(it.unit_rate || 0).toFixed(2)}</td>
            <td class="r">${Number(it.gst_rate || 0)}%</td>
            <td class="r"><strong>₹${Number(it.line_total || 0).toFixed(2)}</strong></td>
          </tr>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escHtml(doc.doc_number || title)}</title>
<style>
  @page { size: ${isThermal ? '80mm auto' : 'A5'}; margin: ${isThermal ? '3mm' : '8mm'}; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
  body { margin: 0; padding: ${isThermal ? '8px' : '14px'}; color: #111827; font-size: ${isThermal ? '11px' : '12px'}; background: #fff; }
  .wrap { max-width: ${isThermal ? '76mm' : '148mm'}; margin: 0 auto; }
  .center { text-align: center; }
  .r { text-align: right; }
  .muted { color: #64748b; font-size: 10px; }
  h1 { font-size: ${isThermal ? '14px' : '16px'}; margin: 0 0 2px; }
  .badge { display: inline-block; border: 1px solid #111827; padding: 1px 6px; font-size: 10px; font-weight: 700; margin: 4px 0; }
  hr { border: none; border-top: 1px dashed #94a3b8; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 4px 2px; text-align: left; }
  th { font-size: 10px; text-transform: uppercase; color: #475569; }
  .t-item { padding: 3px 0; border-bottom: 1px dotted #cbd5e1; }
  .t-name { font-weight: 600; }
  .t-row { display: flex; justify-content: space-between; }
  .totals { margin-top: 8px; }
  .totals div { display: flex; justify-content: space-between; padding: 2px 0; }
  .grand { border-top: 1.5px solid #111827; margin-top: 4px; padding-top: 4px; font-size: ${isThermal ? '13px' : '14px'}; font-weight: 800; }
  .no-print { text-align: center; margin-bottom: 12px; }
  .btn { background: #111827; color: #fff; border: none; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; }
  @media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
<div class="no-print"><button class="btn" onclick="window.print()">Print (${isThermal ? '80mm Thermal' : 'A5 Half-Page'})</button></div>
<div class="wrap">
  <div class="center">
    <h1>${escHtml(client?.business_name || 'CounterSlate Business')}</h1>
    <div class="muted">${escHtml([client?.address, client?.city, client?.state].filter(Boolean).join(', '))}</div>
    ${client?.gstin ? `<div class="muted">GSTIN: ${escHtml(client.gstin)}</div>` : ''}
    ${client?.phone ? `<div class="muted">Ph: ${escHtml(client.phone)}</div>` : ''}
    <div class="badge">${title}</div>
  </div>
  <hr />
  <div style="display:flex;justify-content:space-between;gap:8px;">
    <div><strong>No:</strong> ${escHtml(doc.doc_number || 'DRAFT')}</div>
    <div><strong>Date:</strong> ${escHtml(String(doc.created_at || '').slice(0, 10))}</div>
  </div>
  <div style="margin-top:4px;"><strong>Party:</strong> ${escHtml(partyObj?.name || 'Walk-in Cash')}</div>
  ${partyObj?.gstin ? `<div class="muted">GSTIN: ${escHtml(partyObj.gstin)}</div>` : ''}
  ${partyObj?.phone ? `<div class="muted">Ph: ${escHtml(partyObj.phone)}</div>` : ''}
  <hr />
  ${isThermal
    ? rowsHtml
    : `<table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">GST</th><th class="r">Total</th></tr></thead><tbody>${rowsHtml}</tbody></table>`}
  <div class="totals">
    <div><span>Taxable</span><span>₹${Number(doc.subtotal_taxable || 0).toFixed(2)}</span></div>
    ${Number(doc.total_cgst || 0) > 0 ? `<div><span>CGST</span><span>₹${Number(doc.total_cgst).toFixed(2)}</span></div>` : ''}
    ${Number(doc.total_sgst || 0) > 0 ? `<div><span>SGST</span><span>₹${Number(doc.total_sgst).toFixed(2)}</span></div>` : ''}
    ${Number(doc.total_igst || 0) > 0 ? `<div><span>IGST</span><span>₹${Number(doc.total_igst).toFixed(2)}</span></div>` : ''}
    ${doc.return_note ? `<div class="muted"><span>${escHtml(doc.return_note)}</span></div>` : ''}
    <div class="grand"><span>TOTAL</span><span>₹${Number(doc.total_amount || 0).toFixed(2)}</span></div>
  </div>
  <hr />
  <div class="center muted">Thank you for your business! · Powered by CounterSlate</div>
</div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

const customBillSchema = z.object({
  doc_type: z.enum(['invoice', 'challan']).default('invoice'),
  party_id: z.string().uuid().nullable().optional(),
  custom_party_name: z.string().optional(),
  custom_party_phone: z.string().nullable().optional(),
  custom_party_gstin: z.string().nullable().optional(),
  custom_party_state: z.string().nullable().optional(),
  tax_inclusive: z.boolean().optional(),
  extra_charges: z
    .object({
      freight: z.number().nonnegative().optional(),
      round_off: z.number().optional(),
    })
    .optional(),
  items: z
    .array(
      z.object({
        description: z.string().min(1),
        hsn_code: z.string().nullable().optional(),
        qty: z.number().positive(),
        uom: z.string().min(1).default('pcs'),
        unit_rate: z.number().nonnegative(),
        gst_rate: z.number().min(0).max(28).default(18),
      })
    )
    .min(1),
  instant_cash: z
    .object({
      bank_account_id: z.string().uuid(),
      payment_mode: z.enum(['cash', 'upi', 'neft_rtgs', 'cheque', 'card']).default('cash'),
      reference_no: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

// POST /orders/custom — Freeform GST Bill or DC without requiring inventory items (ZERO stock deducted)
ordersRouter.post('/custom', requireStaffAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = customBillSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid custom bill data', details: parsed.error.flatten() });
    return;
  }

  const supabase = getSupabaseAdmin()!;
  const { clientId, staffUserId } = req.staff!;
  const b = parsed.data;

  const lockCheck = await checkGstPeriodLock(
    supabase,
    clientId,
    b.doc_type === 'challan' ? 'memo' : 'gst',
    new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  if (lockCheck.locked) {
    res.status(403).json({
      error: `GST period is locked until ${lockCheck.lockUntil}. Unlock in Settings → CA & GST.`,
      code: 'GST_PERIOD_LOCKED',
    });
    return;
  }

  const { data: client } = await supabase
    .from('clients')
    .select('business_name, gstin, state, city, template_settings')
    .eq('id', clientId)
    .single();
  if (!client) {
    res.status(404).json({ error: 'Client not found' });
    return;
  }

  let partyId = b.party_id || null;
  let partyRow: { id: string; name: string; phone: string | null; gstin: string | null; state: string | null; address: string | null } | null = null;
  if (partyId) {
    const { data: existingP } = await supabase
      .from('parties')
      .select('id, name, phone, gstin, state, address')
      .eq('id', partyId)
      .eq('client_id', clientId)
      .maybeSingle();
    partyRow = existingP || null;
  }

  if (!partyRow) {
    const buyerName = (b.custom_party_name || '').trim() || 'Walk-in Customer';
    const { data: byName } = await supabase
      .from('parties')
      .select('id, name, phone, gstin, state, address')
      .eq('client_id', clientId)
      .ilike('name', buyerName)
      .limit(1)
      .maybeSingle();
    if (byName) {
      partyRow = byName;
      partyId = byName.id;
    } else {
      const { data: newP, error: pErr } = await supabase
        .from('parties')
        .insert({
          client_id: clientId,
          name: buyerName,
          party_type: 'walk_in',
          phone: b.custom_party_phone?.trim() || null,
          gstin: b.custom_party_gstin?.trim().toUpperCase() || null,
          state: b.custom_party_state?.trim() || null,
          is_active: true,
        })
        .select('id, name, phone, gstin, state, address')
        .single();
      if (pErr || !newP) {
        res.status(500).json({ error: pErr?.message || 'Could not create buyer record' });
        return;
      }
      partyRow = newP;
      partyId = newP.id;
    }
  }

  let customItemId: string;
  try {
    customItemId = await getOrCreateCustomServiceItemId(supabase, clientId);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Custom billing setup failed' });
    return;
  }

  const sellerState = resolveGstStateCode(client.gstin, client.state, '');
  const buyerState = resolveGstStateCode(
    partyRow.gstin || b.custom_party_gstin,
    partyRow.state || b.custom_party_state,
    ''
  );
  const isInterstate = Boolean(sellerState && buyerState) && sellerState !== buyerState;

  let subtotalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalAmount = 0;

  const lineRows = b.items.map((it) => {
    const gstRate = b.doc_type === 'invoice' ? Number(it.gst_rate || 0) : 0;
    const gross = Number(it.qty) * Number(it.unit_rate);
    let taxable = gross;
    let tax = 0;
    if (b.tax_inclusive && gstRate > 0) {
      taxable = gross / (1 + gstRate / 100);
      tax = gross - taxable;
    } else if (gstRate > 0) {
      tax = (gross * gstRate) / 100;
    }
    const lineTotal = Math.round((taxable + tax) * 100) / 100;
    const cgst = isInterstate ? 0 : Math.round((tax / 2) * 100) / 100;
    const sgst = isInterstate ? 0 : Math.round((tax - cgst) * 100) / 100;
    const igst = isInterstate ? Math.round(tax * 100) / 100 : 0;

    subtotalTaxable += taxable;
    totalCgst += cgst;
    totalSgst += sgst;
    totalIgst += igst;
    totalAmount += lineTotal;

    return {
      client_id: clientId,
      item_id: customItemId,
      batch_id: null,
      shade_code: `${it.description.trim()}||${(it.hsn_code || '').trim()}`,
      qty: Number(it.qty),
      uom: it.uom.trim() || 'pcs',
      mrp: Number(it.unit_rate),
      discount_pct: 0,
      unit_rate: Number(it.unit_rate),
      taxable_value: Math.round(taxable * 100) / 100,
      gst_rate: gstRate,
      cgst_amount: cgst,
      sgst_amount: sgst,
      igst_amount: igst,
      line_total: lineTotal,
    };
  });

  const freight = Math.max(0, Number(b.extra_charges?.freight || 0));
  const roundOff = Number(b.extra_charges?.round_off || 0);
  const finalTotal = Math.round((totalAmount + freight + roundOff) * 100) / 100;
  const noteParts = ['Custom Bill (No Stock Deducted)'];
  if (freight > 0) noteParts.push(`Freight ₹${freight}`);
  if (Math.abs(roundOff) >= 0.01) noteParts.push(`Round-off ₹${roundOff}`);

  const { data: doc, error: docErr } = await supabase
    .from('documents')
    .insert({
      client_id: clientId,
      doc_type: b.doc_type,
      book_type: b.doc_type === 'challan' ? 'memo' : 'gst',
      status: 'draft',
      party_id: partyId,
      idempotency_key: crypto.randomUUID(),
      subtotal_taxable: Math.round(subtotalTaxable * 100) / 100,
      total_cgst: Math.round(totalCgst * 100) / 100,
      total_sgst: Math.round(totalSgst * 100) / 100,
      total_igst: Math.round(totalIgst * 100) / 100,
      total_amount: finalTotal,
      return_note: noteParts.join(' · '),
      created_by: staffUserId,
    })
    .select('*')
    .single();

  if (docErr || !doc) {
    res.status(500).json({ error: docErr?.message || 'Failed to create custom bill' });
    return;
  }

  const { error: lineErr } = await supabase
    .from('document_items')
    .insert(lineRows.map((l) => ({ ...l, document_id: doc.id })));
  if (lineErr) {
    await supabase.from('documents').delete().eq('id', doc.id).eq('client_id', clientId);
    res.status(500).json({ error: lineErr.message });
    return;
  }

  // Approve & assign sequential INV/DC number (deduct_stock_atomic skips __CUSTOM__ service item)
  const { data: rpcRes, error: rpcErr } = await supabase.rpc('deduct_stock_atomic', {
    p_client_id: clientId,
    p_document_id: doc.id,
    p_staff_user_id: staffUserId,
  });
  if (rpcErr) {
    await supabase.from('documents').delete().eq('id', doc.id).eq('client_id', clientId);
    res.status(409).json({ error: rpcErr.message });
    return;
  }

  const docNumber = ((rpcRes as Record<string, unknown> | null)?.doc_number as string | null) || null;
  const tpl = (client.template_settings as Record<string, unknown> | null) || null;
  const [logoBuffer, signatureBuffer] = await Promise.all([
    downloadCachedAsset(supabase, tpl?.logo_path),
    downloadCachedAsset(supabase, tpl?.signature_path),
  ]);

  const pdfBuffer = await generateDocumentPdfBuffer({
    docType: b.doc_type,
    docNumber: docNumber || 'DRAFT',
    docDate: String(doc.created_at).slice(0, 10),
    businessName: client.business_name || 'Distributor',
    businessGstin: client.gstin,
    businessCity: client.city,
    partyName: partyRow.name,
    partyPhone: partyRow.phone,
    partyGstin: partyRow.gstin || b.custom_party_gstin || null,
    partyAddress: partyRow.address,
    templateSettings: tpl,
    logoBuffer,
    signatureBuffer,
    items: lineRows.map((l) => {
      const disp = resolveCustomDisplayLine({ item_name: '__CUSTOM__' }, l.shade_code);
      return {
        itemName: disp.itemName,
        hsnCode: disp.hsnCode,
        shadeCode: null,
        qty: l.qty,
        uom: l.uom,
        mrp: l.mrp,
        discountPct: 0,
        unitRate: l.unit_rate,
        gstRate: l.gst_rate,
        lineTotal: l.line_total,
      };
    }),
    subtotalTaxable: Math.round(subtotalTaxable * 100) / 100,
    totalCgst: Math.round(totalCgst * 100) / 100,
    totalSgst: Math.round(totalSgst * 100) / 100,
    totalIgst: Math.round(totalIgst * 100) / 100,
    totalAmount: finalTotal,
  });

  const storagePath = `${clientId}/${doc.id}.pdf`;
  const { error: uploadErr } = await supabase.storage
    .from('documents')
    .upload(storagePath, pdfBuffer, { contentType: 'application/pdf', upsert: true });
  let signedPdfUrl: string | null = null;
  if (!uploadErr) {
    await supabase.from('documents').update({ pdf_path: storagePath }).eq('id', doc.id);
    const { data: signed } = await supabase.storage
      .from('documents')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
    signedPdfUrl = signed?.signedUrl || null;
  }

  let instantCashVoucher: Record<string, unknown> | null = null;
  if (b.instant_cash && finalTotal > 0) {
    const { data: vchData } = await supabase.rpc('record_voucher_atomic', {
      p_client_id: clientId,
      p_voucher_type: 'receipt',
      p_book_type: b.doc_type === 'challan' ? 'memo' : 'gst',
      p_voucher_date: new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10),
      p_party_id: partyId,
      p_bank_account_id: b.instant_cash.bank_account_id,
      p_contra_to_account_id: null,
      p_payment_mode: b.instant_cash.payment_mode,
      p_reference_no: b.instant_cash.reference_no || null,
      p_expense_category: null,
      p_amount: finalTotal,
      p_narration: `Instant counter payment for ${docNumber || 'custom bill'}`,
      p_idempotency_key: crypto.randomUUID(),
      p_created_by: staffUserId,
      p_pending_handover: false,
      p_allocations: [{ document_id: doc.id, amount: finalTotal }],
    });
    if (vchData) instantCashVoucher = vchData as Record<string, unknown>;
  }

  res.status(201).json({
    ok: true,
    document: doc,
    doc_number: docNumber,
    pdf_url: signedPdfUrl,
    instant_cash_voucher: instantCashVoucher,
  });
});
