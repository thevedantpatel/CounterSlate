'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  PlusCircle,
  AlertTriangle,
  X,
  ArrowRight,
  Wallet,
  History,
  Users,
  Boxes,
  RotateCcw,
  Settings,
} from 'lucide-react';
import { ClientItem } from '@/lib/types';
import { MaterialSwatch } from '@/components/ui/MaterialSwatch';
import { formatINR } from '@/lib/format';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: ClientItem[];
}

const FEATURE_SHORTCUTS = [
  { label: 'New Direct Bill / DC', keywords: 'new order bill gst challan invoice', path: '/new-order', icon: PlusCircle },
  { label: 'Quick Custom Bill (No Stock)', keywords: 'custom bill walkin no stock gst invoice freeform', path: '/new-order?mode=custom', icon: PlusCircle },
  { label: 'Sales Hub (Quotes, PI, SO, Bills)', keywords: 'sales quotation quote proforma sales order history eway unbilled dc', path: '/sales', icon: History },
  { label: 'CNC & Custom Job Cards', keywords: 'job card cnc carving custom door workshop', path: '/sales?tab=job_cards', icon: History },
  { label: 'Purchase Hub (PO, Bills, Payables)', keywords: 'purchase po supplier bill debit note payable', path: '/purchase', icon: Boxes },
  { label: 'Money, Galla & Khata', keywords: 'money cash galla upi bank expense due receipt pdc', path: '/money', icon: Wallet },
  { label: 'GST & Reports (BS, JV, Tally XML)', keywords: 'reports gst gstr1 gstr2b gstr3b tally xml pnl profit jv journal balance sheet trial balance audit', path: '/reports', icon: Settings },
  { label: 'Parties, Architects & CRM', keywords: 'parties customer dealer architect carpenter commission', path: '/parties', icon: Users },
  { label: 'Stock, Godowns & Offcuts', keywords: 'stock batch shade godown mrp dead stock audit offcut cut sheet hardware kitchen basket cement putty', path: '/stock', icon: Boxes },
  { label: 'Returns & Breakage Claims', keywords: 'returns damage breakage claim credit note', path: '/returns', icon: RotateCcw },
  { label: 'Shop & Bill Settings', keywords: 'settings template logo staff language backup import', path: '/settings', icon: Settings },
];

export function CommandPalette({ open, onClose, items }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const featureMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return FEATURE_SHORTCUTS.filter(
      (f) => f.label.toLowerCase().includes(q) || f.keywords.includes(q)
    ).slice(0, 4);
  }, [query]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 6);
    return items
      .filter((it) => {
        const aliasHit = (it.ai_aliases || []).some((a) => a.toLowerCase().includes(q));
        return (
          it.item_name.toLowerCase().includes(q) ||
          (it.brand || '').toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q) ||
          aliasHit
        );
      })
      .slice(0, 8);
  }, [items, query]);

  if (!open) return null;

  const go = (path: string) => {
    onClose();
    router.push(path);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 backdrop-blur-sm sm:items-start sm:pt-20"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:rounded-3xl sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200/80 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any feature (galla, tally, e-way) or search SKU..."
            className="min-w-0 flex-1 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none sm:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-3 sm:max-h-[65vh]">
          {featureMatches.length > 0 && (
            <div className="mb-3">
              <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C85A32]">
                Go to Feature
              </p>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {featureMatches.map((f) => {
                  const Icon = f.icon;
                  return (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => go(f.path)}
                      className="flex items-center justify-between rounded-2xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2.5 text-left text-xs font-semibold text-[#111827] transition hover:border-[#C85A32]/50 hover:bg-[#FBF1EC]"
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-[#C85A32]" />
                        {f.label}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Quick Actions
          </p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => go('/new-order')}
              className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-left text-xs font-semibold text-slate-800 transition hover:border-[#E6B8A2] hover:bg-[#FBF1EC]"
            >
              <span className="flex items-center gap-2">
                <PlusCircle className="h-4 w-4 text-[#C85A32]" />
                Create New Direct Order
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => go('/stock?filter=missing_mrp')}
              className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50/60 px-3 py-2.5 text-left text-xs font-semibold text-amber-900 transition hover:bg-amber-100/70"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                Open Missing MRP Grid
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-amber-600" />
            </button>
          </div>

          <p className="mt-4 px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Live SKU &amp; Slang Matches ({matches.length})
          </p>
          {matches.length === 0 ? (
            <p className="px-2 py-4 text-xs text-slate-500">No matching SKUs found.</p>
          ) : (
            <div className="space-y-1">
              {matches.map((it) => {
                const avail = (it.item_batches || []).reduce(
                  (sum, b) => sum + Number(b.qty_available),
                  0
                );
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => go(`/stock?q=${encodeURIComponent(it.item_name)}`)}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl px-2.5 py-2 text-left transition hover:bg-slate-50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <MaterialSwatch category={it.category} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {it.item_name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {it.brand || it.category}
                          {(it.ai_aliases || []).length > 0
                            ? ` • slang: ${(it.ai_aliases || []).slice(0, 2).join(', ')}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <div className="tabular-nums shrink-0 text-right">
                      <p className="text-xs font-bold text-slate-900">
                        {it.mrp != null ? formatINR(it.mrp) : 'Set MRP'}
                      </p>
                      <p className="text-[11px] text-emerald-700">
                        {avail} {it.base_uom}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
