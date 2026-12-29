'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  MessageSquare,
  ShoppingBag,
  ReceiptText,
  Wallet,
  Users,
  Boxes,
  BarChart3,
  Settings,
  Search,
  LogOut,
  Plus,
} from 'lucide-react';
import { ClientRecord, StaffProfile } from '@/lib/types';
import { CounterSlateLogo } from '@/components/ui/CounterSlateLogo';
import { useI18n } from '@/lib/i18n';
import { apiFetch, setActiveClientId } from '@/lib/api';

interface MidnightSidebarProps {
  client: ClientRecord;
  staff: StaffProfile;
  pricingEnabled: boolean;
  pendingDraftCount: number;
  missingMrpCount: number;
  onOpenCommandPalette: () => void;
  onToggleEinvoice: () => void;
  onTogglePricing: () => void;
  onExportTally: () => void;
  onSignOut: () => void;
}

export function MidnightSidebar({
  client,
  staff,
  pendingDraftCount,
  missingMrpCount,
  onOpenCommandPalette,
  onSignOut,
}: MidnightSidebarProps) {
  const pathname = usePathname();
  const { t } = useI18n();
  const [companies, setCompanies] = useState<Array<{ client_id: string; business_name: string; gstin?: string | null }>>([]);
  const [addFirmOpen, setAddFirmOpen] = useState(false);
  const [newFirmName, setNewFirmName] = useState('');
  const [newFirmGstin, setNewFirmGstin] = useState('');
  const [creatingFirm, setCreatingFirm] = useState(false);

  useEffect(() => {
    apiFetch<{ ok: boolean; companies: Array<{ client_id: string; business_name: string; gstin?: string | null }> }>(
      '/ops/companies'
    )
      .then((res) => setCompanies(res.companies || []))
      .catch(() => {});
  }, [client.id]);

  const handleSwitchFirm = (targetId: string) => {
    if (!targetId || targetId === client.id) return;
    setActiveClientId(targetId);
    window.location.reload();
  };

  const handleCreateFirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFirmName.trim()) return;
    setCreatingFirm(true);
    try {
      const res = await apiFetch<{ ok: boolean; company: { client_id: string } }>('/ops/companies', {
        method: 'POST',
        body: JSON.stringify({
          business_name: newFirmName.trim(),
          gstin: newFirmGstin.trim() || null,
        }),
      });
      if (res.company?.client_id) {
        setActiveClientId(res.company.client_id);
        window.location.reload();
      }
    } finally {
      setCreatingFirm(false);
    }
  };

  const isGodown = staff.role === 'godown';
  const navItems = isGodown
    ? [
        {
          href: '/orders',
          label: t('to_dispatch', 'To Dispatch'),
          icon: MessageSquare,
          badge: null,
        },
        {
          href: '/stock',
          label: t('stock_breakage', 'Stock & Breakage'),
          icon: Boxes,
          badge: null,
        },
      ]
    : [
    {
      href: '/orders',
      label: t('inbox', 'Counter'),
      icon: MessageSquare,
      badge:
        pendingDraftCount > 0 ? (
          <span className="tabular-nums rounded-full bg-[#FBF1EC] px-2 py-0.5 text-[11px] font-semibold text-[#C85A32]">
            {pendingDraftCount}
          </span>
        ) : null,
    },
    {
      href: '/sales',
      label: 'Sales',
      icon: ShoppingBag,
      badge: null,
    },
    {
      href: '/purchase',
      label: 'Purchase',
      icon: ReceiptText,
      badge: null,
    },
    {
      href: '/stock',
      label: t('stock', 'Stock & Godowns'),
      icon: Boxes,
      badge:
        missingMrpCount > 0 ? (
          <span className="tabular-nums rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
            {missingMrpCount} MRP
          </span>
        ) : null,
    },
    {
      href: '/money',
      label: t('money', 'Money & Khata'),
      icon: Wallet,
      badge: null,
    },
    {
      href: '/reports',
      label: 'GST & Reports',
      icon: BarChart3,
      badge: null,
    },
    {
      href: '/parties',
      label: t('parties', 'Parties'),
      icon: Users,
      badge: null,
    },
    {
      href: '/settings',
      label: t('settings', 'Settings'),
      icon: Settings,
      badge: null,
    },
  ];

  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-[#E7E4DC] bg-white md:flex">
      {/* Clickable Brand / Business Profile Header */}
      <div className="px-3 pt-4 pb-2 space-y-2">
        <Link
          href="/profile"
          prefetch
          title="Edit Business & Profile Settings"
          className={`flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition ${
            pathname.startsWith('/profile')
              ? 'bg-[#FBF1EC] ring-1 ring-[#F0D2C5]'
              : 'hover:bg-[#FAF9F6]'
          }`}
        >
          <CounterSlateLogo variant="icon" theme="light" size={30} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold tracking-tight text-[#111827]">
              {client.business_name}
            </p>
            <p className="truncate text-[11px] text-[#5C6470]">
              {staff.name} · {staff.role}
            </p>
          </div>
        </Link>

        {/* Multi-Company / Multi-GSTIN Firm Switcher */}
        {(companies.length > 1 || staff.role === 'owner') && (
          <div className="space-y-1.5 px-1">
            <div className="flex items-center gap-1">
              {companies.length > 1 && (
                <select
                  value={client.id}
                  onChange={(e) => handleSwitchFirm(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 py-1 text-[10px] font-semibold text-[#111827]"
                  title="Switch Sister Firm / GSTIN"
                >
                  {companies.map((c) => (
                    <option key={c.client_id} value={c.client_id}>
                      {c.business_name}
                    </option>
                  ))}
                </select>
              )}
              {staff.role === 'owner' && (
                <button
                  type="button"
                  onClick={() => setAddFirmOpen((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[#E7E4DC] bg-white px-2 py-1 text-[10px] font-semibold text-[#5C6470] hover:text-[#111827]"
                  title="Add Sister Firm / GSTIN"
                >
                  <Plus className="h-3 w-3" /> Firm
                </button>
              )}
            </div>
            {addFirmOpen && (
              <form onSubmit={handleCreateFirm} className="space-y-1.5 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] p-2">
                <input
                  required
                  placeholder="Sister Firm Name *"
                  value={newFirmName}
                  onChange={(e) => setNewFirmName(e.target.value)}
                  className="w-full rounded-lg border border-[#E7E4DC] bg-white px-2 py-1 text-[11px]"
                />
                <input
                  placeholder="GSTIN (optional)"
                  value={newFirmGstin}
                  onChange={(e) => setNewFirmGstin(e.target.value)}
                  className="w-full rounded-lg border border-[#E7E4DC] bg-white px-2 py-1 text-[11px] uppercase"
                />
                <button
                  type="submit"
                  disabled={creatingFirm}
                  className="w-full rounded-lg bg-[#111827] py-1 text-[10px] font-bold text-white"
                >
                  {creatingFirm ? 'Creating…' : 'Create & Switch'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Subtle Quick Search */}
      <div className="px-4 pb-3">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="flex w-full items-center justify-between rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs text-[#5C6470] transition hover:border-[#D8D4CB] hover:bg-white hover:text-[#151921]"
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            Search SKUs...
          </span>
          <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-400 ring-1 ring-[#E7E4DC]">
            ⌘K
          </kbd>
        </button>
      </div>

      {/* Clean Navigation */}
      <nav className="flex-1 space-y-1 px-3 py-2">
        {navItems.map((item) => {
          const active =
            item.href === '/orders'
              ? pathname === '/orders'
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition active:scale-[0.98] ${
                active
                  ? 'bg-[#111827] font-semibold text-white shadow-sm'
                  : 'text-[#5C6470] hover:bg-[#FAF9F6] hover:text-[#151921]'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`h-[18px] w-[18px] ${
                    active ? 'text-[#C85A32]' : 'text-slate-400'
                  }`}
                />
                {item.label}
              </span>
              {item.badge}
            </Link>
          );
        })}
      </nav>

      {/* Quiet Footer */}
      <div className="border-t border-slate-100 p-3 space-y-1.5">
        <p className="px-3 text-[10px] font-medium text-slate-400">
          F8 Bill · F9 Pur · F6 Money · ? Keys
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-800"
        >
          <LogOut className="h-4 w-4 text-slate-400" />
          Sign out
        </button>
      </div>
    </aside>
  );
}
