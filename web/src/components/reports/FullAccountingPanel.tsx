'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiDownloadFile, apiFetch } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { useToast } from '@/components/ui/ToastContext';
import { Building2, Download, Plus, Trash2, Scale, FileSpreadsheet } from 'lucide-react';

interface BalanceSheetLine {
  label: string;
  group: string;
  amount: number;
}

interface BalanceSheetData {
  fy: string;
  start: string;
  end: string;
  closingStock: number;
  netProfit: number;
  salesTaxable: number;
  purchaseTaxable: number;
  expenses: number;
  assets: BalanceSheetLine[];
  liabilities: BalanceSheetLine[];
  totalAssets: number;
  totalLiabilities: number;
  difference: number;
}

interface CustomLedgerRow {
  id: string;
  name: string;
  group: string;
  balance: number;
  dr_cr: 'Dr' | 'Cr';
  note?: string | null;
}

interface RcmTdsRow {
  id: string;
  entry_type: 'rcm' | 'tds';
  date: string;
  party_name: string;
  pan_or_gstin?: string | null;
  section: string;
  taxable_amount: number;
  rate_pct: number;
  tax_amount: number;
}

const FY_OPTIONS = ['2025-26', '2026-27', '2027-28'];
const LEDGER_GROUPS = [
  'Capital Account',
  'Loans (Liability)',
  'Fixed Assets',
  'Investments',
  'Current Assets',
  'Current Liabilities',
  'Duties & Taxes',
];

