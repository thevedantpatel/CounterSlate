import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from './dbErrors';

export interface AuditLogParams {
  clientId: string;
  entityType: string;
  entityId: string;
  action: string;
  actorStaffId?: string | null;
  actorName?: string | null;
  reason?: string | null;
  beforeJson?: unknown;
  afterJson?: unknown;
}

/**
 * Writes an immutable MCA Edit Trail / Audit Log row.
 * Gracefully ignores missing-table errors so pre-migration environments continue working.
 */
export async function writeAuditLog(
  supabase: SupabaseClient,
  params: AuditLogParams
): Promise<void> {
  try {
    const { error } = await supabase.from('audit_logs').insert({
      client_id: params.clientId,
      entity_type: params.entityType,
      entity_id: params.entityId,
      action: params.action,
      actor_staff_id: params.actorStaffId || null,
      actor_name: params.actorName || null,
      reason: params.reason || null,
      before_json: params.beforeJson ?? null,
      after_json: params.afterJson ?? null,
    });
    if (error && !isMissingSchemaError(error)) {
      console.warn('[audit_logs] write failed:', error.message);
    }
  } catch (err) {
    console.warn('[audit_logs] write exception:', err instanceof Error ? err.message : err);
  }
}
