import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWeightedAvgCost,
  convertToBaseQty,
  checkCreditLimit,
} from './inventoryMath';

test('computeWeightedAvgCost blends existing positive stock with incoming stock', () => {
  const avg = computeWeightedAvgCost(10, 100, 10, 140);
  assert.equal(avg, 120);

  const blended = computeWeightedAvgCost(3, 50, 2, 80);
  assert.equal(blended, 62);
});

test('computeWeightedAvgCost resets cleanly when current stock is zero or negative', () => {
  assert.equal(computeWeightedAvgCost(0, 100, 5, 150), 150);
  assert.equal(computeWeightedAvgCost(-4, 90, 10, 125.5), 125.5);
  assert.equal(computeWeightedAvgCost(10, 0, 5, 200), 200);
});

test('computeWeightedAvgCost preserves current avg when addedQty is non-positive', () => {
  assert.equal(computeWeightedAvgCost(10, 88.25, 0, 200), 88.25);
});

test('convertToBaseQty converts secondary UOM to base UOM accurately', () => {
  assert.equal(convertToBaseQty(5, true, 12), 60);
  assert.equal(convertToBaseQty(2.5, true, 1.44), 3.6);
  assert.equal(convertToBaseQty(5, false, 12), 5);
  assert.equal(convertToBaseQty(5, true, 0), 5);
});

test('checkCreditLimit enforces limit accurately and allows unlimited when null/0', () => {
  assert.deepEqual(checkCreditLimit(null, 50000, 25000), {
    exceeded: false,
    projectedDue: 75000,
    excessAmount: 0,
  });
  assert.deepEqual(checkCreditLimit(0, 50000, 25000), {
    exceeded: false,
    projectedDue: 75000,
    excessAmount: 0,
  });
  assert.deepEqual(checkCreditLimit(100000, 75000, 25000), {
    exceeded: false,
    projectedDue: 100000,
    excessAmount: 0,
  });
  assert.deepEqual(checkCreditLimit(100000, 80000, 35000), {
    exceeded: true,
    projectedDue: 115000,
    excessAmount: 15000,
  });
});
