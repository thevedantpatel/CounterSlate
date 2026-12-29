'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Search,
  Printer,
  Download,
  RotateCcw,
  FileText,
  Plus,
  FileSpreadsheet,
  Pencil,
  X,
} from 'lucide-react';
import { getSupabaseBrowser } from '@/lib/supabase';
import { apiFetch, apiDownloadFile, getApiBaseUrl } from '@/lib/api';
import { readFastCache, writeFastCache } from '@/lib/fastCache';
import { formatINR } from '@/lib/format';
import { resolveGstStateCode } from '@/lib/pricing';
import { useStaff } from '@/components/AuthGate';
import { useToast } from '@/components/ui/ToastContext';
import { ReturnItemsModal } from '@/components/modals/ReturnItemsModal';
import { QuotationsTab } from '@/components/orders/QuotationsTab';
import { ClubDcModal } from '@/components/orders/ClubDcModal';
import { SalesOrdersTab } from '@/components/orders/SalesOrdersTab';
import { JobCardsTab } from '@/components/orders/JobCardsTab';
import { DocumentRow } from '@/lib/types';

type HistoryDoc = DocumentRow;

type DateRange = 'all' | 'today' | 'week';
type TypeFilter = 'all' | 'challan' | 'unbilled_dc' | 'invoice' | 'return' | 'quotes' | 'sales_orders' | 'job_cards';

