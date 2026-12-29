'use client';

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface OfflineSlipOptions {
  businessName: string;
  partyName: string;
  docType: 'challan' | 'invoice';
  localRef: string;
  items: Array<{ name: string; qty: number; uom: string; rate?: number; total?: number }>;
  totalAmount?: number;
  format?: 'a5' | 'thermal';
}

export function openOfflinePrintSlip(opts: OfflineSlipOptions): void {
  if (typeof window === 'undefined') return;
  const isThermal = opts.format === 'thermal';
  const title = opts.docType === 'invoice' ? 'PROVISIONAL BILL' : 'PROVISIONAL DC';
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

  const rowsHtml = opts.items
    .map((it) =>
      isThermal
        ? `<div class="t-item">
            <div class="t-name">${esc(it.name)}</div>
            <div class="t-row"><span>${it.qty} ${esc(it.uom)}${it.rate ? ` × ₹${it.rate.toFixed(2)}` : ''}</span><span>${it.total ? `₹${it.total.toFixed(2)}` : ''}</span></div>
          </div>`
        : `<tr>
            <td>${esc(it.name)}</td>
            <td class="r">${it.qty} ${esc(it.uom)}</td>
            <td class="r">${it.rate ? `₹${it.rate.toFixed(2)}` : '—'}</td>
            <td class="r"><strong>${it.total ? `₹${it.total.toFixed(2)}` : '—'}</strong></td>
          </tr>`
    )
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(opts.localRef)} — Offline Slip</title>
<style>
  @page { size: ${isThermal ? '80mm auto' : 'A5'}; margin: ${isThermal ? '3mm' : '8mm'}; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
  body { margin: 0; padding: ${isThermal ? '8px' : '14px'}; color: #111827; font-size: ${isThermal ? '11px' : '12px'}; background: #fff; }
  .wrap { max-width: ${isThermal ? '76mm' : '148mm'}; margin: 0 auto; }
  .center { text-align: center; }
  .r { text-align: right; }
  .muted { color: #64748b; font-size: 10px; }
  h1 { font-size: ${isThermal ? '14px' : '16px'}; margin: 0 0 2px; }
  .warn { border: 1.5px dashed #B45309; background: #FFFBEB; color: #92400E; padding: 4px 8px; font-size: 10px; font-weight: 700; margin: 6px 0; text-align: center; }
  hr { border: none; border-top: 1px dashed #94a3b8; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 4px 2px; text-align: left; }
  .t-item { padding: 3px 0; border-bottom: 1px dotted #cbd5e1; }
  .t-name { font-weight: 600; }
  .t-row { display: flex; justify-content: space-between; }
  .grand { border-top: 1.5px solid #111827; margin-top: 8px; padding-top: 6px; display: flex; justify-content: space-between; font-size: 14px; font-weight: 800; }
  .no-print { text-align: center; margin-bottom: 12px; }
  .btn { background: #111827; color: #fff; border: none; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; }
  @media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
<div class="no-print"><button class="btn" onclick="window.print()">Print (${isThermal ? '80mm Thermal' : 'A5 Half-Page'})</button></div>
<div class="wrap">
  <div class="center">
    <h1>${esc(opts.businessName)}</h1>
    <div class="warn">${title} · OFFLINE SLIP (PENDING SYNC)</div>
  </div>
  <div style="display:flex;justify-content:space-between;gap:8px;margin-top:6px;">
    <div><strong>Ref:</strong> ${esc(opts.localRef)}</div>
    <div><strong>Date:</strong> ${esc(nowStr)}</div>
  </div>
  <div style="margin-top:4px;"><strong>Party:</strong> ${esc(opts.partyName)}</div>
  <hr />
  ${isThermal ? rowsHtml : `<table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Total</th></tr></thead><tbody>${rowsHtml}</tbody></table>`}
  ${opts.totalAmount && opts.totalAmount > 0 ? `<div class="grand"><span>EST. TOTAL</span><span>₹${opts.totalAmount.toFixed(2)}</span></div>` : ''}
  <hr />
  <div class="center muted">Official GST invoice number will be assigned automatically once internet reconnects.</div>
</div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
