-- ============================================================================
-- Migration 011: CNC / Cut-Size Services & PDC Bounce Reversal Fix
-- 1. Adds client_items.is_service (non-stock CNC carving / job-work / labor)
-- 2. Updates deduct_stock_atomic() to skip stock deduction for service items
-- 3. Updates bounce_pdc_atomic() to cancel linked receipt voucher & reopen
--    bill allocations when a previously cleared PDC cheque bounces.
-- Safe & idempotent — can be re-run anytime.
-- ============================================================================

-- 1. Service / Non-Stock flag on client_items
ALTER TABLE client_items
  ADD COLUMN IF NOT EXISTS is_service BOOLEAN NOT NULL DEFAULT false;

-- 2. Godown-aware deduct_stock_atomic() skipping service / non-stock items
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
  v_is_service BOOLEAN := false;
  v_target_godown UUID;
  v_default_godown UUID;
BEGIN
  SELECT * INTO v_client FROM clients WHERE id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Client not found'; END IF;

  v_allow_neg := COALESCE((v_client.template_settings->>'allow_negative_stock')::boolean, false);

  SELECT id INTO v_default_godown
  FROM godowns
  WHERE client_id = p_client_id AND is_default = true
  LIMIT 1;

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
    -- Skip stock lookup/deduction for Service / CNC Job-Work / non-stock lines
    SELECT COALESCE(is_service, false) INTO v_is_service
    FROM client_items
    WHERE id = v_line.item_id AND client_id = p_client_id;

    IF v_is_service THEN
      CONTINUE;
    END IF;

    v_target_godown := COALESCE(v_line.godown_id, v_doc.godown_id, v_default_godown);

    IF v_line.batch_id IS NULL THEN
      IF v_target_godown IS NOT NULL THEN
        SELECT id INTO v_line.batch_id FROM item_batches
        WHERE client_id = p_client_id
          AND item_id = v_line.item_id
          AND godown_id = v_target_godown
        ORDER BY qty_available DESC LIMIT 1;
      END IF;

      IF v_line.batch_id IS NULL THEN
        SELECT id INTO v_line.batch_id FROM item_batches
        WHERE client_id = p_client_id AND item_id = v_line.item_id
        ORDER BY qty_available DESC LIMIT 1;
      END IF;
    END IF;

    IF v_line.batch_id IS NULL AND v_allow_neg THEN
      INSERT INTO item_batches (client_id, item_id, godown_id, batch_shade_code, qty_available)
      VALUES (p_client_id, v_line.item_id, v_target_godown, COALESCE(NULLIF(trim(v_line.shade_code), ''), 'STD'), 0)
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

-- 3. Bounce PDC Atomic: also cancels linked receipt voucher & reopens bill allocations
CREATE OR REPLACE FUNCTION bounce_pdc_atomic(
  p_client_id UUID,
  p_pdc_id UUID,
  p_bounce_charges NUMERIC(14,2),
  p_staff_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_pdc RECORD;
  v_alloc RECORD;
BEGIN
  SELECT * INTO v_pdc
  FROM pdc_cheques
  WHERE id = p_pdc_id AND client_id = p_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PDC cheque not found';
  END IF;

  IF v_pdc.status = 'bounced' THEN
    RETURN jsonb_build_object('ok', true, 'already_bounced', true);
  END IF;

  -- If previously cleared, reverse bank balance + bill allocations + cancel linked receipt voucher
  IF v_pdc.status = 'cleared' THEN
    IF v_pdc.bank_account_id IS NOT NULL THEN
      PERFORM id FROM bank_accounts WHERE id = v_pdc.bank_account_id FOR UPDATE;
      UPDATE bank_accounts
      SET current_balance = current_balance - v_pdc.amount
      WHERE id = v_pdc.bank_account_id;
    END IF;

    IF v_pdc.linked_voucher_id IS NOT NULL THEN
      FOR v_alloc IN
        SELECT id, document_id, allocated_amount
        FROM bill_allocations
        WHERE voucher_id = v_pdc.linked_voucher_id AND client_id = p_client_id
      LOOP
        UPDATE documents
        SET paid_amount = GREATEST(0, COALESCE(paid_amount, 0) - v_alloc.allocated_amount),
            payment_status = CASE
              WHEN GREATEST(0, COALESCE(paid_amount, 0) - v_alloc.allocated_amount) <= 0.01 THEN 'unpaid'
              WHEN GREATEST(0, COALESCE(paid_amount, 0) - v_alloc.allocated_amount) + 0.01 >= COALESCE(total_amount, 0) THEN 'paid'
              ELSE 'partial'
            END
        WHERE id = v_alloc.document_id AND client_id = p_client_id;
      END LOOP;

      DELETE FROM bill_allocations
      WHERE voucher_id = v_pdc.linked_voucher_id AND client_id = p_client_id;

      UPDATE vouchers
      SET approval_status = 'cancelled'
      WHERE id = v_pdc.linked_voucher_id AND client_id = p_client_id;
    END IF;
  END IF;

  UPDATE pdc_cheques
  SET status = 'bounced',
      bounce_charges = COALESCE(p_bounce_charges, 0)
  WHERE id = v_pdc.id;

  -- Optional ledger entry (safe if schema differs)
  BEGIN
    INSERT INTO party_ledger_entries (
      client_id, party_id, book_type, entry_date, ref_type, ref_id, ref_number,
      debit, credit, narration
    ) VALUES (
      p_client_id, v_pdc.party_id, v_pdc.book_type, (now() AT TIME ZONE 'Asia/Kolkata')::DATE,
      'pdc_bounced', v_pdc.id, v_pdc.cheque_number,
      v_pdc.amount + COALESCE(p_bounce_charges, 0), 0,
      'Cheque bounced #' || v_pdc.cheque_number || CASE WHEN COALESCE(p_bounce_charges, 0) > 0 THEN ' (+₹' || p_bounce_charges || ' charges)' ELSE '' END
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Immutable audit log (Migration 010 schema, safe if schema differs)
  BEGIN
    INSERT INTO audit_logs (
      client_id, entity_type, entity_id, action, actor_staff_id, reason, after_json
    ) VALUES (
      p_client_id, 'pdc_cheques', v_pdc.id::TEXT, 'pdc_bounced', p_staff_id,
      'PDC cheque bounced #' || v_pdc.cheque_number,
      jsonb_build_object(
        'cheque_number', v_pdc.cheque_number,
        'amount', v_pdc.amount,
        'bounce_charges', COALESCE(p_bounce_charges, 0),
        'cancelled_voucher_id', v_pdc.linked_voucher_id
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'bounced',
    'amount', v_pdc.amount,
    'bounce_charges', COALESCE(p_bounce_charges, 0),
    'cancelled_voucher_id', v_pdc.linked_voucher_id
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
