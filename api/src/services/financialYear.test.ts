import test from 'node:test';
import assert from 'node:assert/strict';
import { getIndianFyRange, computeBalanceSheet } from './financialYear';

test('getIndianFyRange parses explicit FY and computes current FY across Apr 1 boundary', () => {
  assert.deepEqual(getIndianFyRange('2025-26'), {
    fy: '2025-26',
    start: '2025-04-01',
    end: '2026-03-31',
  });
  assert.deepEqual(getIndianFyRange(undefined, new Date('2026-12-29T00:00:00Z')), {
    fy: '2026-27',
    start: '2026-04-01',
    end: '2027-03-31',
  });
  assert.deepEqual(getIndianFyRange(undefined, new Date('2026-02-15T00:00:00Z')), {
    fy: '2025-26',
    start: '2025-04-01',
    end: '2026-03-31',
  });
});

test('computeBalanceSheet classifies assets, liabilities, custom ledgers, GST, RCM/TDS, and net profit', () => {
  const bs = computeBalanceSheet({
    closingStock: 50000,
    sundryDebtors: 30000,
    customerAdvances: 5000,
    sundryCreditors: 20000,
    cashInHand: 10000,
    bankBalance: 40000,
    inputItc: 2000,
    outputGst: 5000,
    rcmPayable: 500,
    tdsPayable: 1500,
    netProfit: 18000,
    customLedgers: [
      { name: 'Owner Capital', group: 'Capital Account', balance: 80000, dr_cr: 'Cr' },
      { name: 'Godown Forklift', group: 'Fixed Assets', balance: 25000, dr_cr: 'Dr' },
    ],
  });

  // Assets: 50k + 30k + 10k + 40k + 25k = 155,000
  assert.equal(bs.totalAssets, 155000);
  // Liabilities: 3k (net GST) + 20k + 5k + 0.5k + 1.5k + 18k + 80k = 128,000
  assert.equal(bs.totalLiabilities, 128000);
  assert.equal(bs.difference, 27000);
});
