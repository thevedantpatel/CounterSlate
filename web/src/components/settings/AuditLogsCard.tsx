'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { ShieldCheck } from 'lucide-react';

interface AuditLogRow {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  actor_name: string | null;
  reason: string | null;
  before_json?: { doc_number?: string; total_amount?: number } | null;
  after_json?: { doc_number?: string; total_amount?: number; status?: string } | null;
  created_at: string;
}

export function AuditLogsCard() {
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);

  useEffect(() => {
    apiFetch<{ ok: boolean; migrationPending?: boolean; logs: AuditLogRow[] }>('/ops/audit-logs')
      .then((res) => {
        setMigrationPending(Boolean(res.migrationPending));
        setLogs(res.logs || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="rounded-2xl border border-[#E7E4DC] bg-white p-5 space-y-3">
      <div>
        <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#111827]">
          <ShieldCheck className="h-4 w-4 text-[#C85A32]" />
          Audit Trail (MCA Edit &amp; Cancel Log)
        </h3>
        <p className="text-xs text-[#5C6470]">
          Immutable record of every amended or cancelled invoice, challan, and voucher
        </p>
      </div>

      {loading ? (
        <div className="py-4 text-center text-xs text-[#5C6470]">Loading audit trail…</div>
      ) : migrationPending ? (
        <div className="rounded-xl bg-[#FBF1EC] px-3 py-2 text-xs text-[#9A4020]">
          Run <code>010_milestone1_connected_core.sql</code> in Supabase SQL Editor to activate immutable MCA edit logs.
        </div>
      ) : logs.length === 0 ? (
        <div className="py-4 text-center text-xs text-[#5C6470]">
          No amendments or cancellations logged yet.
        </div>
      ) : (
        <div className="divide-y divide-[#F0EDE6] text-xs">
          {logs.slice(0, 20).map((lg) => (
            <div key={lg.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <span
                  className={`mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    lg.action === 'cancel'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {lg.action}
                </span>
                <span className="font-semibold text-[#111827]">
                  {lg.before_json?.doc_number || lg.after_json?.doc_number || lg.entity_id.slice(0, 8)}
                </span>
                {lg.reason ? <span className="ml-1.5 text-[#5C6470]">— {lg.reason}</span> : null}
                <p className="mt-0.5 text-[11px] text-[#5C6470]">
                  By {lg.actor_name || 'Staff'} · {String(lg.created_at).slice(0, 16).replace('T', ' ')}
                </p>
              </div>
              {lg.before_json?.total_amount !== undefined && lg.after_json?.total_amount !== undefined && (
                <div className="tabular-nums text-[11px] font-semibold text-[#111827]">
                  ₹{Number(lg.before_json.total_amount).toFixed(0)} → ₹{Number(lg.after_json.total_amount).toFixed(0)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
