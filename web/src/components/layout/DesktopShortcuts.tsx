'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Keyboard, X } from 'lucide-react';

const SHORTCUTS = [
  { key: 'F8', label: 'New Sales Bill / DC', href: '/new-order' },
  { key: 'F9', label: 'Purchase Entry & PO', href: '/purchase' },
  { key: 'F6', label: 'Receipts / Money / Khata', href: '/money' },
  { key: 'F7', label: 'Balance Sheet, JV & GST Reports', href: '/reports' },
  { key: 'F4', label: 'Stock & Godowns', href: '/stock' },
  { key: 'Shift + ?', label: 'Toggle Shortcuts Help', href: null },
];

export function DesktopShortcuts() {
  const router = useRouter();
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() || '';
      const isTyping =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape' && helpOpen) {
        setHelpOpen(false);
        return;
      }

      if (isTyping) return;

      if (e.key === 'F8') {
        e.preventDefault();
        router.push('/new-order');
      } else if (e.key === 'F9') {
        e.preventDefault();
        router.push('/purchase');
      } else if (e.key === 'F6') {
        e.preventDefault();
        router.push('/money');
      } else if (e.key === 'F7') {
        e.preventDefault();
        router.push('/reports');
      } else if (e.key === 'F4') {
        e.preventDefault();
        router.push('/stock');
      } else if (e.key === '?' && e.shiftKey) {
        e.preventDefault();
        setHelpOpen((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [router, helpOpen]);

  if (!helpOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => setHelpOpen(false)}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[#E7E4DC] bg-white p-5 shadow-2xl space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="inline-flex items-center gap-2 text-sm font-bold text-[#111827]">
            <Keyboard className="h-4 w-4 text-[#C85A32]" />
            Desktop Shortcuts (Tally / Busy Style)
          </h3>
          <button
            type="button"
            onClick={() => setHelpOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="divide-y divide-[#F0EDE6] text-xs">
          {SHORTCUTS.map((s) => (
            <div key={s.key} className="flex items-center justify-between py-2">
              <span className="text-[#5C6470]">{s.label}</span>
              <kbd className="rounded-md border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-0.5 font-mono text-[11px] font-bold text-[#111827]">
                {s.key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
