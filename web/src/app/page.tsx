import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Lock } from 'lucide-react';
import { LandingNavbar } from '@/components/landing/LandingNavbar';
import { CounterDayWalkthrough } from '@/components/landing/CounterDayWalkthrough';
import { PricingSection } from '@/components/landing/PricingSection';
import { FaqSection } from '@/components/landing/FaqSection';
import { FAQS } from '@/components/landing/faqData';
import { CounterSlateLogo } from '@/components/ui/CounterSlateLogo';

export const metadata: Metadata = {
  title: 'CounterSlate — Billing, Stock & Khata Software for Indian Building-Material Counters',
  description:
    'Turn Hinglish WhatsApp orders into 2-copy A4 delivery challans & GST bills in 15 seconds. Dual-Book Khata with zero double-counting, evening galla closing, Godown Boy privacy lock, free E-Way Bill JSON & Tally Prime XML v2.',
  alternates: {
    canonical: 'https://www.counterslate.in',
  },
};

const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://www.counterslate.in/#organization',
      name: 'CounterSlate',
      url: 'https://www.counterslate.in',
      logo: {
        '@type': 'ImageObject',
        url: 'https://www.counterslate.in/icon-512.png',
        width: 512,
        height: 512,
      },
      areaServed: {
        '@type': 'Country',
        name: 'India',
      },
    },
    {
      '@type': 'WebSite',
      '@id': 'https://www.counterslate.in/#website',
      url: 'https://www.counterslate.in',
      name: 'CounterSlate',
      inLanguage: 'en-IN',
      publisher: { '@id': 'https://www.counterslate.in/#organization' },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': 'https://www.counterslate.in/#software',
      name: 'CounterSlate',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Wholesale Distribution Billing, Inventory & Khata ERP',
      operatingSystem: 'Web, Android, iOS, Windows, macOS',
      url: 'https://www.counterslate.in',
      inLanguage: ['en-IN', 'hi-IN', 'mr-IN', 'gu-IN'],
      description:
        'Counter billing, Hinglish WhatsApp AI orders, shade/batch stock locking, 2-copy A4 delivery challans, Dual-Book Khata, evening galla closing, E-Way Bill JSON & Tally Prime XML v2 for Indian building-material distributors.',
      featureList: [
        'Hinglish WhatsApp order parsing in 15 seconds',
        '2-copy A4 tear-sheet Delivery Challans & GST Tax Invoices',
        'Tile shade & laminate batch atomic stock locking',
        'Dual-Book Khata (GST + Memo) with zero double-counting',
        'Cash, UPI, Bank accounts & evening Galla closing',
        'Godown Boy price-privacy mode',
        'Free Govt E-Way Bill JSON v1.03 & NIC E-Invoice v1.1 JSON',
        '1-click Tally Prime XML v2 & GSTR-1 export for CAs',
      ],
      offers: [
        {
          '@type': 'Offer',
          name: 'Standard Counter (Yearly)',
          price: '8999',
          priceCurrency: 'INR',
          url: 'https://www.counterslate.in/#pricing',
          availability: 'https://schema.org/InStock',
        },
        {
          '@type': 'Offer',
          name: 'Pro Distribution (Yearly)',
          price: '17999',
          priceCurrency: 'INR',
          url: 'https://www.counterslate.in/#pricing',
          availability: 'https://schema.org/InStock',
        },
      ],
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://www.counterslate.in/#faq-schema',
      mainEntity: FAQS.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ],
};

const LEDGER_ROWS = [
  {
    job: 'WhatsApp Hinglish orders & voice notes',
    diary: 'Read & re-type by hand',
    legacy: 'Not supported',
    cs: '15 sec + learns slang',
  },
  {
    job: '2-copy A4 tear-sheet DC (Vehicle No. blank)',
    diary: 'Carbon pad',
    legacy: 'Clunky templates',
    cs: 'Built in, manual print',
  },
  {
    job: 'Tile shade / laminate batch lock',
    diary: 'Hope godown remembers',
    legacy: 'Free-text note',
    cs: 'Atomic stock lock',
  },
  {
    job: 'Pakka GST + Kaccha Memo reconciliation',
    diary: 'Two separate diaries',
    legacy: 'Double-count risk',
    cs: 'Auto offset on bill',
  },
  {
    job: 'Architect & carpenter secret commission',
    diary: 'Personal pocket book',
    legacy: 'Visible to staff',
    cs: 'Hidden from all PDFs',
  },
  {
    job: 'Godown boy price privacy',
    diary: 'Paper slips',
    legacy: 'Shows rates & totals',
    cs: 'Zero ₹ sent from API',
  },
  {
    job: 'Monthly Tally XML for CA',
    diary: 'Shoebox of bills',
    legacy: 'Manual re-entry',
    cs: '1 GST-only XML file',
  },
];

