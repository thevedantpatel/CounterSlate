function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Computes weighted average purchase cost per base unit after receiving new stock.
 * If existing stock is zero or negative, resets cleanly to the incoming unit cost.
 */
export function computeWeightedAvgCost(
  currentQty: number,
  currentAvgCost: number,
  addedQty: number,
  addedUnitCost: number
): number {
  const safeAddedQty = Number(addedQty || 0);
  const safeAddedCost = Math.max(0, Number(addedUnitCost || 0));
  if (safeAddedQty <= 0) {
    return round2(Math.max(0, Number(currentAvgCost || 0)));
  }

  const safeCurrentQty = Number(currentQty || 0);
  const safeCurrentCost = Math.max(0, Number(currentAvgCost || 0));

  if (safeCurrentQty <= 0 || safeCurrentCost <= 0) {
    return round2(safeAddedCost);
  }

  const totalValue = safeCurrentQty * safeCurrentCost + safeAddedQty * safeAddedCost;
  const totalQty = safeCurrentQty + safeAddedQty;
  return round2(totalValue / totalQty);
}

/**
 * Converts a line quantity entered in secondary UOM (e.g. Boxes) to base UOM (e.g. Pcs).
 */
export function convertToBaseQty(
  qty: number,
  useSecondaryUom: boolean,
  conversionFactor: number
): number {
  const safeQty = Number(qty || 0);
  const safeFactor = Number(conversionFactor || 1);
  if (!useSecondaryUom || !Number.isFinite(safeFactor) || safeFactor <= 0) {
    return round3(safeQty);
  }
  return round3(safeQty * safeFactor);
}

/**
 * Checks whether adding a new bill exceeds the party's credit limit.
 */
export function checkCreditLimit(
  creditLimit: number | null | undefined,
  currentNetDue: number,
  newBillAmount: number
): { exceeded: boolean; projectedDue: number; excessAmount: number } {
  const limit = Number(creditLimit || 0);
  const due = Number(currentNetDue || 0);
  const bill = Number(newBillAmount || 0);
  const projectedDue = round2(due + bill);

  if (!Number.isFinite(limit) || limit <= 0) {
    return { exceeded: false, projectedDue, excessAmount: 0 };
  }

  const excessAmount = round2(Math.max(0, projectedDue - limit));
  return {
    exceeded: projectedDue > limit + 0.01,
    projectedDue,
    excessAmount,
  };
}
