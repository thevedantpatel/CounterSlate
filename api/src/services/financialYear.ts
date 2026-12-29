function r2(n: number): number {
  return Math.round(Number(n || 0) * 100) / 100;
}

/**
 * Resolves an Indian Financial Year (April 1 -> March 31).
 * Accepts '2026-27' or defaults to current FY based on today's date in IST.
 */
export function getIndianFyRange(fyParam?: string | null, refDate?: Date): {
  fy: string;
  start: string;
  end: string;
} {
  const clean = String(fyParam || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const startYear = Number(m[1]);
    const endShort = m[2];
    const endYear = startYear + 1;
    if (String(endYear).slice(-2) === endShort) {
      return {
        fy: `${startYear}-${endShort}`,
        start: `${startYear}-04-01`,
        end: `${endYear}-03-31`,
      };
    }
  }

  const now = refDate || new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1; // 1-12
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    fy: `${startYear}-${String(endYear).slice(-2)}`,
    start: `${startYear}-04-01`,
    end: `${endYear}-03-31`,
  };
}

export interface CustomLedgerInput {
  id?: string;
  name: string;
  group: string;
  balance: number;
  dr_cr: 'Dr' | 'Cr';
}

export interface BalanceSheetLine {
  label: string;
  group: string;
  amount: number;
}

/**
 * Computes a clean CA-ready statutory Balance Sheet summary from live operational
 * figures plus user-defined Capital / Loan / Fixed Asset custom ledgers.
 */
export function computeBalanceSheet(input: {
  closingStock: number;
  sundryDebtors: number;
  customerAdvances: number;
  sundryCreditors: number;
  cashInHand: number;
  bankBalance: number;
  inputItc: number;
  outputGst: number;
  rcmPayable: number;
  tdsPayable: number;
  netProfit: number;
  customLedgers: CustomLedgerInput[];
}): {
  assets: BalanceSheetLine[];
  liabilities: BalanceSheetLine[];
  totalAssets: number;
  totalLiabilities: number;
  difference: number;
} {
  const assets: BalanceSheetLine[] = [];
  const liabilities: BalanceSheetLine[] = [];

  if (input.closingStock > 0.01) {
    assets.push({ label: 'Closing Stock (Inventory)', group: 'Current Assets', amount: r2(input.closingStock) });
  }
  if (input.sundryDebtors > 0.01) {
    assets.push({ label: 'Sundry Debtors (Receivables)', group: 'Current Assets', amount: r2(input.sundryDebtors) });
  }
  if (input.cashInHand > 0.01) {
    assets.push({ label: 'Cash-in-Hand (Galla)', group: 'Cash & Bank', amount: r2(input.cashInHand) });
  } else if (input.cashInHand < -0.01) {
    liabilities.push({ label: 'Cash Overdraft / Shortfall', group: 'Current Liabilities', amount: r2(Math.abs(input.cashInHand)) });
  }
  if (input.bankBalance > 0.01) {
    assets.push({ label: 'Bank Accounts', group: 'Cash & Bank', amount: r2(input.bankBalance) });
  } else if (input.bankBalance < -0.01) {
    liabilities.push({ label: 'Bank CC / Overdraft', group: 'Loans (Liability)', amount: r2(Math.abs(input.bankBalance)) });
  }

  const netGst = r2(input.outputGst - input.inputItc);
  if (netGst > 0.01) {
    liabilities.push({ label: 'Net GST Payable (Output − ITC)', group: 'Duties & Taxes', amount: netGst });
  } else if (netGst < -0.01) {
    assets.push({ label: 'GST Input Tax Credit (Balance)', group: 'Current Assets', amount: r2(Math.abs(netGst)) });
  }

  if (input.sundryCreditors > 0.01) {
    liabilities.push({ label: 'Sundry Creditors (Payables)', group: 'Current Liabilities', amount: r2(input.sundryCreditors) });
  }
  if (input.customerAdvances > 0.01) {
    liabilities.push({ label: 'Customer Advances', group: 'Current Liabilities', amount: r2(input.customerAdvances) });
  }
  if (input.rcmPayable > 0.01) {
    liabilities.push({ label: 'RCM GST Payable (Freight/GTA)', group: 'Duties & Taxes', amount: r2(input.rcmPayable) });
  }
  if (input.tdsPayable > 0.01) {
    liabilities.push({ label: 'TDS Payable (194C / 194Q)', group: 'Duties & Taxes', amount: r2(input.tdsPayable) });
  }

  if (input.netProfit > 0.01) {
    liabilities.push({ label: 'Net Profit (Current FY)', group: 'Capital Account', amount: r2(input.netProfit) });
  } else if (input.netProfit < -0.01) {
    assets.push({ label: 'Net Loss (Current FY)', group: 'Profit & Loss A/c', amount: r2(Math.abs(input.netProfit)) });
  }

  for (const cl of input.customLedgers || []) {
    const amt = r2(Math.abs(Number(cl.balance || 0)));
    if (amt <= 0.01) continue;
    if (cl.dr_cr === 'Dr') {
      assets.push({ label: cl.name, group: cl.group, amount: amt });
    } else {
      liabilities.push({ label: cl.name, group: cl.group, amount: amt });
    }
  }

  const totalAssets = r2(assets.reduce((s, a) => s + a.amount, 0));
  const totalLiabilities = r2(liabilities.reduce((s, l) => s + l.amount, 0));
  const difference = r2(totalAssets - totalLiabilities);

  return { assets, liabilities, totalAssets, totalLiabilities, difference };
}
