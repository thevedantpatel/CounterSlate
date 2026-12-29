import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from './dbErrors';

/**
 * Returns the client's default godown ID (or first active godown).
 * Returns null cleanly if the godowns table has not been migrated yet.
 */
export async function getDefaultGodownId(
  supabase: SupabaseClient,
  clientId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from('godowns')
    .select('id, is_default')
    .eq('client_id', clientId)
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(1);

  if (error || isMissingSchemaError(error) || !data || data.length === 0) {
    return null;
  }
  return data[0].id as string;
}

/**
 * Resolves the best batch/godown for an order line:
 * - If requestedGodownId is provided, picks a batch inside that godown (preferring matching shade and qty >= requested).
 * - Otherwise picks whichever godown batch has qty_available >= qty.
 * - Falls back to the default godown's highest-qty batch, then any highest-qty batch.
 */
export async function resolveBestBatchForOrder(
  supabase: SupabaseClient,
  clientId: string,
  itemId: string,
  requestedGodownId: string | null | undefined,
  qty: number,
  shadeCode?: string | null
): Promise<{ batchId: string | null; godownId: string | null }> {
  const cleanShade = shadeCode?.trim() || null;

  const { data, error } = await supabase
    .from('item_batches')
    .select('id, godown_id, batch_shade_code, qty_available')
    .eq('client_id', clientId)
    .eq('item_id', itemId)
    .order('qty_available', { ascending: false });

  if (isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('item_batches')
      .select('id, batch_shade_code, qty_available')
      .eq('client_id', clientId)
      .eq('item_id', itemId)
      .order('qty_available', { ascending: false });
    const rows = (fallback.data || []) as Array<{ id: string; batch_shade_code: string; qty_available: number }>;
    if (rows.length === 0) return { batchId: null, godownId: requestedGodownId || null };
    const shadeHit = cleanShade ? rows.find((r) => r.batch_shade_code === cleanShade) : null;
    const chosen = shadeHit || rows[0];
    return { batchId: chosen.id, godownId: requestedGodownId || null };
  }

  const rows = (data || []) as Array<{
    id: string;
    godown_id: string | null;
    batch_shade_code: string;
    qty_available: number;
  }>;

  if (rows.length === 0) {
    const defG = requestedGodownId || (await getDefaultGodownId(supabase, clientId));
    return { batchId: null, godownId: defG };
  }

  const matchesShade = (r: { batch_shade_code: string }) =>
    !cleanShade || r.batch_shade_code.toLowerCase() === cleanShade.toLowerCase();

  if (requestedGodownId) {
    const inGodown = rows.filter((r) => r.godown_id === requestedGodownId);
    const inGodownShadeEnough = inGodown.find((r) => matchesShade(r) && Number(r.qty_available) >= qty);
    if (inGodownShadeEnough) return { batchId: inGodownShadeEnough.id, godownId: requestedGodownId };
    const inGodownShade = inGodown.find((r) => matchesShade(r));
    if (inGodownShade) return { batchId: inGodownShade.id, godownId: requestedGodownId };
    if (inGodown.length > 0) return { batchId: inGodown[0].id, godownId: requestedGodownId };
    return { batchId: null, godownId: requestedGodownId };
  }

  // No godown requested: auto-pick whichever godown batch has enough stock
  const enoughWithShade = rows.find((r) => matchesShade(r) && Number(r.qty_available) >= qty);
  if (enoughWithShade) {
    return { batchId: enoughWithShade.id, godownId: enoughWithShade.godown_id || null };
  }
  const enoughAny = rows.find((r) => Number(r.qty_available) >= qty);
  if (enoughAny) {
    return { batchId: enoughAny.id, godownId: enoughAny.godown_id || null };
  }

  const defGodown = await getDefaultGodownId(supabase, clientId);
  if (defGodown) {
    const inDef = rows.find((r) => r.godown_id === defGodown);
    if (inDef) return { batchId: inDef.id, godownId: defGodown };
  }

  return { batchId: rows[0].id, godownId: rows[0].godown_id || defGodown || null };
}
