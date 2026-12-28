'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, getApiBaseUrl } from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';
import { formatINR } from '@/lib/format';
import { useToast } from '@/components/ui/ToastContext';
import { Plus, FileSpreadsheet, FileText, Download, X } from 'lucide-react';

interface SupplierPayableRow {
  supplier_key?: string;
  supplier_name: string;
  supplier_party_id?: string | null;
  opening_balance?: number;
  billed: number;
  debit_notes: number;
  paid: number;
  jv_adjustment?: number;
  balance_payable: number;
  bill_count: number;
}

interface SupplierLedgerEntry {
  date: string;
  ref_number: string;
  narration: string;
  debit: number;
  credit: number;
  running_balance: number;
}

interface MonthlyPulseData {
  month: string;
  gstr3b: { outputGst: number; inputItc: number; netGstPayable: number };
  pnl: {
    gstSales: number;
    memoSales: number;
    returnsVal: number;
    netSales: number;
    netPurchases: number;
    expenseTotal: number;
    estSurplus: number;
  };
}

interface JournalVoucherRow {
  id: string;
  jv_number: string;
  date: string;
  debit_account: string;
  debit_party_id?: string | null;
  credit_account: string;
  credit_party_id?: string | null;
  amount: number;
  narration: string;
}

export function SupplierPayablesPanel() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [totalPayable, setTotalPayable] = useState(0);
  const [suppliers, setSuppliers] = useState<SupplierPayableRow[]>([]);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState<SupplierPayableRow | null>(null);
  const [ledgerData, setLedgerData] = useState<{
    displayName: string;
    openingBalance: number;
    closingBalance: number;
    entries: SupplierLedgerEntry[];
  } | null>(null);

  useEffect(() => {
    apiFetch<{ ok: boolean; totalPayable: number; suppliers: SupplierPayableRow[] }>('/ops/payables')
      .then((res) => {
        setTotalPayable(res.totalPayable || 0);
        setSuppliers(res.suppliers || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const openLedger = async (s: SupplierPayableRow) => {
    setSelectedSupplier(s);
    setLedgerOpen(true);
    setLedgerLoading(true);
    try {
      const qs = new URLSearchParams({ supplier_name: s.supplier_name });
      if (s.supplier_party_id) qs.set('supplier_party_id', s.supplier_party_id);
      const res = await apiFetch<{
        ok: boolean;
        displayName: string;
        openingBalance: number;
        closingBalance: number;
        entries: SupplierLedgerEntry[];
      }>(`/ops/payables/statement?${qs.toString()}`);
      setLedgerData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load supplier ledger', 'error');
      setLedgerData(null);
    } finally {
      setLedgerLoading(false);
    }
  };

  const downloadPdf = async () => {
    if (!selectedSupplier) return;
    try {
      const supabase = getSupabaseBrowser();
      const sess = supabase ? await supabase.auth.getSession() : null;
      const token = sess?.data.session?.access_token;
      const qs = new URLSearchParams({ supplier_name: selectedSupplier.supplier_name });
      if (selectedSupplier.supplier_party_id) qs.set('supplier_party_id', selectedSupplier.supplier_party_id);
      const resp = await fetch(`${getApiBaseUrl()}/ops/payables/statement/pdf?${qs.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error('PDF download failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Supplier-Ledger-${selectedSupplier.supplier_name.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF download failed', 'error');
    }
  };

  if (loading) return <div className="p-6 text-center text-xs text-[#5C6470]">Loading supplier payables…</div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-2xl border border-[#E7E4DC] bg-white p-4">
        <div>
          <p className="text-xs font-medium text-[#5C6470]">Total Payable to Suppliers (Sundry Creditors)</p>
          <p className="tabular-nums text-2xl font-bold text-[#111827]">{formatINR(totalPayable)}</p>
        </div>
        <span className="rounded-full bg-[#FAF9F6] px-3 py-1 text-xs font-semibold text-[#5C6470]">
          {suppliers.length} suppliers
        </span>
      </div>

      {suppliers.length === 0 ? (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-6 text-center text-xs text-[#5C6470]">
          No supplier purchase bills or opening payables recorded yet. Add them in <strong>Purchase → + New Purchase Bill</strong>.
        </div>
      ) : (
        <div className="divide-y divide-[#E7E4DC] rounded-2xl border border-[#E7E4DC] bg-white">
          {suppliers.map((s) => (
            <div key={s.supplier_key || s.supplier_name} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <div>
                <p className="font-bold text-[#111827]">{s.supplier_name}</p>
                <p className="text-[#5C6470]">
                  {Number(s.opening_balance || 0) > 0 ? `Op. ${formatINR(Number(s.opening_balance))} · ` : ''}
                  Billed {formatINR(s.billed)} · Debit Notes {formatINR(s.debit_notes)} · Paid {formatINR(s.paid)}
                  {Number(s.jv_adjustment || 0) !== 0 ? ` · JV ${formatINR(Number(s.jv_adjustment))}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void openLedger(s)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2.5 py-1.5 text-[11px] font-semibold text-[#111827] hover:bg-slate-100"
                >
                  <FileText className="h-3 w-3" /> Ledger / PDF
                </button>
                <p className="tabular-nums text-sm font-extrabold text-[#C85A32]">
                  {formatINR(s.balance_payable)} due
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {ledgerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-xl flex flex-col">
            <div className="flex items-center justify-between border-b border-[#E7E4DC] px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-[#111827]">
                  {ledgerData?.displayName || selectedSupplier?.supplier_name} — Supplier Ledger
                </h3>
                <p className="text-[11px] text-[#5C6470]">Sundry Creditor Statement (Cr increases payable, Dr reduces)</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadPdf()}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Download className="h-3.5 w-3.5" /> PDF
                </button>
                <button type="button" onClick={() => setLedgerOpen(false)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto p-4 text-xs space-y-3">
              {ledgerLoading ? (
                <div className="py-8 text-center text-[#5C6470]">Loading ledger…</div>
              ) : ledgerData ? (
                <>
                  <div className="flex justify-between rounded-xl bg-[#FAF9F6] px-3 py-2 font-semibold">
                    <span>Opening Balance: {formatINR(ledgerData.openingBalance)}</span>
                    <span className="text-[#C85A32]">Closing Payable: {formatINR(ledgerData.closingBalance)}</span>
                  </div>
                  <table className="w-full text-left">
                    <thead className="border-b border-[#E7E4DC] text-[11px] text-[#5C6470]">
                      <tr>
                        <th className="py-1.5">Date</th>
                        <th className="py-1.5">Ref</th>
                        <th className="py-1.5">Particulars</th>
                        <th className="py-1.5 text-right">Dr (−)</th>
                        <th className="py-1.5 text-right">Cr (+)</th>
                        <th className="py-1.5 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0EDE6]">
                      {ledgerData.entries.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-[#5C6470]">No transactions yet.</td>
                        </tr>
                      ) : (
                        ledgerData.entries.map((e, i) => (
                          <tr key={i}>
                            <td className="py-2 whitespace-nowrap text-[#5C6470]">{e.date}</td>
                            <td className="py-2 font-medium text-[#111827]">{e.ref_number}</td>
                            <td className="py-2 text-[#111827]">{e.narration}</td>
                            <td className="py-2 text-right tabular-nums text-emerald-700">{e.debit > 0 ? formatINR(e.debit) : '—'}</td>
                            <td className="py-2 text-right tabular-nums text-[#C85A32]">{e.credit > 0 ? formatINR(e.credit) : '—'}</td>
                            <td className="py-2 text-right tabular-nums font-bold text-[#111827]">{formatINR(e.running_balance)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function OwnerMonthlyPulseAndJvPanel() {
  const { showToast } = useToast();
  const [pulse, setPulse] = useState<MonthlyPulseData | null>(null);
  const [jvs, setJvs] = useState<JournalVoucherRow[]>([]);
  const [jvOpen, setJvOpen] = useState(false);
  const [debitAcc, setDebitAcc] = useState('');
  const [creditAcc, setCreditAcc] = useState('');
  const [amount, setAmount] = useState('');
  const [narration, setNarration] = useState('');
  const [savingJv, setSavingJv] = useState(false);

  const load = useCallback(async () => {
    apiFetch<{ ok: boolean } & MonthlyPulseData>('/ops/reports/monthly-pulse')
      .then((res) => setPulse(res))
      .catch(() => {});
    apiFetch<{ ok: boolean; journalVouchers: JournalVoucherRow[] }>('/ops/journal-vouchers')
      .then((res) => setJvs(res.journalVouchers || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveJv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!debitAcc.trim() || !creditAcc.trim() || Number(amount) <= 0) {
      showToast('Enter Debit, Credit, and Amount', 'warning');
      return;
    }
    setSavingJv(true);
    try {
      await apiFetch('/ops/journal-vouchers', {
        method: 'POST',
        body: JSON.stringify({
          debit_account: debitAcc.trim(),
          credit_account: creditAcc.trim(),
          amount: Number(amount),
          narration: narration.trim() || 'Journal Adjustment',
        }),
      });
      showToast('Journal Voucher saved', 'success');
      setDebitAcc('');
      setCreditAcc('');
      setAmount('');
      setNarration('');
      setJvOpen(false);
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save JV', 'error');
    } finally {
      setSavingJv(false);
    }
  };

  return (
    <div className="mt-5 space-y-4">
      {pulse && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[#E7E4DC] bg-[#111827] p-5 text-white">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                GSTR-3B Monthly GST ({pulse.month})
              </p>
              <FileSpreadsheet className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div>
                <p className="text-slate-400">Output GST</p>
                <p className="tabular-nums mt-0.5 text-sm font-bold">{formatINR(pulse.gstr3b.outputGst)}</p>
              </div>
              <div>
                <p className="text-slate-400">Input ITC</p>
                <p className="tabular-nums mt-0.5 text-sm font-bold text-emerald-400">
                  −{formatINR(pulse.gstr3b.inputItc)}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Net Payable</p>
                <p className="tabular-nums mt-0.5 text-base font-extrabold text-[#F28C66]">
                  {formatINR(pulse.gstr3b.netGstPayable)}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E7E4DC] bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#C85A32]">
              Monthly P&amp;L Snapshot ({pulse.month})
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div>
                <p className="text-[#5C6470]">Net Sales</p>
                <p className="tabular-nums mt-0.5 font-bold text-[#111827]">{formatINR(pulse.pnl.netSales)}</p>
              </div>
              <div>
                <p className="text-[#5C6470]">Purchases</p>
                <p className="tabular-nums mt-0.5 font-bold text-[#111827]">{formatINR(pulse.pnl.netPurchases)}</p>
              </div>
              <div>
                <p className="text-[#5C6470]">Expenses</p>
                <p className="tabular-nums mt-0.5 font-bold text-[#111827]">{formatINR(pulse.pnl.expenseTotal)}</p>
              </div>
              <div>
                <p className="text-[#5C6470]">Cash Surplus</p>
                <p className={`tabular-nums mt-0.5 font-extrabold ${pulse.pnl.estSurplus >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {formatINR(pulse.pnl.estSurplus)}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-[#E7E4DC] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#111827]">Journal Vouchers (JV)</h3>
            <p className="text-xs text-[#5C6470]">Ledger adjustments, TDS, round-off, or write-offs</p>
          </div>
          <button
            type="button"
            onClick={() => setJvOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-xl bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> {jvOpen ? 'Close' : 'New JV'}
          </button>
        </div>

        {jvOpen && (
          <form onSubmit={handleSaveJv} className="grid grid-cols-1 gap-2 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] p-3 sm:grid-cols-5">
            <input required placeholder="Debit A/c (e.g. Discount)" value={debitAcc} onChange={(e) => setDebitAcc(e.target.value)} className="rounded-lg border border-[#E7E4DC] bg-white px-2.5 py-1.5 text-xs" />
            <input required placeholder="Credit A/c (e.g. Sharma)" value={creditAcc} onChange={(e) => setCreditAcc(e.target.value)} className="rounded-lg border border-[#E7E4DC] bg-white px-2.5 py-1.5 text-xs" />
            <input required type="number" min="1" step="any" placeholder="Amount ₹" value={amount} onChange={(e) => setAmount(e.target.value)} className="rounded-lg border border-[#E7E4DC] bg-white px-2.5 py-1.5 text-xs" />
            <input placeholder="Narration" value={narration} onChange={(e) => setNarration(e.target.value)} className="rounded-lg border border-[#E7E4DC] bg-white px-2.5 py-1.5 text-xs" />
            <button type="submit" disabled={savingJv} className="rounded-lg bg-[#C85A32] px-3 py-1.5 text-xs font-bold text-white">
              {savingJv ? 'Saving…' : 'Post JV'}
            </button>
          </form>
        )}

        {jvs.length > 0 && (
          <div className="divide-y divide-[#E7E4DC]">
            {jvs.slice(0, 8).map((jv) => (
              <div key={jv.id} className="flex items-center justify-between py-2 text-xs">
                <div>
                  <span className="font-bold text-[#111827]">{jv.jv_number}</span> · Dr {jv.debit_account} → Cr {jv.credit_account}
                  <p className="text-[11px] text-[#5C6470]">{jv.date} · {jv.narration}</p>
                </div>
                <span className="tabular-nums font-bold text-[#111827]">{formatINR(jv.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TrialBalanceCard() {
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Array<{ group: string; debit: number; credit: number }>>([]);
  const [totalDebit, setTotalDebit] = useState(0);
  const [totalCredit, setTotalCredit] = useState(0);

  useEffect(() => {
    apiFetch<{ ok: boolean; rows: Array<{ group: string; debit: number; credit: number }>; totalDebit: number; totalCredit: number }>(
      '/ops/reports/trial-balance'
    )
      .then((res) => {
        setRows(res.rows || []);
        setTotalDebit(res.totalDebit || 0);
        setTotalCredit(res.totalCredit || 0);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="rounded-2xl border border-[#E7E4DC] bg-white p-5 space-y-3">
      <div>
        <h3 className="text-sm font-bold text-[#111827]">Trial Balance Summary (All Ledger Groups)</h3>
        <p className="text-xs text-[#5C6470]">
          Sundry Debtors, Sundry Creditors, Cash, Banks, Sales, Purchases, Expenses &amp; GST Duties
        </p>
      </div>
      {loading ? (
        <div className="py-6 text-center text-xs text-[#5C6470]">Calculating trial balance…</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E7E4DC] text-[11px] text-[#5C6470]">
              <tr>
                <th className="py-2">Ledger Group</th>
                <th className="py-2 text-right">Debit (Dr)</th>
                <th className="py-2 text-right">Credit (Cr)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EDE6]">
              {rows.map((r) => (
                <tr key={r.group}>
                  <td className="py-2 font-medium text-[#111827]">{r.group}</td>
                  <td className="py-2 text-right tabular-nums text-[#111827]">{r.debit > 0 ? formatINR(r.debit) : '—'}</td>
                  <td className="py-2 text-right tabular-nums text-[#111827]">{r.credit > 0 ? formatINR(r.credit) : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-[#111827] font-extrabold text-[#111827]">
              <tr>
                <td className="py-2">Total</td>
                <td className="py-2 text-right tabular-nums">{formatINR(totalDebit)}</td>
                <td className="py-2 text-right tabular-nums">{formatINR(totalCredit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
