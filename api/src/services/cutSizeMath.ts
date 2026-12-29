export type CutUnit = 'ft' | 'in' | 'mm';
export type RoundSlabInches = 0 | 3 | 6;

export interface CutAreaInput {
  length: number;
  width: number;
  unit: CutUnit;
  pieces: number;
  roundSlabInches?: RoundSlabInches;
}

export interface CutAreaResult {
  actualSqFt: number;
  billedSqFt: number;
  billedLenIn: number;
  billedWidIn: number;
  sizeLabel: string;
}

export interface SheetCutInput {
  sheetLengthFt?: number;
  sheetWidthFt?: number;
  cutSqFt?: number;
  offcutLengthFt?: number;
  offcutWidthFt?: number;
}

export interface SheetCutResult {
  sheetSqFt: number;
  offcutSqFt: number;
  wastageSqFt: number;
  offcutBatchCode: string | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(round2(n));
}

function toInches(val: number, unit: CutUnit): number {
  if (unit === 'ft') return val * 12;
  if (unit === 'mm') return val / 25.4;
  return val;
}

function roundUpToMultiple(val: number, multiple: number): number {
  if (multiple <= 0 || val <= 0) return val;
  return Math.ceil((val - 1e-9) / multiple) * multiple;
}

export function calculateCutArea(input: CutAreaInput): CutAreaResult {
  const length = Math.max(0, Number(input.length) || 0);
  const width = Math.max(0, Number(input.width) || 0);
  const pieces = Math.max(0, Number(input.pieces) || 0);
  const slab = input.roundSlabInches || 0;

  const lenIn = toInches(length, input.unit);
  const widIn = toInches(width, input.unit);
  const actualSqFt = round2(((lenIn * widIn) / 144) * pieces);

  const billedLenIn = slab > 0 ? round2(roundUpToMultiple(lenIn, slab)) : round2(lenIn);
  const billedWidIn = slab > 0 ? round2(roundUpToMultiple(widIn, slab)) : round2(widIn);
  const billedSqFt =
    slab > 0 ? round2(((billedLenIn * billedWidIn) / 144) * pieces) : actualSqFt;

  const pcTag = `${fmtNum(pieces)}${pieces === 1 ? 'pc' : 'pcs'}`;
  const sizeLabel =
    slab > 0 && (billedLenIn !== round2(lenIn) || billedWidIn !== round2(widIn))
      ? `${fmtNum(length)}×${fmtNum(width)}→${fmtNum(billedLenIn)}×${fmtNum(billedWidIn)} in (${pcTag}=${fmtNum(billedSqFt)} SqFt)`
      : `${fmtNum(length)}×${fmtNum(width)} ${input.unit} (${pcTag}=${fmtNum(billedSqFt)} SqFt)`;

  return {
    actualSqFt,
    billedSqFt,
    billedLenIn,
    billedWidIn,
    sizeLabel,
  };
}

export function calculateSheetCut(input: SheetCutInput): SheetCutResult {
  const sheetLengthFt = Math.max(0, Number(input.sheetLengthFt ?? 8) || 0);
  const sheetWidthFt = Math.max(0, Number(input.sheetWidthFt ?? 4) || 0);
  const cutSqFt = Math.max(0, Number(input.cutSqFt ?? 0) || 0);
  const offcutLengthFt = Math.max(0, Number(input.offcutLengthFt ?? 0) || 0);
  const offcutWidthFt = Math.max(0, Number(input.offcutWidthFt ?? 0) || 0);

  const sheetSqFt = round2(sheetLengthFt * sheetWidthFt);
  const offcutSqFt = round2(offcutLengthFt * offcutWidthFt);
  const wastageSqFt = round2(Math.max(0, sheetSqFt - cutSqFt - offcutSqFt));
  const offcutBatchCode =
    offcutLengthFt > 0 && offcutWidthFt > 0
      ? `OFFCUT-${fmtNum(offcutLengthFt)}x${fmtNum(offcutWidthFt)}ft`
      : null;

  return {
    sheetSqFt,
    offcutSqFt,
    wastageSqFt,
    offcutBatchCode,
  };
}