export default function MarketingHomePage() {
  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#111827]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
      />
      <LandingNavbar />

      <main>
        {/* BOLD FINTECH HERO */}
        <section className="relative overflow-hidden px-4 pb-16 pt-10 sm:px-6 sm:pb-24 sm:pt-16">
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-10">
            {/* Left Copy Column */}
            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#E7E4DC] bg-white px-3.5 py-1.5 shadow-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span className="font-ledger text-[10px] font-semibold uppercase tracking-[0.16em] text-[#111827]">
                  Tiles · Plywood · Pipes · Sanitary · Hardware
                </span>
              </div>

              <h1 className="mt-5 text-4xl font-extrabold leading-[1.03] tracking-[-0.035em] text-[#111827] sm:text-6xl lg:text-[64px]">
                WhatsApp to A4 Challan in{' '}
                <span className="text-[#C85A32]">15 seconds.</span>
              </h1>

              <p className="mt-5 max-w-xl text-base leading-relaxed text-[#5C6470] sm:text-lg">
                Your counter runs on WhatsApp, cash, and trust. Lock tile shades, separate Pakka GST
                from Kaccha Memo with zero double-counting, and close your evening galla to the exact rupee.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <Link
                  href="/login"
                  className="inline-flex h-12 items-center gap-2 rounded-full bg-[#111827] px-7 text-sm font-bold text-white shadow-lg shadow-[#111827]/15 transition hover:bg-[#C85A32]"
                >
                  Open Your Counter Free
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#day"
                  className="inline-flex h-12 items-center gap-2 rounded-full border border-[#DEDAD0] bg-white px-6 text-sm font-bold text-[#111827] transition hover:bg-[#F3F1EB]"
                >
                  Try Interactive Demo ↓
                </a>
              </div>

              <div className="mt-10 grid max-w-xl grid-cols-3 gap-3">
                <div className="rounded-2xl border border-[#E7E4DC] bg-white p-3.5 shadow-xs">
                  <p className="font-ledger text-xl font-bold text-[#111827] sm:text-2xl">15 sec</p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#5C6470]">WhatsApp → Locked DC</p>
                </div>
                <div className="rounded-2xl border border-[#E7E4DC] bg-white p-3.5 shadow-xs">
                  <p className="font-ledger text-xl font-bold text-emerald-600 sm:text-2xl">₹0 Leak</p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#5C6470]">Godown Price Lock</p>
                </div>
                <div className="rounded-2xl border border-[#E7E4DC] bg-white p-3.5 shadow-xs">
                  <p className="font-ledger text-xl font-bold text-[#C85A32] sm:text-2xl">1-Click</p>
                  <p className="mt-0.5 text-[11px] font-medium text-[#5C6470]">Tally XML + E-Way</p>
                </div>
              </div>
            </div>

            {/* Right Tactile Obsidian Stage + Printed A4 2-Copy Tear-Sheet DC */}
            <div className="lg:col-span-5">
              <div className="relative mx-auto max-w-md rounded-3xl bg-[#0B0F17] p-4 shadow-[0_32px_80px_-24px_rgba(11,15,23,0.45)] ring-1 ring-white/10 sm:p-5">
                {/* Live Fintech Status Bar */}
                <div className="mb-3 flex items-center justify-between px-1 text-[10px] font-semibold text-slate-400">
                  <span className="inline-flex items-center gap-1.5 text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    LIVE COUNTER PREVIEW
                  </span>
                  <span className="font-ledger text-slate-400">A4 2-COPY DC</span>
                </div>

                {/* Floating real WhatsApp slip */}
                <div className="relative z-10 -mb-3 ml-1 mr-6 rounded-2xl rounded-bl-sm border border-emerald-400/30 bg-[#141B29] px-4 py-3 text-white shadow-lg">
                  <p className="font-ledger text-[10px] uppercase tracking-wider text-emerald-400">
                    WhatsApp · 10:31 AM
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-slate-100">
                    &ldquo;20 box kajaria 2x2 ivory B4 + 4 balti fevicol — Sharma site&rdquo;
                  </p>
                </div>

                {/* Printed A4 2-copy sheet */}
                <div className="overflow-hidden rounded-xl border border-[#D8D3C8] bg-white shadow-[0_30px_70px_-30px_rgba(17,24,39,0.28)]">
                  {/* Top Half: Customer / Delivery Copy */}
                  <div className="p-5 pb-4">
                    <div className="flex items-start justify-between gap-2 border-b border-[#111827] pb-2.5">
                      <div>
                        <p className="text-xs font-extrabold uppercase tracking-wide text-[#111827]">
                          Mehta Traders
                        </p>
                        <p className="text-[10px] text-[#5C6470]">Delivery Challan · Shade Locked</p>
                      </div>
                      <div className="text-right">
                        <span className="font-ledger rounded bg-[#111827] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white">
                          Customer Copy
                        </span>
                        <p className="font-ledger mt-1 text-[10px] font-semibold text-[#111827]">
                          DC/26-27/0142
                        </p>
                      </div>
                    </div>

                    <div className="mt-2.5 flex justify-between text-[10px] text-[#5C6470]">
                      <span>
                        To: <strong className="text-[#111827]">Sharma Interiors</strong>
                      </span>
                      <span className="font-ledger">26 Dec 2026</span>
                    </div>

                    <div className="mt-3 divide-y divide-[#F0EDE6] border-y border-[#E7E4DC] text-[11px]">
                      <div className="flex items-center justify-between gap-2 py-2">
                        <span className="font-medium text-[#111827]">
                          Kajaria 2×2 GVT Ivory <span className="text-[#5C6470]">(B4)</span>
                        </span>
                        <span className="font-ledger shrink-0 whitespace-nowrap font-semibold text-[#111827]">20 Box</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 py-2">
                        <span className="font-medium text-[#111827]">Fevicol Marine 20kg</span>
                        <span className="font-ledger shrink-0 whitespace-nowrap font-semibold text-[#111827]">4 Bucket</span>
                      </div>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between text-[10px] text-[#5C6470]">
                      <span>
                        Vehicle No.:{' '}
                        <em className="font-editorial border-b border-dashed border-[#9CA3AF] px-1.5 text-sm text-[#1E3A8A]">
                          MH-31-CB-4821
                        </em>
                      </span>
                      <span>Gate Check ✓</span>
                    </div>
                  </div>

                  {/* Real A4 Perforation Cut Line */}
                  <div className="relative flex items-center bg-[#FAF9F6] px-4 py-1.5">
                    <div className="flex-1 border-t border-dashed border-[#9CA3AF]" />
                    <span className="font-ledger mx-2.5 whitespace-nowrap text-[9px] uppercase tracking-[0.18em] text-[#5C6470]">
                      ✂ Tear along dotted line ✂
                    </span>
                    <div className="flex-1 border-t border-dashed border-[#9CA3AF]" />
                  </div>

                  {/* Bottom Half: Office / Billing Copy */}
                  <div className="bg-[#FDFCFA] p-5 pt-4">
                    <div className="flex items-center justify-between">
                      <span className="font-ledger rounded bg-[#F3F1EB] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#111827]">
                        Office / Billing Copy
                      </span>
                      <span className="font-ledger text-[10px] font-semibold text-[#5C6470]">
                        DC/26-27/0142
                      </span>
                    </div>

                    <div className="mt-3 flex items-end justify-between gap-3">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#C85A32]">
                        <Lock className="h-3 w-3 shrink-0" /> ₹1,480 arch. comm. kept private
                      </span>
                      <div className="shrink-0 text-right">
                        <p className="whitespace-nowrap text-[10px] font-bold uppercase tracking-wide text-[#111827]">
                          for Mehta Traders
                        </p>
                        <p className="mt-2.5 text-[9px] text-[#5C6470]">Authorised Signatory</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* INTERACTIVE "A DAY AT A REAL COUNTER" */}
        <CounterDayWalkthrough />

        {/* FULL-BLEED DARK OBSIDIAN BENTO PROMISES */}
        <section className="bg-[#0B0F17] py-20 text-white sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <p className="font-ledger text-[11px] uppercase tracking-[0.2em] text-emerald-400">
              Three promises legacy software refuses to make
            </p>
            <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
              <div className="rounded-3xl border border-white/10 bg-[#141B29] p-7 transition hover:border-emerald-400/40">
                <span className="font-ledger inline-flex rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-400">
                  ZERO ₹ LEAK
                </span>
                <h3 className="mt-4 text-2xl font-extrabold leading-tight tracking-tight text-white">
                  Your godown boy never sees a single rupee.
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-slate-400">
                  Prices, buying costs, bank balances, and commissions are stripped at the server before anything reaches his phone.
                </p>
              </div>
              <div className="rounded-3xl border border-white/10 bg-[#141B29] p-7 transition hover:border-[#C85A32]/50">
                <span className="font-ledger inline-flex rounded-full bg-[#C85A32]/20 px-2.5 py-1 text-[10px] font-semibold text-[#F28C66]">
                  RAM-ONLY AI
                </span>
                <h3 className="mt-4 text-2xl font-extrabold leading-tight tracking-tight text-white">
                  Your purchase bills vanish from memory.
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-slate-400">
                  Supplier PDFs, visiting cards, UPI screenshots, and voice notes are read in server RAM and dropped immediately.
                </p>
              </div>
              <div className="rounded-3xl border border-white/10 bg-[#141B29] p-7 transition hover:border-sky-400/40">
                <span className="font-ledger inline-flex rounded-full bg-sky-500/15 px-2.5 py-1 text-[10px] font-semibold text-sky-300">
                  1-CLICK TALLY
                </span>
                <h3 className="mt-4 text-2xl font-extrabold leading-tight tracking-tight text-white">
                  Your kaccha memo never leaks into Tally.
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-slate-400">
                  Tally Prime XML v2 exports strictly pakka GST vouchers, mathematically balanced to ₹0.00 before download.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ARCHITECTURAL RULED LEDGER COMPARISON */}
        <section id="compare" className="scroll-mt-20 bg-[#FAF9F6] py-20 sm:py-28">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-xl">
              <p className="font-ledger text-[11px] font-medium uppercase tracking-[0.2em] text-[#C85A32]">
                Honest comparison
              </p>
              <h2 className="mt-3 text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] text-[#111827] sm:text-5xl">
                Built for trade counters, not back-room accountants.
              </h2>
            </div>

            {/* Desktop ruled ledger table */}
            <div className="mt-12 hidden overflow-x-auto md:block">
              <table className="w-full min-w-[660px] border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#111827]">
                    <th className="py-3 pr-4 text-xs font-bold uppercase tracking-wider text-[#5C6470]">
                      Daily job
                    </th>
                    <th className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-[#5C6470]">
                      Paper diaries
                    </th>
                    <th className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-[#5C6470]">
                      Tally / Vyapar / Busy
                    </th>
                    <th className="py-3 pl-4 text-xs font-bold uppercase tracking-wider text-[#C85A32]">
                      CounterSlate
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DEDAD0]">
                  {LEDGER_ROWS.map((r) => (
                    <tr key={r.job}>
                      <td className="py-4 pr-4 text-sm font-semibold text-[#111827]">{r.job}</td>
                      <td className="px-4 py-4 text-sm text-[#5C6470]">{r.diary}</td>
                      <td className="px-4 py-4 text-sm text-[#5C6470]">{r.legacy}</td>
                      <td className="font-ledger py-4 pl-4 text-xs font-semibold text-[#111827]">
                        {r.cs}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile stacked comparison cards so CounterSlate is never cut off */}
            <div className="mt-10 space-y-3 md:hidden">
              {LEDGER_ROWS.map((r) => (
                <div key={r.job} className="rounded-2xl border border-[#DEDAD0] bg-white p-4 space-y-2.5">
                  <h3 className="text-sm font-bold text-[#111827]">{r.job}</h3>
                  <div className="rounded-xl border border-[#F2D5C8] bg-[#FBF1EC] px-3 py-2">
                    <p className="font-ledger text-[10px] font-semibold uppercase tracking-wider text-[#C85A32]">
                      CounterSlate
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-[#111827]">{r.cs}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-0.5 text-[11px] text-[#5C6470]">
                    <div>
                      <p className="font-semibold uppercase tracking-wide text-[9px] text-slate-400">Paper diaries</p>
                      <p className="mt-0.5">{r.diary}</p>
                    </div>
                    <div>
                      <p className="font-semibold uppercase tracking-wide text-[9px] text-slate-400">Tally / Vyapar / Busy</p>
                      <p className="mt-0.5">{r.legacy}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <PricingSection />
        <FaqSection />

        {/* QUIET EDITORIAL CLOSING */}
        <section className="border-t border-[#E7E4DC] bg-[#FAF9F6] px-4 py-24 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-4xl text-center">
            <h2 className="text-4xl font-extrabold leading-[1.06] tracking-[-0.03em] text-[#111827] sm:text-6xl">
              Stop reconciling your shop at 10 PM.
            </h2>
            <p className="mx-auto mt-5 max-w-xl text-base text-[#5C6470]">
              Start in 30 seconds with your mobile number — or send us your Tally, Vyapar, Busy, or
              Excel sheets and we&apos;ll migrate your SKUs, parties &amp; opening balances in 48 hours free.
            </p>
            <div className="mt-9">
              <Link
                href="/login"
                className="inline-flex h-13 items-center gap-2 rounded-full bg-[#111827] px-9 py-3.5 text-sm font-bold text-white shadow-lg shadow-[#111827]/15 transition hover:bg-[#C85A32]"
              >
                Open Your Counter Free
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E7E4DC] bg-white py-10">
        <div className="mx-auto max-w-6xl px-4 pb-8 sm:px-6">
          <div className="rounded-2xl border border-[#E7E4DC] bg-[#FAF9F6] p-6 sm:p-7">
            <p className="font-ledger text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C85A32]">
              GST Billing · Inventory Management · Khata &amp; Accounting Software
            </p>
            <h2 className="mt-2 text-base font-bold text-[#111827] sm:text-lg">
              All-in-one billing, stock management &amp; wholesale CRM for Indian building-material distributors
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#5C6470] sm:text-sm">
              CounterSlate replaces manual diaries, Excel sheets, and clunky desktop tools for{' '}
              <strong className="font-semibold text-[#111827]">
                tiles, ceramic, plywood, laminates, veneer, doors, pipes, sanitaryware, adhesives, and hardware wholesalers
              </strong>
              . Manage WhatsApp order intake, 2-copy A4 delivery challans, shade and batch godown stock,
              GST &amp; IGST tax invoices, free Govt E-Way Bill &amp; E-Invoice JSON, dual-book khata
              accounting, evening cash galla closing, party CRM, and 1-click Tally Prime XML v2 export
              for your CA.
            </p>
          </div>
        </div>

        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 sm:flex-row sm:px-6">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <CounterSlateLogo variant="full" theme="light" size={28} />
            <span className="text-xs text-[#5C6470]">· Made in India for building-material distributors</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-5 text-xs font-medium text-[#5C6470]">
            <a href="#day" className="hover:text-[#111827]">A Day on CounterSlate</a>
            <a href="#compare" className="hover:text-[#111827]">Compare</a>
            <a href="#pricing" className="hover:text-[#111827]">Pricing</a>
            <a href="#faq" className="hover:text-[#111827]">FAQ</a>
            <a href="mailto:support@counterslate.in" className="hover:text-[#111827]">support@counterslate.in</a>
            <Link href="/login" className="font-semibold text-[#111827]">Sign In</Link>
          </div>
        </div>
        <div className="mx-auto mt-6 flex max-w-6xl flex-wrap items-center justify-center gap-4 border-t border-[#F0EDE6] px-4 pt-5 text-[11px] text-[#5C6470] sm:justify-between sm:px-6">
          <span>© {new Date().getFullYear()} CounterSlate · RAM-only AI processing · Zero ad tracking</span>
          <span>GST &amp; Tally Prime XML v2 compatible · Privacy &amp; Terms available on request</span>
        </div>
      </footer>
    </div>
  );
}
