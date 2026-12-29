'use client';

import { TallyExportV2Card } from '@/components/settings/TallyExportV2Card';
import { Gstr2bCard } from '@/components/settings/Gstr2bCard';
import { AuditLogsCard } from '@/components/settings/AuditLogsCard';
import { FullAccountingPanel } from '@/components/reports/FullAccountingPanel';
import { OwnerMonthlyPulseAndJvPanel, TrialBalanceCard } from '@/components/money/OwnerPulseAndPayablesPanel';

export default function ReportsAndGstPage() {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#E7E4DC] bg-white px-4 py-3">
        <p className="text-xs font-bold text-[#111827]">GST, Statutory Reports &amp; CA Exports</p>
        <p className="text-[11px] text-[#5C6470]">
          Financial Year · Balance Sheet · Custom Ledgers · RCM/TDS · GSTR-1 Portal JSON · GSTR-2B · Trial Balance · Tally XML v2
        </p>
      </div>

      <FullAccountingPanel />
      <OwnerMonthlyPulseAndJvPanel />
      <TrialBalanceCard />
      <AuditLogsCard />
      <TallyExportV2Card />
      <Gstr2bCard />
    </div>
  );
}
