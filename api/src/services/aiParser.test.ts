import assert from 'node:assert/strict';
import test from 'node:test';
import { detectCustomSizeFromText } from './aiParser';

test('detects custom CNC ft size (4x2 ft 18mm HDHMR CNC jali)', () => {
  const res = detectCustomSizeFromText('2 pcs 4x2 ft 18mm HDHMR CNC jali');
  assert.equal(res.isCustom, true);
  assert.equal(res.sizeSpec, '4x2 ft');
  assert.equal(res.sqft, 8);
});

test('detects custom door inch size (78x33 in pine flush door)', () => {
  const res = detectCustomSizeFromText('1 pc 78x33 in pine flush door');
  assert.equal(res.isCustom, true);
  assert.equal(res.sizeSpec, '78x33 in');
  assert.equal(res.sqft, 17.88);
});

test('keeps standard 8x4 ft full sheet as standard', () => {
  const res = detectCustomSizeFromText('10 sheets 8x4 ft 18mm marine ply');
  assert.equal(res.isCustom, false);
  assert.equal(res.sizeSpec, '8x4 ft');
  assert.equal(res.sqft, 32);
});

test('marks 8x4 ft with CNC keyword as custom', () => {
  const res = detectCustomSizeFromText('1 sheet 8x4 ft CNC router carving');
  assert.equal(res.isCustom, true);
  assert.equal(res.sizeSpec, '8x4 ft');
  assert.equal(res.sqft, 32);
});

test('detects mm dimensions accurately', () => {
  const res = detectCustomSizeFromText('1200x600 mm cut panel');
  assert.equal(res.isCustom, true);
  assert.equal(res.sizeSpec, '1200x600 mm');
  assert.equal(res.sqft, 7.75);
});