export default function OrderHistoryPage() {
  const { staff, client, pricingEnabled } = useStaff();
  const { showToast } = useToast();

  const cachedDocs = readFastCache<HistoryDoc[]>(`history:${staff.client_id}`);
  const [docs, setDocs] = useState<HistoryDoc[]>(() => cachedDocs || []);
  const [loading, setLoading] = useState(() => !cachedDocs);
  const [query, setQuery] = useState('');
  const [dateRange, setDateRange] = useState<DateRange>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [autoOpenQuote, setAutoOpenQuote] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [returnDocId, setReturnDocId] = useState<string | null>(null);
  const [selectedDcIds, setSelectedDcIds] = useState<string[]>([]);
  const [clubModalOpen, setClubModalOpen] = useState(false);
  const [amendDoc, setAmendDoc] = useState<HistoryDoc | null>(null);
  const [amendReason, setAmendReason] = useState('');
  const [amendFreight, setAmendFreight] = useState('');
  const [amendHamali, setAmendHamali] = useState('');
  const [amendRoundOff, setAmendRoundOff] = useState('');
  const [amendLr, setAmendLr] = useState('');
  const [amendTransporter, setAmendTransporter] = useState('');
  const [amendSaving, setAmendSaving] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const tab = sp.get('tab');
    if (tab === 'quotes' || tab === 'quotations') {
      setTypeFilter('quotes');
      if (sp.get('new') === '1') setAutoOpenQuote(true);
    } else if (tab === 'sales_orders') {
      setTypeFilter('sales_orders');
    } else if (tab === 'job_cards') {
      setTypeFilter('job_cards');
    }
  }, []);

  const loadHistory = useCallback(async () => {
    const supabase = getSupabaseBrowser();
    if (!supabase) return;
    const { data, error } = await supabase
      .from('documents')
      .select(
        '*, parties!documents_party_id_fkey(name, gstin, phone), document_items(*, client_items(item_name))'
      )
      .eq('client_id', staff.client_id)
      .eq('status', 'approved')
      .order('created_at', { ascending: false })
      .limit(150);

    if (error) {
      showToast(error.message || 'Could not load order history', 'error');
    }
    const nextDocs = (data || []) as HistoryDoc[];
    setDocs(nextDocs);
    writeFastCache(`history:${staff.client_id}`, nextDocs);
    setLoading(false);
  }, [staff.client_id, showToast]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const getPartyName = (doc: HistoryDoc) => {
    const p = Array.isArray(doc.parties) ? doc.parties[0] : doc.parties;
    return p?.name || 'Walk-in';
  };

  const getItemSummary = (doc: HistoryDoc) => {
    const rows = doc.document_items || [];
    if (rows.length === 0) return 'No items';
    const first = rows[0];
    const ci = Array.isArray(first.client_items) ? first.client_items[0] : first.client_items;
    const rawName = ci?.item_name || 'Item';
    const displayName =
      rawName === '__CUSTOM__'
        ? String((first as { shade_code?: string | null }).shade_code || 'Custom Item').split('||')[0]
        : rawName;
    const firstLabel = `${first.qty} ${first.uom} ${displayName}`;
    if (rows.length === 1) return firstLabel;
    return `${firstLabel} +${rows.length - 1} more`;
  };

  const hasUnbilledQty = (doc: HistoryDoc) => {
    if (doc.doc_type !== 'challan') return false;
    const rows = doc.document_items || [];
    if (rows.length === 0) return true;
    return rows.some(
      (r) => Number(r.qty || 0) > Number((r as { converted_qty?: number }).converted_qty || 0) + 0.001
    );
  };

  const unbilledDcCount = useMemo(() => docs.filter(hasUnbilledQty).length, [docs]);

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;

    return docs.filter((doc) => {
      if (typeFilter === 'unbilled_dc') {
        if (!hasUnbilledQty(doc)) return false;
      } else if (typeFilter !== 'all' && doc.doc_type !== typeFilter) {
        return false;
      }

      const ts = new Date(doc.created_at).getTime();
      if (dateRange === 'today' && ts < startOfToday) return false;
      if (dateRange === 'week' && ts < startOfWeek) return false;

      if (!q) return true;
      const party = getPartyName(doc).toLowerCase();
      const num = (doc.doc_number || '').toLowerCase();
      const summary = getItemSummary(doc).toLowerCase();
      return party.includes(q) || num.includes(q) || summary.includes(q);
    });
  }, [docs, query, dateRange, typeFilter]);

  const totalValue = useMemo(
    () =>
      filteredDocs
        .filter((d) => d.doc_type !== 'return')
        .reduce((sum, d) => sum + Number(d.total_amount || 0), 0),
    [filteredDocs]
  );

  const getFreshPdfUrl = async (doc: HistoryDoc): Promise<string | null> => {
    const res = await apiFetch<{ pdf_url: string | null }>(`/orders/${doc.id}/pdf`);
    return res.pdf_url;
  };

  const handlePrint = async (doc: HistoryDoc) => {
    setBusyDocId(doc.id);
    try {
      const url = await getFreshPdfUrl(doc);
      if (!url) {
        showToast('PDF not available for this order yet', 'warning');
        return;
      }
      const r = await fetch(url);
      if (!r.ok) throw new Error('Fetch failed');
      const blob = await r.blob();
      const blobUrl = URL.createObjectURL(blob);
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.src = blobUrl;
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          window.open(url, '_blank', 'noopener');
        }
        setTimeout(() => {
          URL.revokeObjectURL(blobUrl);
          iframe.remove();
        }, 60_000);
      };
      document.body.appendChild(iframe);
    } catch {
      showToast('Could not open print dialog — try Download PDF', 'error');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleDownload = async (doc: HistoryDoc) => {
    setBusyDocId(doc.id);
    try {
      const url = await getFreshPdfUrl(doc);
      if (!url) {
        showToast('PDF not available for this order yet', 'warning');
        return;
      }
      const r = await fetch(url);
      if (!r.ok) throw new Error('Fetch failed');
      const blob = await r.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `${(doc.doc_number || 'CounterSlate-Doc').replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
    } catch {
      showToast('Could not download PDF', 'error');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleFormatPrint = async (doc: HistoryDoc, format: 'a5' | 'thermal') => {
    setBusyDocId(doc.id);
    try {
      const supabase = getSupabaseBrowser();
      const sess = supabase ? await supabase.auth.getSession() : null;
      const token = sess?.data.session?.access_token;
      const resp = await fetch(`${getApiBaseUrl()}/orders/${doc.id}/print-html?format=${format}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error('Could not generate print view');
      const html = await resp.text();
      const blob = new Blob([html], { type: 'text/html' });
      const blobUrl = URL.createObjectURL(blob);
      const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!win) {
        showToast('Please allow pop-ups to open print view', 'warning');
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Print failed', 'error');
    } finally {
      setBusyDocId(null);
    }
  };

  const openAmendModal = (doc: HistoryDoc) => {
    setAmendDoc(doc);
    setAmendReason('');
    setAmendFreight('');
    setAmendHamali('');
    setAmendRoundOff('');
    setAmendLr((doc as { lr_number?: string | null }).lr_number || '');
    setAmendTransporter((doc as { transporter_name?: string | null }).transporter_name || '');
  };

  const handleAmendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amendDoc || amendReason.trim().length < 2) {
      showToast('Enter a reason for amending this document', 'warning');
      return;
    }
    setAmendSaving(true);
    try {
      const hasCharges =
        amendFreight.trim() !== '' || amendHamali.trim() !== '' || amendRoundOff.trim() !== '';
      await apiFetch(`/orders/${amendDoc.id}/amend`, {
        method: 'PATCH',
        body: JSON.stringify({
          reason: amendReason.trim(),
          lr_number: amendLr.trim() || null,
          transporter_name: amendTransporter.trim() || null,
          ...(hasCharges
            ? {
                extra_charges: {
                  freight: Number(amendFreight || 0),
                  hamali: Number(amendHamali || 0),
                  round_off: Number(amendRoundOff || 0),
                },
              }
            : {}),
        }),
      });
      showToast(`Amended ${amendDoc.doc_number || 'document'} (logged in Audit Trail)`, 'success');
      setAmendDoc(null);
      await loadHistory();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not amend document', 'error');
    } finally {
      setAmendSaving(false);
    }
  };

  const handleExportTally = async (format: 'csv' | 'xml') => {
    try {
      const base = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
      const supabase = getSupabaseBrowser();
      const { data } = (await supabase?.auth.getSession()) || { data: { session: null } };
      const res = await fetch(`${base}/exports/tally?format=${format}`, {
        headers: data.session?.access_token
          ? { Authorization: `Bearer ${data.session.access_token}` }
          : {},
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `counterslate-tally-${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        format === 'xml'
          ? 'Tally XML downloaded (Import → Transactions in Tally Prime)'
          : 'Tally CSV downloaded',
        'success'
      );
    } catch {
      showToast(`Could not export Tally ${format.toUpperCase()}`, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Search & Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search party, DC / bill number, or item..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#C85A32] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/settings"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E7E4DC] bg-white px-3.5 text-xs font-semibold text-[#111827] transition hover:bg-[#FAF9F6]"
          >
            <Download className="h-3.5 w-3.5 text-[#C85A32]" />
            CA Exports (Tally / GSTR-1)
          </Link>
        </div>
      </div>

      {/* Primary Workflow Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] p-1 no-scrollbar sm:mx-0">
          {(
            [
              {
                id: 'bills',
                label: 'Bills & DCs',
                active: !['quotes', 'sales_orders', 'job_cards'].includes(typeFilter),
                onClick: () => {
                  if (['quotes', 'sales_orders', 'job_cards'].includes(typeFilter)) {
                    setTypeFilter('all');
                  }
                },
              },
              {
                id: 'quotes',
                label: 'Quotations',
                active: typeFilter === 'quotes',
                onClick: () => setTypeFilter('quotes'),
              },
              {
                id: 'sales_orders',
                label: 'Sales Orders',
                active: typeFilter === 'sales_orders',
                onClick: () => setTypeFilter('sales_orders'),
              },
              {
                id: 'job_cards',
                label: 'Job Cards (CNC)',
                active: typeFilter === 'job_cards',
                onClick: () => setTypeFilter('job_cards'),
              },
            ] as const
          ).map((wf) => (
            <button
              key={wf.id}
              type="button"
              onClick={wf.onClick}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                wf.active
                  ? 'bg-[#111827] text-white shadow-sm'
                  : 'text-[#5C6470] hover:bg-white hover:text-[#111827]'
              }`}
            >
              {wf.label}
            </button>
          ))}
        </div>

        <p className="tabular-nums text-xs text-slate-500">
          {typeFilter === 'quotes'
            ? 'Estimates & Proforma'
            : typeFilter === 'sales_orders'
              ? 'Partial Dispatches'
              : typeFilter === 'job_cards'
                ? 'Workshop Queue'
                : `${filteredDocs.length} ${filteredDocs.length === 1 ? 'order' : 'orders'}${pricingEnabled && totalValue > 0 ? ` · ${formatINR(totalValue)}` : ''}`}
        </p>
      </div>

      {/* Sub-Filters (Date & Document Type) — shown only for Bills & DCs */}
      {!['quotes', 'sales_orders', 'job_cards'].includes(typeFilter) && (
        <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 no-scrollbar sm:mx-0 sm:overflow-visible sm:px-0">
          {(
            [
              { id: 'all', label: 'All Time' },
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'Last 7 Days' },
            ] as const
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDateRange(d.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                dateRange === d.id
                  ? 'bg-[#111827] text-white'
                  : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {d.label}
            </button>
          ))}

          <span className="mx-1 h-4 w-px bg-slate-200" />

          {(
            [
              { id: 'all', label: 'All Types' },
              { id: 'challan', label: 'Challans (2-Copy A4)' },
              ...(pricingEnabled
                ? [
                    { id: 'unbilled_dc' as const, label: `Unbilled DCs (${unbilledDcCount})` },
                    { id: 'invoice' as const, label: 'GST Bills' },
                  ]
                : []),
              { id: 'return', label: 'Returns' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTypeFilter(t.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                typeFilter === t.id
                  ? 'bg-[#FBF1EC] text-[#C85A32] ring-1 ring-inset ring-[#F2D5C8]'
                  : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {selectedDcIds.length > 0 && typeFilter !== 'quotes' && typeFilter !== 'sales_orders' && typeFilter !== 'job_cards' && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#C85A32]/30 bg-[#FBF1EC] px-4 py-3">
          <div className="text-xs font-semibold text-[#111827]">
            {selectedDcIds.length} DC{selectedDcIds.length === 1 ? '' : 's'} selected for GST billing
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDcIds([])}
              className="rounded-lg border border-[#E7E4DC] bg-white px-2.5 py-1 text-xs font-semibold text-slate-600"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => {
                const picked = docs.filter((d) => selectedDcIds.includes(d.id));
                const partySet = new Set(picked.map((d) => d.party_id));
                if (partySet.size > 1) {
                  showToast('Select DCs belonging to the same party to club into 1 GST bill', 'warning');
                  return;
                }
                setClubModalOpen(true);
              }}
              className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white"
            >
              Club into 1 GST Bill
            </button>
          </div>
        </div>
      )}

      {typeFilter === 'quotes' ? (
        <QuotationsTab onConverted={loadHistory} autoOpen={autoOpenQuote} />
      ) : typeFilter === 'sales_orders' ? (
        <SalesOrdersTab />
      ) : typeFilter === 'job_cards' ? (
        <JobCardsTab />
      ) : (
      /* Clean Order History List */
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
        {loading ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="space-y-2">
                  <div className="h-4 w-44 animate-pulse rounded bg-slate-100" />
                  <div className="h-3 w-64 animate-pulse rounded bg-slate-100" />
                </div>
                <div className="h-8 w-24 animate-pulse rounded-lg bg-slate-100" />
              </div>
            ))}
          </div>
        ) : filteredDocs.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <FileText className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900">No orders found</p>
            <p className="mt-1 text-xs text-slate-500">
              {query || dateRange !== 'all' || typeFilter !== 'all'
                ? 'Try clearing your search or date filter.'
                : 'Approved Delivery Challans and GST Bills will appear here automatically.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredDocs.map((doc) => {
              const isBusy = busyDocId === doc.id;
              const dateLabel = new Date(doc.created_at).toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              });
              const typeLabel =
                doc.doc_type === 'invoice'
                  ? 'GST Bill'
                  : doc.doc_type === 'return'
                    ? 'Return'
                    : 'DC (2-Copy A4)';

              return (
                <div
                  key={doc.id}
                  className="flex flex-col gap-3 px-5 py-4 transition hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {doc.doc_type === 'challan' && (
                      <input
                        type="checkbox"
                        checked={selectedDcIds.includes(doc.id)}
                        onChange={(e) =>
                          setSelectedDcIds((prev) =>
                            e.target.checked ? [...prev, doc.id] : prev.filter((id) => id !== doc.id)
                          )
                        }
                        className="mt-1 h-4 w-4 rounded border-slate-300 accent-[#C85A32]"
                        aria-label={`Select ${doc.doc_number}`}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums text-sm font-semibold text-slate-900">
                        {doc.doc_number || 'DOC'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="truncate text-sm font-medium text-slate-800">
                        {getPartyName(doc)}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                          doc.doc_type === 'return'
                            ? 'bg-rose-50 text-rose-700'
                            : doc.doc_type === 'invoice'
                              ? 'bg-[#FBF1EC] text-[#C85A32]'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {typeLabel}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      {dateLabel} · {getItemSummary(doc)}
                    </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 sm:justify-end">
                    {pricingEnabled && Number(doc.total_amount || 0) > 0 && (
                      <span className="tabular-nums text-sm font-semibold text-slate-900">
                        {formatINR(doc.total_amount)}
                      </span>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePrint(doc)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-[#C85A32] hover:text-[#C85A32] disabled:opacity-40"
                        title="Print PDF"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>Print</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDownload(doc)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
                        title="Download PDF"
                        aria-label="Download PDF"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleFormatPrint(doc, 'a5')}
                        className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 transition hover:border-[#C85A32] hover:text-[#C85A32] disabled:opacity-40"
                        title="Print A5 Half-Page"
                      >
                        A5
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleFormatPrint(doc, 'thermal')}
                        className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 transition hover:border-[#C85A32] hover:text-[#C85A32] disabled:opacity-40"
                        title="Print 80mm Thermal Slip"
                      >
                        80mm
                      </button>

                      {doc.doc_type !== 'return' && staff.role === 'owner' && (
                          <button
                            type="button"
                            onClick={() => openAmendModal(doc)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
                            title="Amend bill (logged in Audit Trail)"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>Amend</span>
                          </button>
                        )}

                      {(() => {
                        if (doc.doc_type === 'return') return null;
                        const isIgst = Number(doc.total_igst || 0) > 0;
                        const sellerCode = resolveGstStateCode(client.gstin, client.state, '');
                        const oneLakhStates = new Set(['27', '07', '33', '10', '03', '20', '22', '08', '23']);
                        const ewayLimit = isIgst ? 50000 : oneLakhStates.has(sellerCode) ? 100000 : 50000;
                        if (Number(doc.total_amount || 0) < ewayLimit) return null;
                        return (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiDownloadFile(
                                  `/ops/exports/eway-bill/${doc.id}`,
                                  `eway-${(doc.doc_number || 'doc').replace(/[^a-z0-9]/gi, '-')}.json`
                                );
                                showToast('Govt E-Way Bill JSON v1.03 downloaded', 'success');
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'E-Way JSON failed', 'error');
                              }
                            }}
                            className="inline-flex h-8 items-center rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-2 text-[11px] font-semibold text-[#111827] hover:bg-slate-100"
                            title={`Download Govt E-Way Bill JSON v1.03 (≥ ₹${ewayLimit.toLocaleString('en-IN')})`}
                          >
                            E-Way
                          </button>
                        );
                      })()}

                      {doc.doc_type === 'invoice' && Boolean((doc.parties as { gstin?: string | null } | null)?.gstin) && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiDownloadFile(
                                `/ops/exports/einvoice-json/${doc.id}`,
                                `einvoice-${(doc.doc_number || 'doc').replace(/[^a-z0-9]/gi, '-')}.json`
                              );
                              showToast('Official NIC E-Invoice JSON downloaded — upload free on einvoice1.gst.gov.in', 'success');
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'E-Invoice JSON failed', 'warning');
                            }
                          }}
                          className="inline-flex h-8 items-center rounded-lg border border-[#F0D2C5] bg-[#FBF1EC] px-2 text-[11px] font-semibold text-[#C85A32]"
                          title="Download Free NIC E-Invoice v1.1 JSON (Upload on einvoice1.gst.gov.in)"
                        >
                          E-Inv JSON
                        </button>
                      )}

                      {doc.doc_type !== 'return' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const transporter = window.prompt('Transporter Name:', '');
                            if (transporter === null) return;
                            const lr = window.prompt('LR / Bilty No.:', '');
                            if (lr === null) return;
                            try {
                              await apiFetch(`/ops/orders/${doc.id}/dispatch`, {
                                method: 'PATCH',
                                body: JSON.stringify({ transporter_name: transporter, lr_number: lr }),
                              });
                              showToast('Saved Transporter & LR details', 'success');
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Could not save LR', 'error');
                            }
                          }}
                          className="inline-flex h-8 items-center rounded-lg border border-[#E7E4DC] bg-white px-2 text-[11px] font-semibold text-slate-600 hover:bg-[#FAF9F6]"
                          title="Add Transporter / LR / Bilty No."
                        >
                          LR
                        </button>
                      )}

                      {doc.doc_type !== 'return' && (
                        <button
                          type="button"
                          onClick={() => setReturnDocId(doc.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                          title="Record Return"
                          aria-label="Record Return"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {staff.role === 'owner' && doc.doc_type !== 'return' && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Cancel ${doc.doc_number || 'this bill'}? Stock will be restored to inventory.`)) return;
                            try {
                              await apiFetch(`/orders/${doc.id}/cancel`, { method: 'POST' });
                              showToast(`Cancelled ${doc.doc_number || 'bill'} & restored stock`, 'success');
                              void loadHistory();
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Cancel failed', 'error');
                            }
                          }}
                          className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                          title="Cancel & Restore Stock"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {clubModalOpen && (
        <ClubDcModal
          selectedDcs={docs.filter((d) => selectedDcIds.includes(d.id))}
          onClose={() => setClubModalOpen(false)}
          onSuccess={() => {
            setSelectedDcIds([]);
            void loadHistory();
          }}
        />
      )}

      <ReturnItemsModal
        open={Boolean(returnDocId)}
        onClose={() => setReturnDocId(null)}
        completedDocs={docs.filter((d) => d.doc_type !== 'return')}
        initialDocId={returnDocId || ''}
        onProcessed={loadHistory}
      />

      {amendDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setAmendDoc(null)}
        >
          <form
            onSubmit={handleAmendSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3 rounded-2xl border border-[#E7E4DC] bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#111827]">
                  Amend {amendDoc.doc_number || 'Document'}
                </h3>
                <p className="text-[11px] text-[#5C6470]">
                  Updates charges / logistics &amp; writes an immutable MCA Audit Log
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAmendDoc(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Reason for Amendment *
              </label>
              <input
                required
                minLength={2}
                placeholder="e.g. Updated freight / corrected LR number"
                value={amendReason}
                onChange={(e) => setAmendReason(e.target.value)}
                className="w-full rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">LR Number</label>
                <input
                  value={amendLr}
                  onChange={(e) => setAmendLr(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Transporter</label>
                <input
                  value={amendTransporter}
                  onChange={(e) => setAmendTransporter(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#E7E4DC] bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Freight ₹</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={amendFreight}
                  onChange={(e) => setAmendFreight(e.target.value)}
                  placeholder="Keep"
                  className="w-full rounded-xl border border-[#E7E4DC] bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Hamali ₹</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={amendHamali}
                  onChange={(e) => setAmendHamali(e.target.value)}
                  placeholder="Keep"
                  className="w-full rounded-xl border border-[#E7E4DC] bg-white px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Round-off ₹</label>
                <input
                  type="number"
                  step="any"
                  value={amendRoundOff}
                  onChange={(e) => setAmendRoundOff(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-xl border border-[#E7E4DC] bg-white px-2.5 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAmendDoc(null)}
                className="rounded-xl border border-[#E7E4DC] px-3 py-2 text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={amendSaving}
                className="rounded-xl bg-[#111827] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {amendSaving ? 'Saving…' : 'Save Amendment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
