import ExcelJS from 'exceljs';

export interface ImportedItemRow {
  item_name: string;
  brand: string | null;
  category: string;
  hsn_code: string | null;
  gst_rate: number;
  mrp: number | null;
  base_uom: string;
  shade_code: string;
  opening_qty: number;
  tally_item_name: string;
}

export interface ImportedPartyRow {
  name: string;
  party_type: 'dealer' | 'contractor' | 'walk_in' | 'architect' | 'carpenter';
  phone: string | null;
  gstin: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
  opening_balance: number;
  credit_limit: number | null;
  credit_days: number | null;
}

function normHeader(s: unknown): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const raw = String(val ?? '').replace(/,/g, '').trim();
  const match = raw.match(/-?\d+(\.\d+)?/);
  if (!match) return fallback;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : fallback;
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

async function parseTabularBuffer(buffer: Buffer, filename: string): Promise<Array<Record<string, unknown>>> {
  const lower = filename.toLowerCase();
  let grid: string[][] = [];

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    grid = parseCsvRows(buffer.toString('utf8'));
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    ws.eachRow((r) => {
      const vals = (r.values as unknown[]).slice(1).map((v) => {
        if (v && typeof v === 'object' && 'text' in (v as Record<string, unknown>)) {
          return String((v as { text?: unknown }).text ?? '').trim();
        }
        if (v && typeof v === 'object' && 'result' in (v as Record<string, unknown>)) {
          return String((v as { result?: unknown }).result ?? '').trim();
        }
        return String(v ?? '').trim();
      });
      if (vals.some((c) => c !== '')) grid.push(vals);
    });
  }

  if (grid.length < 2) return [];

  // Find header row in first 5 rows (Miracle/Busy exports sometimes have 1-2 title rows at top)
  let headerIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(5, grid.length - 1); i++) {
    const nonEmpty = grid[i].filter((c) => c !== '').length;
    if (nonEmpty > bestScore) {
      bestScore = nonEmpty;
      headerIdx = i;
    }
  }

  const headers = grid[headerIdx].map(normHeader);
  const out: Array<Record<string, unknown>> = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const row = grid[i];
    if (!row.some((c) => c !== '')) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, col) => {
      if (h) obj[h] = row[col] ?? '';
    });
    out.push(obj);
  }
  return out;
}

function pick(row: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    if (row[k] !== undefined && String(row[k]).trim() !== '') {
      return String(row[k]).trim();
    }
  }
  for (const [col, val] of Object.entries(row)) {
    if (keys.some((k) => col.includes(k)) && String(val ?? '').trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? decodeXml(m[1]) : '';
}

function parseTallyItemsXml(xmlText: string): ImportedItemRow[] {
  const matches = xmlText.match(/<STOCKITEM\b[^>]*>[\s\S]*?<\/STOCKITEM>/gi) || [];
  const items: ImportedItemRow[] = [];
  for (const block of matches) {
    const attrName = block.match(/<STOCKITEM[^>]*\bNAME="([^"]+)"/i)?.[1] || '';
    const name = decodeXml(attrName || extractTag(block, 'NAME'));
    if (!name) continue;
    const parent = extractTag(block, 'PARENT') || 'general';
    const uom = extractTag(block, 'BASEUNITS') || 'Nos';
    const hsn = extractTag(block, 'HSNCODE') || null;
    const rateStr = extractTag(block, 'RATE');
    const gstStr = extractTag(block, 'GSTRATE') || extractTag(block, 'IGSTRATE');
    const qtyStr = extractTag(block, 'OPENINGBALANCE');
    const mrpVal = rateStr ? parseNum(rateStr, 0) : 0;

    items.push({
      item_name: name,
      brand: null,
      category: parent.toLowerCase(),
      hsn_code: hsn,
      gst_rate: gstStr ? parseNum(gstStr, 18) : 18,
      mrp: mrpVal > 0 ? mrpVal : null,
      base_uom: uom,
      shade_code: 'STD',
      opening_qty: Math.max(0, parseNum(qtyStr, 0)),
      tally_item_name: name,
    });
  }
  return items;
}

