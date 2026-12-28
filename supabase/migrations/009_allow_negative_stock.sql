-- ============================================================================
-- Migration 009: Allow Negative Stock toggle (bill/DC before Purchase Entry)
-- Controlled per shop via clients.template_settings->>'allow_negative_stock'
-- ============================================================================

ALTER TABLE item_batches
  DROP CONSTRAINT IF EXISTS item_batches_qty_available_check;

CREATE OR REPLACE FUNCTION deduct_stock_atomic(
  p_client_id UUID,
  p_document_id UUID,
  p_staff_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_doc RECORD;
  v_client RECORD;
  v_line RECORD;
  v_batch RECORD;
  v_seq BIGINT;
  v_prefix TEXT;
  v_fy TEXT;
  v_new_balance NUMERIC(12,3);
  v_allow_neg BOOLEAN := false;
BEGIN
  SELECT * INTO v_client FROM clients WHERE id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Client not found'; END IF;

  v_allow_neg := COALESCE((v_client.template_settings->>'allow_negative_stock')::boolean, false);

  SELECT * INTO v_doc FROM documents WHERE id = p_document_id AND client_id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF v_doc.status = 'approved' THEN
    RETURN jsonb_build_object('status', 'already_approved', 'doc_number', v_doc.doc_number);
  END IF;

  FOR v_line IN
    SELECT * FROM document_items
    WHERE document_id = p_document_id AND client_id = p_client_id
    ORDER BY batch_id ASC NULLS LAST, item_id ASC
  LOOP
    IF v_line.batch_id IS NULL THEN
      SELECT id INTO v_line.batch_id FROM item_batches
      WHERE client_id = p_client_id AND item_id = v_line.item_id
      ORDER BY qty_available DESC LIMIT 1;
    END IF;

    IF v_line.batch_id IS NULL AND v_allow_neg THEN
      INSERT INTO item_batches (client_id, item_id, batch_shade_code, qty_available)
      VALUES (p_client_id, v_line.item_id, COALESCE(NULLIF(trim(v_line.shade_code), ''), 'STD'), 0)
      RETURNING id INTO v_line.batch_id;
    END IF;

    SELECT * INTO v_batch FROM item_batches
    WHERE id = v_line.batch_id AND client_id = p_client_id
    FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found for item %', v_line.item_id; END IF;
    IF v_batch.qty_available < v_line.qty AND NOT v_allow_neg THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: Available % < requested % for batch % (Turn on Allow Negative Stock in Settings to bill before Purchase Entry)',
        v_batch.qty_available, v_line.qty, v_batch.batch_shade_code;
    END IF;

    v_new_balance := v_batch.qty_available - v_line.qty;
    UPDATE item_batches SET qty_available = v_new_balance, updated_at = now() WHERE id = v_batch.id;

    INSERT INTO stock_ledger (
      client_id, item_id, batch_id, movement_type, qty_change,
      balance_after, reference_type, reference_id, note, created_by
    ) VALUES (
      p_client_id, v_line.item_id, v_batch.id, 'order_deduct', -v_line.qty,
      v_new_balance, 'document', p_document_id, 'Order approved', p_staff_user_id
    );
  END LOOP;

  IF EXTRACT(MONTH FROM now()) >= 4 THEN
    v_fy := to_char(now(), 'YY') || '-' || to_char(now() + interval '1 year', 'YY');
  ELSE
    v_fy := to_char(now() - interval '1 year', 'YY') || '-' || to_char(now(), 'YY');
  END IF;

  IF v_doc.doc_type = 'invoice' THEN
    UPDATE clients SET inv_seq = inv_seq + 1 WHERE id = p_client_id RETURNING inv_seq INTO v_seq;
    v_prefix := COALESCE(NULLIF(trim(v_client.template_settings->>'inv_prefix'), ''), 'INV');
  ELSE
    UPDATE clients SET dc_seq = dc_seq + 1 WHERE id = p_client_id RETURNING dc_seq INTO v_seq;
    v_prefix := COALESCE(NULLIF(trim(v_client.template_settings->>'dc_prefix'), ''), 'DC');
  END IF;

  UPDATE documents
  SET status = 'approved',
      doc_number = v_prefix || '/' || v_fy || '/' || lpad(v_seq::TEXT, 4, '0')
  WHERE id = p_document_id;

  RETURN jsonb_build_object(
    'status', 'approved',
    'doc_number', v_prefix || '/' || v_fy || '/' || lpad(v_seq::TEXT, 4, '0')
  );
END;
$$;