export function FullAccountingPanel() {
  const { showToast } = useToast();
  const [fy, setFy] = useState('2026-27');
  const [bs, setBs] = useState<BalanceSheetData | null>(null);
  const [ledgers, setLedgers] = useState<CustomLedgerRow[]>([]);
  const [rcmTds, setRcmTds] = useState<RcmTdsRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Add custom ledger state
  const [ledgerName, setLedgerName] = useState('');
  const [ledgerGroup, setLedgerGroup] = useState('Capital Account');
  const [ledgerBal, setLedgerBal] = useState('');
  const [ledgerDrCr, setLedgerDrCr] = useState<'Dr' | 'Cr'>('Cr');

  // Add RCM/TDS state
  const [rtType, setRtType] = useState<'rcm' | 'tds'>('rcm');
  const [rtParty, setRtParty] = useState('');
  const [rtSection, setRtSection] = useState('GTA 5% RCM');
  const [rtTaxable, setRtTaxable] = useState('');
  const [rtRate, setRtRate] = useState('5');

  const loadAll = useCallback(async (activeFy: string) => {
    setLoading(true);
    await Promise.all([
      apiFetch<{ ok: boolean } & BalanceSheetData>(`/ops/reports/balance-sheet?fy=${activeFy}`)
        .then((res) => setBs(res))
        .catch(() => {}),
      apiFetch<{ ok: boolean; ledgers: CustomLedgerRow[] }>('/ops/ledgers')
        .then((res) => setLedgers(res.ledgers || []))
        .catch(() => {}),
      apiFetch<{ ok: boolean; entries: RcmTdsRow[] }>('/ops/rcm-tds')
        .then((res) => setRcmTds(res.entries || []))
        .catch(() => {}),
    ]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAll(fy);
  }, [fy, loadAll]);

  const handleDownloadGstr1Json = async () => {
    if (!bs) return;
    try {
      await apiDownloadFile(
        `/exports/gstr1?format=json&from=${bs.start}&to=${bs.end}`,
        `gstr1-portal-${bs.fy}.json`
      );
      showToast('Official GSTR-1 Portal JSON downloaded', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'GSTR-1 JSON export failed', 'error');
    }
  };

  const handleAddLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerName.trim() || !ledgerBal) return;
    try {
      await apiFetch('/ops/ledgers', {
        method: 'POST',
        body: JSON.stringify({
          name: ledgerName.trim(),
          group: ledgerGroup,
          balance: Number(ledgerBal),
          dr_cr: ledgerDrCr,
        }),
      });
      setLedgerName('');
      setLedgerBal('');
      showToast('Ledger added to Balance Sheet', 'success');
      void loadAll(fy);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add ledger', 'error');
    }
  };

  const handleAddRcmTds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rtParty.trim() || Number(rtTaxable) <= 0) return;
    try {
      await apiFetch('/ops/rcm-tds', {
        method: 'POST',
        body: JSON.stringify({
          entry_type: rtType,
          party_name: rtParty.trim(),
          section: rtSection.trim() || (rtType === 'rcm' ? 'GTA 5% RCM' : '194C'),
          taxable_amount: Number(rtTaxable),
          rate_pct: Number(rtRate),
        }),
      });
      setRtParty('');
      setRtTaxable('');
      showToast(`${rtType.toUpperCase()} entry logged`, 'success');
      void loadAll(fy);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add entry', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* FY Selector + GSTR-1 Portal JSON */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E4DC] bg-white p-4">
        <div className="flex items-center gap-3">
          <Building2 className="h-5 w-5 text-[#C85A32]" />
          <div>
            <p className="text-xs font-bold text-[#111827]">Financial Year &amp; Statutory Filing</p>
            <p className="text-[11px] text-[#5C6470]">
              Switch FY to view Balance Sheet, Profit &amp; Loss, or download GSTR-1 Portal JSON
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={fy}
            onChange={(e) => setFy(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs font-bold text-[#111827]"
          >
            {FY_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                FY {opt}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleDownloadGstr1Json()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-bold text-white"
          >
            <Download className="h-3.5 w-3.5" /> GSTR-1 Portal JSON
          </button>
        </div>
      </div>

      {/* Statutory Balance Sheet */}
      <div className="rounded-2xl border border-[#E7E4DC] bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#111827]">
              <Scale className="h-4 w-4 text-[#C85A32]" />
              Balance Sheet Snapshot (FY {fy})
            </h3>
            <p className="text-xs text-[#5C6470]">
              Auto-includes Closing Stock ({bs ? formatINR(bs.closingStock) : '₹0'}), FY Net Profit (
              {bs ? formatINR(bs.netProfit) : '₹0'}), Debtors/Creditors, Cash/Banks, GST, RCM/TDS &amp; Custom Ledgers
            </p>
          </div>
          {bs && Math.abs(bs.difference) > 1 && (
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
              Diff: {formatINR(Math.abs(bs.difference))} (add Capital/Opening Ledger below to balance)
            </span>
          )}
        </div>

        {loading ? (
          <div className="py-6 text-center text-xs text-[#5C6470]">Computing Balance Sheet…</div>
        ) : bs ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
            <div className="rounded-xl border border-[#E7E4DC] p-3">
              <p className="mb-2 border-b border-[#E7E4DC] pb-1.5 font-bold uppercase tracking-wide text-[#5C6470]">
                Liabilities &amp; Capital
              </p>
              <div className="space-y-1.5">
                {bs.liabilities.length === 0 ? (
                  <p className="text-[#5C6470]">No liabilities recorded.</p>
                ) : (
                  bs.liabilities.map((l, i) => (
                    <div key={i} className="flex justify-between gap-2">
                      <span>
                        {l.label} <span className="text-[10px] text-[#5C6470]">({l.group})</span>
                      </span>
                      <span className="tabular-nums font-semibold text-[#111827]">{formatINR(l.amount)}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="mt-3 flex justify-between border-t-2 border-[#111827] pt-2 font-extrabold text-[#111827]">
                <span>Total Liabilities</span>
                <span className="tabular-nums">{formatINR(bs.totalLiabilities)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-[#E7E4DC] p-3">
              <p className="mb-2 border-b border-[#E7E4DC] pb-1.5 font-bold uppercase tracking-wide text-[#5C6470]">
                Assets
              </p>
              <div className="space-y-1.5">
                {bs.assets.length === 0 ? (
                  <p className="text-[#5C6470]">No assets recorded.</p>
                ) : (
                  bs.assets.map((a, i) => (
                    <div key={i} className="flex justify-between gap-2">
                      <span>
                        {a.label} <span className="text-[10px] text-[#5C6470]">({a.group})</span>
                      </span>
                      <span className="tabular-nums font-semibold text-[#111827]">{formatINR(a.amount)}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="mt-3 flex justify-between border-t-2 border-[#111827] pt-2 font-extrabold text-[#111827]">
                <span>Total Assets</span>
                <span className="tabular-nums">{formatINR(bs.totalAssets)}</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Custom Chart of Accounts */}
      <div className="rounded-2xl border border-[#E7E4DC] bg-white p-5 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-[#111827]">Custom Ledgers (Chart of Accounts)</h3>
          <p className="text-xs text-[#5C6470]">
            Add Owner Capital, Director Loans, Fixed Assets, Security Deposits, or Investments
          </p>
        </div>
        <form onSubmit={handleAddLedger} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
          <input
            required
            placeholder="Ledger Name (e.g. Owner Capital)"
            value={ledgerName}
            onChange={(e) => setLedgerName(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
          />
          <select
            value={ledgerGroup}
            onChange={(e) => setLedgerGroup(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-2.5 py-2 text-xs"
          >
            {LEDGER_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <input
            required
            type="number"
            min="0"
            step="any"
            placeholder="Balance ₹"
            value={ledgerBal}
            onChange={(e) => setLedgerBal(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
          />
          <select
            value={ledgerDrCr}
            onChange={(e) => setLedgerDrCr(e.target.value as 'Dr' | 'Cr')}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold"
          >
            <option value="Cr">Cr (Liability / Capital)</option>
            <option value="Dr">Dr (Asset)</option>
          </select>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#C85A32] px-3 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> Add Ledger
          </button>
        </form>
        {ledgers.length > 0 && (
          <div className="divide-y divide-[#F0EDE6] text-xs">
            {ledgers.map((l) => (
              <div key={l.id} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-bold text-[#111827]">{l.name}</span>
                  <span className="ml-2 text-[11px] text-[#5C6470]">{l.group}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="tabular-nums font-semibold">
                    {formatINR(l.balance)} {l.dr_cr}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/ops/ledgers/${l.id}`, { method: 'DELETE' });
                      void loadAll(fy);
                    }}
                    className="text-slate-400 hover:text-rose-600"
                    title="Delete ledger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* RCM & TDS Register */}
      <div className="rounded-2xl border border-[#E7E4DC] bg-white p-5 space-y-3">
        <div>
          <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#111827]">
            <FileSpreadsheet className="h-4 w-4 text-[#C85A32]" />
            RCM (Freight / GTA) &amp; TDS Register (194C / 194Q)
          </h3>
          <p className="text-xs text-[#5C6470]">
            Track 5% Reverse Charge freight GST and vendor TDS deductions — feeds directly into Balance Sheet
          </p>
        </div>
        <form onSubmit={handleAddRcmTds} className="grid grid-cols-1 gap-2 sm:grid-cols-6">
          <select
            value={rtType}
            onChange={(e) => {
              const v = e.target.value as 'rcm' | 'tds';
              setRtType(v);
              setRtSection(v === 'rcm' ? 'GTA 5% RCM' : '194C');
              setRtRate(v === 'rcm' ? '5' : '1');
            }}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold"
          >
            <option value="rcm">RCM (GST)</option>
            <option value="tds">TDS</option>
          </select>
          <input
            required
            placeholder="Party / Transporter"
            value={rtParty}
            onChange={(e) => setRtParty(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
          />
          <input
            placeholder="Section (e.g. GTA 5%)"
            value={rtSection}
            onChange={(e) => setRtSection(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
          />
          <input
            required
            type="number"
            min="1"
            step="any"
            placeholder="Taxable ₹"
            value={rtTaxable}
            onChange={(e) => setRtTaxable(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
          />
          <input
            required
            type="number"
            min="0.1"
            step="any"
            placeholder="Rate %"
            value={rtRate}
            onChange={(e) => setRtRate(e.target.value)}
            className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="rounded-xl bg-[#111827] px-3 py-2 text-xs font-bold text-white"
          >
            Log Entry
          </button>
        </form>
        {rcmTds.length > 0 && (
          <div className="divide-y divide-[#F0EDE6] text-xs">
            {rcmTds.slice(0, 15).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span
                    className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      r.entry_type === 'rcm'
                        ? 'bg-[#FBF1EC] text-[#C85A32]'
                        : 'bg-sky-50 text-sky-700'
                    }`}
                  >
                    {r.entry_type}
                  </span>
                  <span className="font-bold text-[#111827]">{r.party_name}</span>
                  <span className="ml-2 text-[#5C6470]">
                    {r.section} · {r.rate_pct}% on {formatINR(r.taxable_amount)} ({r.date})
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="tabular-nums font-bold text-[#111827]">{formatINR(r.tax_amount)}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/ops/rcm-tds/${r.id}`, { method: 'DELETE' });
                      void loadAll(fy);
                    }}
                    className="text-slate-400 hover:text-rose-600"
                    title="Delete entry"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