function parseTallyPartiesXml(xmlText: string): ImportedPartyRow[] {
  const matches = xmlText.match(/<LEDGER\b[^>]*>[\s\S]*?<\/LEDGER>/gi) || [];
  const parties: ImportedPartyRow[] = [];
  for (const block of matches) {
    const attrName = block.match(/<LEDGER[^>]*\bNAME="([^"]+)"/i)?.[1] || '';
    const name = decodeXml(attrName || extractTag(block, 'NAME'));
    if (!name) continue;
    const parent = (extractTag(block, 'PARENT') || '').toLowerCase();
    // Skip non-party internal Tally ledgers if parent is clearly bank/cash/tax/sales/purchase
    if (
      parent &&
      !parent.includes('debtor') &&
      !parent.includes('creditor') &&
      !parent.includes('customer') &&
      !parent.includes('supplier') &&
      !parent.includes('party') &&
      !parent.includes('sundry')
    ) {
      continue;
    }

    const gstin = extractTag(block, 'PARTYGSTIN') || extractTag(block, 'GSTREGISTRATIONNUMBER') || null;
    const state = extractTag(block, 'LEDSTATENAME') || extractTag(block, 'STATENAME') || null;
    const phone = extractTag(block, 'LEDGERMOBILE') || extractTag(block, 'LEDGERPHONE') || null;
    const address = extractTag(block, 'ADDRESS') || null;
    const rawBal = extractTag(block, 'OPENINGBALANCE');
    // In Tally XML, Dr (receivable) is negative or positive depending on export; store absolute magnitude for creditors/debtors cleanly
    let ob = parseNum(rawBal, 0);
    if (parent.includes('debtor') && ob < 0) ob = Math.abs(ob);

    parties.push({
      name,
      party_type: 'dealer',
      phone: phone ? phone.replace(/\D/g, '').slice(-10) || null : null,
      gstin: gstin ? gstin.toUpperCase() : null,
      state,
      city: null,
      address,
      opening_balance: Math.round(ob * 100) / 100,
      credit_limit: null,
      credit_days: null,
    });
  }
  return parties;
}

export async function parseBulkItemsFile(buffer: Buffer, filename: string): Promise<ImportedItemRow[]> {
  if (filename.toLowerCase().endsWith('.xml')) {
    return parseTallyItemsXml(buffer.toString('utf8'));
  }

  const rows = await parseTabularBuffer(buffer, filename);
  const out: ImportedItemRow[] = [];
  for (const r of rows) {
    const itemName = pick(r, ['item name', 'product name', 'stock item', 'item', 'product', 'particulars', 'name']);
    if (!itemName) continue;
    const brand = pick(r, ['brand', 'company', 'make', 'manufacturer']) || null;
    const category = (pick(r, ['category', 'group', 'parent', 'item group']) || 'general').toLowerCase();
    const hsn = pick(r, ['hsn code', 'hsn sac', 'hsn']) || null;
    const gstStr = pick(r, ['gst rate', 'gst', 'tax rate', 'tax']);
    const mrpStr = pick(r, ['mrp', 'sale rate', 'selling price', 'sales price', 'rate', 'price']);
    const uom = pick(r, ['base uom', 'uom', 'unit', 'units', 'base unit']) || 'Nos';
    const shade = pick(r, ['shade code', 'shade', 'batch', 'lot']) || 'STD';
    const qtyStr = pick(r, ['opening qty', 'opening stock', 'opening balance', 'qty', 'quantity', 'stock', 'closing stock']);

    const mrpVal = mrpStr ? parseNum(mrpStr, 0) : 0;
    out.push({
      item_name: itemName,
      brand,
      category,
      hsn_code: hsn,
      gst_rate: gstStr ? parseNum(gstStr, 18) : 18,
      mrp: mrpVal > 0 ? mrpVal : null,
      base_uom: uom,
      shade_code: shade,
      opening_qty: Math.max(0, parseNum(qtyStr, 0)),
      tally_item_name: itemName,
    });
  }
  return out;
}

export async function parseBulkPartiesFile(buffer: Buffer, filename: string): Promise<ImportedPartyRow[]> {
  if (filename.toLowerCase().endsWith('.xml')) {
    return parseTallyPartiesXml(buffer.toString('utf8'));
  }

  const rows = await parseTabularBuffer(buffer, filename);
  const out: ImportedPartyRow[] = [];
  for (const r of rows) {
    const name = pick(r, ['party name', 'account name', 'ledger name', 'customer name', 'supplier name', 'party', 'account', 'ledger', 'name']);
    if (!name) continue;
    const rawType = pick(r, ['party type', 'type', 'group', 'category']).toLowerCase();
    const partyType: ImportedPartyRow['party_type'] = rawType.includes('arch')
      ? 'architect'
      : rawType.includes('contract')
        ? 'contractor'
        : rawType.includes('carp')
          ? 'carpenter'
          : rawType.includes('walk')
            ? 'walk_in'
            : 'dealer';

    const phone = pick(r, ['phone', 'mobile', 'contact', 'whatsapp']).replace(/\D/g, '').slice(-10) || null;
    const gstin = pick(r, ['gstin', 'gst no', 'gst number', 'gstin uin']).toUpperCase() || null;
    const state = pick(r, ['state', 'state name']) || null;
    const city = pick(r, ['city', 'place', 'town']) || null;
    const address = pick(r, ['address', 'billing address']) || null;
    const obStr = pick(r, ['opening balance', 'opening bal', 'opening', 'balance']);
    const limitStr = pick(r, ['credit limit', 'limit']);
    const daysStr = pick(r, ['credit days', 'days']);

    out.push({
      name,
      party_type: partyType,
      phone,
      gstin,
      state,
      city,
      address,
      opening_balance: Math.round(parseNum(obStr, 0) * 100) / 100,
      credit_limit: limitStr ? parseNum(limitStr, 0) : null,
      credit_days: daysStr ? Math.round(parseNum(daysStr, 0)) : null,
    });
  }
  return out;
}
