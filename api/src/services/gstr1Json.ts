import { resolveGstStateCode } from './einvoiceJson';

function r2(n: number): number {
  return Math.round(Number(n || 0) * 100) / 100;
}

function fmtDdmmyyyy(dateStr: string): string {
  const iso = String(dateStr || '').slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export interface Gstr1JsonDocItem {
  hsn_code?: string | null;
  uom?: string | null;
  qty: number;
  taxable_value: number;
  gst_rate: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  line_total: number;
}

export interface Gstr1JsonDoc {
  doc_number: string;
  doc_type: 'invoice' | 'return';
  created_at: string;
  party_gstin?: string | null;
  party_state?: string | null;
  total_amount: number;
  items: Gstr1JsonDocItem[];
}

/**
 * Generates official GST Portal Offline Tool compatible GSTR-1 JSON structure
 * covering B2B, B2CS, CDNR (Credit Notes), and HSN summary.
 */
export function buildGstr1PortalJson(params: {
  sellerGstin: string;
  sellerState?: string | null;
  filingPeriod: string; // MMYYYY e.g. '122026'
  docs: Gstr1JsonDoc[];
}) {
  const sellerGstin = String(params.sellerGstin || '').trim().toUpperCase();
  const sellerPos = resolveGstStateCode(sellerGstin, params.sellerState || '', '27') || '27';

  const b2bByGstin = new Map<string, Array<Record<string, unknown>>>();
  const b2csMap = new Map<
    string,
    { sply_ty: 'INTRA' | 'INTER'; pos: string; rt: number; txval: number; iamt: number; camt: number; samt: number }
  >();
  const cdnrByGstin = new Map<string, Array<Record<string, unknown>>>();
  const hsnMap = new Map<
    string,
    { hsn_sc: string; uqc: string; qty: number; val: number; txval: number; rt: number; iamt: number; camt: number; samt: number }
  >();

  for (const doc of params.docs) {
    const ctin = String(doc.party_gstin || '').trim().toUpperCase();
    const pos = resolveGstStateCode(ctin, doc.party_state || '', sellerPos) || sellerPos;
    const isInter = pos !== sellerPos;
    const dt = fmtDdmmyyyy(doc.created_at);

    // Group document items by GST rate for official portal format
    const rateGroups = new Map<number, { txval: number; iamt: number; camt: number; samt: number }>();
    const sign = doc.doc_type === 'return' ? -1 : 1;

    for (const item of doc.items || []) {
      const rt = Number(item.gst_rate || 0);
      const rg = rateGroups.get(rt) || { txval: 0, iamt: 0, camt: 0, samt: 0 };
      rg.txval += Number(item.taxable_value || 0);
      rg.iamt += Number(item.igst_amount || 0);
      rg.camt += Number(item.cgst_amount || 0);
      rg.samt += Number(item.sgst_amount || 0);
      rateGroups.set(rt, rg);

      const hsn = String(item.hsn_code || '0000').trim() || '0000';
      const uqc = String(item.uom || 'NOS').trim().toUpperCase().slice(0, 8) || 'NOS';
      const hKey = `${hsn}|${uqc}|${rt}`;
      const h = hsnMap.get(hKey) || { hsn_sc: hsn, uqc, qty: 0, val: 0, txval: 0, rt, iamt: 0, camt: 0, samt: 0 };
      h.qty += sign * Number(item.qty || 0);
      h.val += sign * Number(item.line_total || 0);
      h.txval += sign * Number(item.taxable_value || 0);
      h.iamt += sign * Number(item.igst_amount || 0);
      h.camt += sign * Number(item.cgst_amount || 0);
      h.samt += sign * Number(item.sgst_amount || 0);
      hsnMap.set(hKey, h);
    }

    const itms = Array.from(rateGroups.entries()).map(([rt, g], idx) => ({
      num: (idx + 1) * 100 + Math.round(rt),
      itm_det: {
        txval: r2(g.txval),
        rt: r2(rt),
        ...(isInter
          ? { iamt: r2(g.iamt), csamt: 0 }
          : { camt: r2(g.camt), samt: r2(g.samt), csamt: 0 }),
      },
    }));

    if (doc.doc_type === 'return') {
      if (ctin) {
        const list = cdnrByGstin.get(ctin) || [];
        list.push({
          ntty: 'C',
          nt_num: doc.doc_number,
          nt_dt: dt,
          val: r2(doc.total_amount),
          pos,
          rchrg: 'N',
          inv_typ: 'R',
          itms,
        });
        cdnrByGstin.set(ctin, list);
      }
    } else if (ctin) {
      const list = b2bByGstin.get(ctin) || [];
      list.push({
        inum: doc.doc_number,
        idt: dt,
        val: r2(doc.total_amount),
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms,
      });
      b2bByGstin.set(ctin, list);
    } else {
      for (const [rt, g] of rateGroups.entries()) {
        const bKey = `${pos}|${rt}`;
        const b = b2csMap.get(bKey) || {
          sply_ty: isInter ? 'INTER' : 'INTRA',
          pos,
          rt: r2(rt),
          txval: 0,
          iamt: 0,
          camt: 0,
          samt: 0,
        };
        b.txval += g.txval;
        b.iamt += g.iamt;
        b.camt += g.camt;
        b.samt += g.samt;
        b2csMap.set(bKey, b);
      }
    }
  }

  return {
    gstin: sellerGstin,
    fp: params.filingPeriod,
    version: 'GST3.1.2',
    hash: 'hash',
    b2b: Array.from(b2bByGstin.entries()).map(([ctin, inv]) => ({ ctin, inv })),
    b2cs: Array.from(b2csMap.values()).map((b) => ({
      sply_ty: b.sply_ty,
      rt: b.rt,
      typ: 'OE',
      pos: b.pos,
      txval: r2(b.txval),
      iamt: r2(b.iamt),
      camt: r2(b.camt),
      samt: r2(b.samt),
      csamt: 0,
    })),
    cdnr: Array.from(cdnrByGstin.entries()).map(([ctin, nt]) => ({ ctin, nt })),
    hsn: {
      data: Array.from(hsnMap.values()).map((h, idx) => ({
        num: idx + 1,
        hsn_sc: h.hsn_sc,
        uqc: h.uqc,
        qty: r2(h.qty),
        val: r2(h.val),
        txval: r2(h.txval),
        rt: r2(h.rt),
        iamt: r2(h.iamt),
        camt: r2(h.camt),
        samt: r2(h.samt),
        csamt: 0,
      })),
    },
  };
}
