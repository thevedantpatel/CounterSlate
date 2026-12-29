'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { formatINR } from '@/lib/format';
import { TrendingUp, Warehouse } from 'lucide-react';

interface ValuationRow {
  item_id: string;
  item_name: string;
  brand: string | null;
  base_uom: string;
  total_qty: number;
  godown_breakdown: Array<{ godown_name: string; qty: number }>;
  inward_30d: number;
  outward_30d: number;
  avg_cost_rate: number;
  last_purchase_rate: number;
  mrp: number;
  closing_stock_value: number;
  sales_30d_qty: number;
  sales_30d_revenue: number;
  est_30d_margin: number;
}

export function StockValuationCard() {
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [totalValue, setTotalValue] = useState(0);
  const [totalSales30d, setTotalSales30d] = useState(0);
  const [totalMargin30d, setTotalMargin30d] = useState(0);
  const [rows, setRows] = useState<ValuationRow[]>([]);

  useEffect(() => {
    apiFetch<{
      ok: boolean;
      totalClosingStockValue: number;
      totalSales30d: number;
      totalMargin30d: number;
      rows: ValuationRow[];
    }>('/ops/reports/stock-valuation')
      .then((res) => {
        setTotalValue(res.totalClosingStockValue || 0);
        setTotalSales30d(res.totalSales30d || 0);
        setTotalMargin30d(res.totalMargin30d || 0);
        setRows(res.rows || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) return null;

  return (
    <div className="rounded-2xl border border-[#E7E4DC] bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#111827]">
            <TrendingUp className="h-3.5 w-3.5 text-[#C85A32]" />
            Stock Valuation &amp; 30-Day Profit Margin
          </p>
          <p className="text-[11px] text-[#5C6470]">
            Weighted avg cost updated automatically from Purchase Bills
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-slate-100"
        >
          {open ? 'Hide Item Table' : `View ${rows.length} Items`}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-xl bg-[#FAF9F6] p-3">
          <p className="text-[11px] text-[#5C6470]">Closing Stock Value</p>
          <p className="tabular-nums text-lg font-extrabold text-[#111827]">{formatINR(totalValue)}</p>
        </div>
        <div className="rounded-xl bg-[#FAF9F6] p-3">
          <p className="text-[11px] text-[#5C6470]">30-Day Sales Value</p>
          <p className="tabular-nums text-lg font-extrabold text-[#111827]">{formatINR(totalSales30d)}</p>
        </div>
        <div className="rounded-xl bg-emerald-50/80 p-3">
          <p className="text-[11px] text-emerald-800">Est. 30-Day Profit Margin</p>
          <p className="tabular-nums text-lg font-extrabold text-emerald-700">{formatINR(totalMargin30d)}</p>
        </div>
      </div>

      {open && (
        <div className="overflow-x-auto pt-1">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E7E4DC] text-[11px] text-[#5C6470]">
              <tr>
                <th className="py-2">Item</th>
                <th className="py-2">Godown Split</th>
                <th className="py-2 text-right">Qty</th>
                <th className="py-2 text-right">Avg Cost</th>
                <th className="py-2 text-right">Stock Value</th>
                <th className="py-2 text-right">30d In/Out</th>
                <th className="py-2 text-right">30d Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EDE6]">
              {rows.map((r) => (
                <tr key={r.item_id}>
                  <td className="py-2 pr-2 font-medium text-[#111827]">
                    {r.item_name}
                    {r.brand ? <span className="ml-1 text-[10px] text-[#5C6470]">({r.brand})</span> : null}
                  </td>
                  <td className="py-2 pr-2 text-[11px] text-[#5C6470]">
                    {r.godown_breakdown.length > 0 ? (
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <Warehouse className="h-3 w-3 text-[#C85A32]" />
                        {r.godown_breakdown.map((g) => `${g.godown_name}: ${g.qty}`).join(' · ')}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {r.total_qty} {r.base_uom}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {r.avg_cost_rate > 0 ? formatINR(r.avg_cost_rate) : '—'}
                  </td>
                  <td className="py-2 text-right tabular-nums font-semibold">
                    {formatINR(r.closing_stock_value)}
                  </td>
                  <td className="py-2 text-right tabular-nums text-[11px] text-[#5C6470]">
                    +{r.inward_30d} / −{r.outward_30d}
                  </td>
                  <td className={`py-2 text-right tabular-nums font-bold ${r.est_30d_margin >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {r.avg_cost_rate > 0 || r.last_purchase_rate > 0 ? formatINR(r.est_30d_margin) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
