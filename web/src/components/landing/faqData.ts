export const FAQS = [
  {
    q: 'Does my CA still need Tally?',
    a: 'Your counter never touches Tally again. Once a month, download Tally Prime XML v2 — it carries only pakka GST sales, credit notes, receipts, and payments, balanced to zero.',
  },
  {
    q: 'Do you store my scanned purchase bills or UPI screenshots?',
    a: 'Never. Bills, visiting cards, UPI screenshots, and voice memos are read in server RAM and dropped immediately. Your buying rates stay yours.',
  },
  {
    q: 'Can my godown boy see prices or cash?',
    a: 'No. Godown Boy Mode strips rupee amounts, margins, banks, and commissions before data even leaves the API. His phone shows just two buttons: To Dispatch and Stock & Breakage.',
  },
  {
    q: 'When I convert DCs into a GST bill, will the balance double?',
    a: 'No. Converting or clubbing challans automatically posts an offsetting credit on the memo book so your combined receivable stays exact to the rupee.',
  },
  {
    q: 'Will it work with my normal A4 office printer?',
    a: 'Yes. Every DC prints two identical copies on one A4 sheet — Customer Copy on top, Office Copy on bottom — with a dotted tear line. And it never auto-pops a print dialog.',
  },
  {
    q: 'How do E-Way Bills, out-of-state IGST, and B2B E-Invoices work?',
    a: 'CounterSlate auto-detects CGST+SGST vs out-of-state IGST from GSTIN state codes, shows state-aware Govt E-Way Bill JSON v1.03 downloads, and exports free NIC E-Invoice v1.1 JSON for B2B GST bills.',
  },
];
