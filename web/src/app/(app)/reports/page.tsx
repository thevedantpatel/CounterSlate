'use client';

import { TallyExportV2Card } from '@/components/settings/TallyExportV2Card';
import { Gstr2bCard } from '@/components/settings/Gstr2bCard';
import { AuditLogsCard } from '@/components/settings/AuditLogsCard';
import { OwnerMonthlyPulseAndJvPanel, TrialBalanceCard } from '@/components/money/OwnerPulseAndPayablesPanel';

export default function ReportsAndGstPage() {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#E7E4DC] bg-white px-4 py-3">
        <p className="text-xs font-bold text-[#111827]">GST, CA Exports &amp; Monthly Reports</p>
        <p className="text-[11px] text-[#5C6470]">
          GSTR-3B Net Tax · Monthly P&amp;L · Trial Balance · Audit Trail · GSTR-1 Export · GSTR-2B ITC Match · Tally Prime XML v2
        </p>
      </div>

      <OwnerMonthlyPulseAndJvPanel />
      <TrialBalanceCard />
      <AuditLogsCard />
      <TallyExportV2Card />
      <Gstr2bCard />
    </div>
  );
}
