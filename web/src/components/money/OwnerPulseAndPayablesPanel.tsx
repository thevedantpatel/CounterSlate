'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { useToast } from '@/components/ui/ToastContext';
import { Plus, FileSpreadsheet } from 'lucide-react';

interface SupplierPayableRow {
  supplier_name: string;
  billed: number;
  debit_notes: number;
  paid: number;
  balance_payable: number;
  bill_count: number;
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
  credit_account: string;
  amount: number;
  narration: string;
}

export function SupplierPayablesPanel() {
  const [loading, setLoading] = useState(true);
  const [totalPayable, setTotalPayable] = useState(0);
  const [suppliers, setSuppliers] = useState<SupplierPayableRow[]>([]);

  useEffect(() => {
    apiFetch<{ ok: boolean; totalPayable: number; suppliers: SupplierPayableRow[] }>('/ops/payables')
      .then((res) => {
        setTotalPayable(res.totalPayable || 0);
        setSuppliers(res.suppliers || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-6 text-center text-xs text-[#5C6470]">Loading supplier payables…</div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-2xl border border-[#E7E4DC] bg-white p-4">
        <div>
          <p className="text-xs font-medium text-[#5C6470]">Total Payable to Suppliers</p>
          <p className="tabular-nums text-2xl font-bold text-[#111827]">{formatINR(totalPayable)}</p>
        </div>
        <span className="rounded-full bg-[#FAF9F6] px-3 py-1 text-xs font-semibold text-[#5C6470]">
          {suppliers.length} suppliers
        </span>
      </div>

      {suppliers.length === 0 ? (
        <div className="rounded-2xl border border-[#E7E4DC] bg-white p-6 text-center text-xs text-[#5C6470]">
          No supplier purchase bills recorded yet. Add them in <strong>Stock → + Add Purchase Bill</strong>.
        </div>
      ) : (
        <div className="divide-y divide-[#E7E4DC] rounded-2xl border border-[#E7E4DC] bg-white">
          {suppliers.map((s) => (
            <div key={s.supplier_name} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <div>
                <p className="font-bold text-[#111827]">{s.supplier_name}</p>
                <p className="text-[#5C6470]">
                  Billed {formatINR(s.billed)} · Debit Notes {formatINR(s.debit_notes)} · Paid {formatINR(s.paid)}
                </p>
              </div>
              <p className="tabular-nums text-sm font-extrabold text-[#C85A32]">
                {formatINR(s.balance_payable)} due
              </p>
            </div>
          ))}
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
