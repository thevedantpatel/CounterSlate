import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBulkItemsFile, parseBulkPartiesFile } from './bulkImporter';

test('parseBulkItemsFile parses CSV exports from Busy/Miracle with flexible headers', async () => {
  const csv = [
    'Item Name,Brand,Category,HSN Code,GST %,MRP,Unit,Opening Qty,Shade',
    '"Kajaria 2x2 Ivory",Kajaria,Tiles,6907,18,1450,Box,45,B4',
    '"Fevicol Marine 20kg",Pidilite,Glue,3506,18,3200,Bucket,12,',
  ].join('\n');

  const rows = await parseBulkItemsFile(Buffer.from(csv, 'utf8'), 'busy-items.csv');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].item_name, 'Kajaria 2x2 Ivory');
  assert.equal(rows[0].hsn_code, '6907');
  assert.equal(rows[0].mrp, 1450);
  assert.equal(rows[0].opening_qty, 45);
  assert.equal(rows[0].shade_code, 'B4');
  assert.equal(rows[1].shade_code, 'STD');
});

test('parseBulkPartiesFile parses Tally Master XML Sundry Debtors & skips internal ledgers', async () => {
  const xml = `
    <ENVELOPE>
      <STOCKITEM NAME="CenturyPly 18mm">
        <PARENT>Plywood</PARENT>
        <BASEUNITS>Sheet</BASEUNITS>
        <HSNCODE>4412</HSNCODE>
        <GSTRATE>18</GSTRATE>
        <OPENINGBALANCE>25 Sheet</OPENINGBALANCE>
      </STOCKITEM>
      <LEDGER NAME="Sharma Interiors">
        <PARENT>Sundry Debtors</PARENT>
        <PARTYGSTIN>27AAECS1234F1Z5</PARTYGSTIN>
        <LEDSTATENAME>Maharashtra</LEDSTATENAME>
        <LEDGERMOBILE>9822012345</LEDGERMOBILE>
        <OPENINGBALANCE>-45000.00</OPENINGBALANCE>
      </LEDGER>
      <LEDGER NAME="CGST Output">
        <PARENT>Duties &amp; Taxes</PARENT>
      </LEDGER>
    </ENVELOPE>
  `;

  const items = await parseBulkItemsFile(Buffer.from(xml, 'utf8'), 'tally-masters.xml');
  assert.equal(items.length, 1);
  assert.equal(items[0].item_name, 'CenturyPly 18mm');
  assert.equal(items[0].opening_qty, 25);

  const parties = await parseBulkPartiesFile(Buffer.from(xml, 'utf8'), 'tally-masters.xml');
  assert.equal(parties.length, 1);
  assert.equal(parties[0].name, 'Sharma Interiors');
  assert.equal(parties[0].gstin, '27AAECS1234F1Z5');
  assert.equal(parties[0].opening_balance, 45000);
});
