import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGstr1PortalJson } from './gstr1Json';

test('buildGstr1PortalJson formats B2B, B2CS, CDNR, and HSN cleanly with DD-MM-YYYY dates', () => {
  const out = buildGstr1PortalJson({
    sellerGstin: '27AABCU9603R1ZM',
    filingPeriod: '122026',
    docs: [
      {
        doc_number: 'INV/26-27/0001',
        doc_type: 'invoice',
        created_at: '2026-12-10T10:00:00Z',
        party_gstin: '27AADCB2230M1Z2',
        total_amount: 11800,
        items: [
          {
            hsn_code: '6907',
            uom: 'BOX',
            qty: 10,
            taxable_value: 10000,
            gst_rate: 18,
            cgst_amount: 900,
            sgst_amount: 900,
            igst_amount: 0,
            line_total: 11800,
          },
        ],
      },
      {
        doc_number: 'INV/26-27/0002',
        doc_type: 'invoice',
        created_at: '2026-12-12T10:00:00Z',
        party_gstin: null,
        party_state: 'Gujarat',
        total_amount: 5900,
        items: [
          {
            hsn_code: '6907',
            uom: 'BOX',
            qty: 5,
            taxable_value: 5000,
            gst_rate: 18,
            cgst_amount: 0,
            sgst_amount: 0,
            igst_amount: 900,
            line_total: 5900,
          },
        ],
      },
      {
        doc_number: 'CN/26-27/0001',
        doc_type: 'return',
        created_at: '2026-12-15T10:00:00Z',
        party_gstin: '27AADCB2230M1Z2',
        total_amount: 1180,
        items: [
          {
            hsn_code: '6907',
            uom: 'BOX',
            qty: 1,
            taxable_value: 1000,
            gst_rate: 18,
            cgst_amount: 90,
            sgst_amount: 90,
            igst_amount: 0,
            line_total: 1180,
          },
        ],
      },
    ],
  });

  assert.equal(out.gstin, '27AABCU9603R1ZM');
  assert.equal(out.fp, '122026');
  assert.equal(out.b2b.length, 1);
  assert.equal(out.b2b[0].inv[0].idt, '10-12-2026');
  assert.equal(out.b2cs.length, 1);
  assert.equal(out.b2cs[0].sply_ty, 'INTER');
  assert.equal(out.b2cs[0].pos, '24');
  assert.equal(out.cdnr.length, 1);
  assert.equal(out.cdnr[0].nt[0].nt_dt, '15-12-2026');
  // HSN net qty: 10 + 5 - 1 = 14
  assert.equal(out.hsn.data[0].qty, 14);
  assert.equal(out.hsn.data[0].txval, 14000);
});
