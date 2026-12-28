'use client';

import { useState } from 'react';
import { Upload, Download, CheckCircle2, FileSpreadsheet } from 'lucide-react';
import { getSupabaseBrowser } from '@/lib/supabase';
import { getApiBaseUrl } from '@/lib/api';
import { useToast } from '@/components/ui/ToastContext';

interface ImportPreview {
  dryRun: boolean;
  kind: 'items' | 'parties';
  totalParsed: number;
  duplicateCount: number;
  readyCount: number;
  importedCount?: number;
  sample: Array<Record<string, unknown>>;
}

export function BulkImportCard() {
  const { showToast } = useToast();
  const [kind, setKind] = useState<'items' | 'parties'>('items');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const runImport = async (dryRun: boolean) => {
    if (!file) {
      showToast('Select a CSV, Excel (.xlsx), or Tally XML file first', 'warning');
      return;
    }
    const supabase = getSupabaseBrowser();
    const { data: sess } = (await supabase?.auth.getSession()) || { data: { session: null } };
    const token = sess.session?.access_token;
    if (!token) {
      showToast('Session expired — sign in again', 'error');
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);
      fd.append('dry_run', dryRun ? 'true' : 'false');

      const res = await fetch(`${getApiBaseUrl()}/ops/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const json = (await res.json()) as ImportPreview & { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Import failed');
      }
      setPreview(json);
      if (!dryRun) {
        showToast(
          `Imported ${json.importedCount ?? 0} ${kind === 'items' ? 'items & stock' : 'parties & opening balances'}!`,
          'success'
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadSample = () => {
    const csv =
      kind === 'items'
        ? [
            'Item Name,Brand,Category,HSN Code,GST %,MRP,Unit,Opening Qty,Shade',
            '"Kajaria 2x2 Ivory",Kajaria,tiles,6907,18,1450,Box,45,B4',
            '"CenturyPly 18mm Marine",CenturyPly,plywood,4412,18,2850,Sheet,20,STD',
          ].join('\n')
        : [
            'Party Name,Type,Phone,GSTIN,State,City,Address,Opening Balance,Credit Limit,Credit Days',
            '"Sharma Interiors",dealer,9822012345,27AAECS1234F1Z5,Maharashtra,Nagpur,"Sitabuldi Main Rd",45000,200000,30',
            '"Ar. Rohit Deshmukh",architect,9823098765,,Maharashtra,Pune,"Baner Rd",0,0,0',
          ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = kind === 'items' ? 'counterslate-sample-items.csv' : 'counterslate-sample-parties.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div id="bulk-import" className="rounded-3xl border border-[#E7E4DC] bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#111827]">
            <FileSpreadsheet className="h-4 w-4 text-[#C85A32]" />
            Import from Tally, Miracle, Busy or Excel
          </h3>
          <p className="mt-0.5 text-xs text-[#5C6470]">
            Upload <strong>.xlsx</strong>, <strong>.csv</strong>, or <strong>Tally Master .xml</strong> to bulk-load Items + Opening Stock or Parties + Opening Ledger Balances.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadSample}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-slate-100"
        >
          <Download className="h-3.5 w-3.5" /> Sample CSV
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            setKind('items');
            setPreview(null);
          }}
          className={`rounded-xl border py-2 text-xs font-bold transition ${
            kind === 'items' ? 'border-[#111827] bg-[#111827] text-white' : 'border-[#E7E4DC] bg-white text-[#5C6470]'
          }`}
        >
          1. Inventory &amp; Opening Stock
        </button>
        <button
          type="button"
          onClick={() => {
            setKind('parties');
            setPreview(null);
          }}
          className={`rounded-xl border py-2 text-xs font-bold transition ${
            kind === 'parties' ? 'border-[#111827] bg-[#111827] text-white' : 'border-[#E7E4DC] bg-white text-[#5C6470]'
          }`}
        >
          2. Parties &amp; Opening Balances
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-[#D8D3C8] bg-[#FAF9F6] p-4">
        <input
          type="file"
          accept=".csv,.xlsx,.xml"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null);
            setPreview(null);
          }}
          className="min-w-0 flex-1 text-xs text-[#5C6470]"
        />
        <button
          type="button"
          disabled={busy || !file}
          onClick={() => void runImport(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#111827] bg-white px-4 py-2 text-xs font-bold text-[#111827] disabled:opacity-40"
        >
          <Upload className="h-3.5 w-3.5" />
          {busy ? 'Reading…' : 'Preview File'}
        </button>
      </div>

      {preview && (
        <div className="rounded-2xl border border-[#E7E4DC] bg-[#FAF9F6] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#111827]">
              Found {preview.totalParsed} rows · {preview.duplicateCount} already exist ·{' '}
              <span className="text-emerald-700">{preview.readyCount} ready to import</span>
            </span>
            {preview.dryRun && preview.readyCount > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runImport(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#C85A32] px-4 py-2 text-xs font-bold text-white"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {busy ? 'Importing…' : `Import ${preview.readyCount} Now`}
              </button>
            )}
          </div>

          {!preview.dryRun && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              Imported {preview.importedCount ?? 0} records cleanly!
            </div>
          )}

          {preview.sample.length > 0 && (
            <div className="max-h-44 overflow-auto rounded-xl border border-[#E7E4DC] bg-white">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-[#E7E4DC] bg-[#FAF9F6] text-[#5C6470]">
                  <tr>
                    <th className="px-3 py-1.5">Name</th>
                    <th className="px-3 py-1.5">{preview.kind === 'items' ? 'MRP / Unit' : 'GSTIN / State'}</th>
                    <th className="px-3 py-1.5 text-right">{preview.kind === 'items' ? 'Opening Qty' : 'Opening Bal ₹'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EDE6]">
                  {preview.sample.map((row, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1.5 font-semibold text-[#111827]">
                        {String(row.item_name || row.name || '')}
                      </td>
                      <td className="px-3 py-1.5 text-[#5C6470]">
                        {preview.kind === 'items'
                          ? `${row.mrp ? `₹${row.mrp}` : '—'} · ${row.base_uom || 'Nos'}`
                          : `${row.gstin || 'No GSTIN'} · ${row.state || '—'}`}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-[#111827]">
                        {preview.kind === 'items'
                          ? `${row.opening_qty ?? 0}`
                          : `₹${Number(row.opening_balance ?? 0).toLocaleString('en-IN')}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
