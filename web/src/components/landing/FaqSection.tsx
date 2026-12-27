'use client';

import { useState } from 'react';

import { FAQS } from './faqData';

export function FaqSection() {
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  return (
    <section id="faq" className="scroll-mt-20 border-t border-[#E7E4DC] bg-white py-20 sm:py-28">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 sm:px-6 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className="font-ledger text-[11px] font-medium uppercase tracking-[0.2em] text-[#C85A32]">
            Straight answers
          </p>
          <h2 className="font-editorial mt-3 text-4xl leading-[1.06] tracking-[-0.02em] text-[#111827]">
            Questions from real trade counters.
          </h2>
        </div>

        <div className="divide-y divide-[#E7E4DC] border-y border-[#E7E4DC] lg:col-span-8">
          {FAQS.map((item, idx) => {
            const open = openIdx === idx;
            return (
              <div key={item.q} className="py-5">
                <button
                  type="button"
                  onClick={() => setOpenIdx(open ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 rounded-xl px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C85A32]/40"
                  aria-expanded={open}
                >
                  <span className="text-base font-semibold text-[#111827]">{item.q}</span>
                  <span className="font-ledger shrink-0 text-lg text-[#C85A32]">
                    {open ? '−' : '+'}
                  </span>
                </button>
                {open && (
                  <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#5C6470]">{item.a}</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
