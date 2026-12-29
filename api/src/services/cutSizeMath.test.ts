import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCutArea, calculateSheetCut } from './cutSizeMath';

test('calculateCutArea computes 2x2 ft CNC piece accurately', () => {
  const res = calculateCutArea({ length: 2, width: 2, unit: 'ft', pieces: 1 });
  assert.equal(res.actualSqFt, 4);
  assert.equal(res.billedSqFt, 4);
  assert.equal(res.sizeLabel, '2×2 ft (1pc=4 SqFt)');
});

test('calculateCutArea applies 3-inch door/ply rounding correctly', () => {
  const res = calculateCutArea({
    length: 78,
    width: 33,
    unit: 'in',
    pieces: 2,
    roundSlabInches: 3,
  });
  assert.equal(res.billedLenIn, 78);
  assert.equal(res.billedWidIn, 33);
  assert.equal(res.actualSqFt, 35.75);
  assert.equal(res.billedSqFt, 35.75);

  const rounded = calculateCutArea({
    length: 79,
    width: 34,
    unit: 'in',
    pieces: 2,
    roundSlabInches: 3,
  });
  assert.equal(rounded.billedLenIn, 81);
  assert.equal(rounded.billedWidIn, 36);
  assert.equal(rounded.billedSqFt, 40.5);
  assert.match(rounded.sizeLabel, /79×34→81×36 in \(2pcs=40\.5 SqFt\)/);
});

test('calculateCutArea converts 600x600 mm to SqFt', () => {
  const res = calculateCutArea({ length: 600, width: 600, unit: 'mm', pieces: 1 });
  assert.ok(res.actualSqFt > 3.85 && res.actualSqFt < 3.9);
  assert.equal(res.billedSqFt, res.actualSqFt);
});

test('calculateSheetCut tracks offcut batch code and wastage on 8x4 sheet', () => {
  const res = calculateSheetCut({
    sheetLengthFt: 8,
    sheetWidthFt: 4,
    cutSqFt: 4,
    offcutLengthFt: 6,
    offcutWidthFt: 4,
  });
  assert.equal(res.sheetSqFt, 32);
  assert.equal(res.offcutSqFt, 24);
  assert.equal(res.wastageSqFt, 4);
  assert.equal(res.offcutBatchCode, 'OFFCUT-6x4ft');
});
