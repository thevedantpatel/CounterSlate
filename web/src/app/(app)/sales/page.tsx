'use client';

import Link from 'next/link';
import { Plus, RotateCcw } from 'lucide-react';
import OrderHistoryPage from '../history/page';

export default function SalesHubPage() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E7E4DC] bg-white px-4 py-3">
        <div>
          <p className="text-xs font-bold text-[#111827]">Sales Flow</p>
          <p className="text-[11px] text-[#5C6470]">
            Quote / Proforma (PI) → Sales Order → Delivery Challan (DC) → GST Bill → Sales Return
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/new-order"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#C85A32]"
          >
            <Plus className="h-3.5 w-3.5" /> New Bill / DC
          </Link>
          <Link
            href="/sales?tab=quotes&new=1"
            onClick={(e) => {
              e.preventDefault();
              window.location.href = '/history?tab=quotes&new=1';
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-[#F0D2C5] bg-[#FBF1EC] px-3 py-2 text-xs font-bold text-[#C85A32]"
          >
            + New Quote / PI
          </Link>
          <Link
            href="/returns"
            className="inline-flex items-center gap-1 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs font-semibold text-[#111827]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Sales Returns
          </Link>
        </div>
      </div>

      <OrderHistoryPage />
    </div>
  );
}
