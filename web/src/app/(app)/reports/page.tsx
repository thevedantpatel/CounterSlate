'use client';

import { useEffect, useState } from 'react';
import { TallyExportV2Card } from '@/components/settings/TallyExportV2Card';
import { Gstr2bCard } from '@/components/settings/Gstr2bCard';
import { AuditLogsCard } from '@/components/settings/AuditLogsCard';
import { FullAccountingPanel } from '@/components/reports/FullAccountingPanel';
import { OwnerMonthlyPulseAndJvPanel, TrialBalanceCard } from '@/components/money/OwnerPulseAndPayablesPanel';

type ReportsTab = 'financials' | 'gst' | 'audit';

export default function ReportsAndGstPage() {
  const [tab, setTab] = useState<ReportsTab>('financials');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'gst' || t === 'audit' || t === 'financials') {
      setTab(t);
    }
  }, []);

  const tabs: Array<{ id: ReportsTab; label: string; hint: string }> = [
    { id: 'financials', label: 'Financials', hint: 'Balance Sheet, Trial Balance & FY' },
    { id: 'gst', label: 'GST & CA Exports', hint: 'GSTR-1/2B, RCM/TDS & Tally XML' },
    { id: 'audit', label: 'P&L, JVs & Audit', hint: 'Monthly P&L, Journal Entries & Edit Trail' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E7E4DC] bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-bold text-[#111827]">GST, Statutory Reports &amp; CA Exports</p>
          <p className="text-[11px] text-[#5C6470]">
            {tabs.find((t) => t.id === tab)?.hint}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#FAF9F6] p-1 border border-[#E7E4DC]">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#111827] text-white shadow-sm'
                    : 'text-[#5C6470] hover:bg-white hover:text-[#111827]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'financials' && (
        <div className="space-y-5">
          <FullAccountingPanel />
          <TrialBalanceCard />
        </div>
      )}

      {tab === 'gst' && (
        <div className="space-y-5">
          <TallyExportV2Card />
          <Gstr2bCard />
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-5">
          <OwnerMonthlyPulseAndJvPanel />
          <AuditLogsCard />
        </div>
      )}
    </div>
  );
}
