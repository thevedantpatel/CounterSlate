'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, ArrowRight, Ruler, Sparkles, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getSupabaseBrowser } from '@/lib/supabase';
import { useToast } from '@/components/ui/ToastContext';
import { useStaff } from '@/components/AuthGate';
import { Party } from '@/lib/types';
import { formatINR } from '@/lib/format';
import { resolveGstStateCode } from '@/lib/pricing';
import { ShareSheetPayload } from '@/components/orders/DualPdfShareModal';

type SizeUnit = 'ft' | 'in' | 'mm';

interface CustomLine {
  id: string;
  description: string;
  hsn_code: string;
  qty: string;
  uom: string;
  unit_rate: string;
  gst_rate: string;
  showCalc?: boolean;
  calcL?: string;
  calcW?: string;
  calcUnit?: SizeUnit;
  calcPcs?: string;
}

export interface CustomDraftPrefill {
  draftId?: string;
  buyerName?: string;
  buyerPhone?: string;
  items?: Array<{
    raw_text: string;
    qty: number;
    uom: string;
    size_spec?: string | null;
    sqft?: number | null;
  }>;
}

interface QuickCustomBillFormProps {
  parties: Party[];
  cashAccountId: string;
  upiAccountId: string;
  onIssued: (payload: ShareSheetPayload) => void;
}

const makeLine = (): CustomLine => ({
  id: Math.random().toString(36).slice(2, 9),
  description: '',
  hsn_code: '',
  qty: '1',
  uom: 'pcs',
  unit_rate: '',
  gst_rate: '18',
  showCalc: false,
  calcL: '',
  calcW: '',
  calcUnit: 'ft',
  calcPcs: '1',
});

function computeLineSqFt(lRaw?: string, wRaw?: string, unit: SizeUnit = 'ft', pcsRaw?: string) {
  const L = Number(lRaw) || 0;
  const W = Number(wRaw) || 0;
  const pcs = Math.max(1, Number(pcsRaw) || 1);
  if (L <= 0 || W <= 0) return { singleSqFt: 0, totalSqFt: 0, fullSheetSqFt: 32 * pcs, pcs };
  let single = 0;
  if (unit === 'ft') single = L * W;
  else if (unit === 'in') single = (L * W) / 144;
  else single = (L * W) / 92903.04;
  const singleSqFt = Math.round(single * 100) / 100;
  const totalSqFt = Math.round(single * pcs * 100) / 100;
  return { singleSqFt, totalSqFt, fullSheetSqFt: Math.round(32 * pcs * 100) / 100, pcs };
}

function appendSizeNote(desc: string, note: string): string {
  const trimmed = desc.trim();
  if (!trimmed) return note;
  if (trimmed.toLowerCase().includes(note.toLowerCase())) return trimmed;
  return `${trimmed} (${note})`;
}

export function QuickCustomBillForm({
  parties,
  cashAccountId,
  upiAccountId,
  onIssued,
}: QuickCustomBillFormProps) {
  const { client, pricingEnabled } = useStaff();
  const { showToast } = useToast();

  const [docType, setDocType] = useState<'invoice' | 'challan'>(pricingEnabled ? 'invoice' : 'challan');
  const [selectedPartyId, setSelectedPartyId] = useState('');
  const [customPartyName, setCustomPartyName] = useState('');
  const [customPartyPhone, setCustomPartyPhone] = useState('');
  const [customPartyGstin, setCustomPartyGstin] = useState('');
  const [customPartyState, setCustomPartyState] = useState('');
  const [taxInclusive, setTaxInclusive] = useState(false);
  const [lines, setLines] = useState<CustomLine[]>([makeLine()]);
  const [freight, setFreight] = useState('');
  const [roundOffAuto, setRoundOffAuto] = useState(true);
  const [skipStock, setSkipStock] = useState(true);
  const [instantPaid, setInstantPaid] = useState(false);
  const [instantMode, setInstantMode] = useState<'cash' | 'upi'>('cash');
  const [submitting, setSubmitting] = useState(false);
  const [fromDraftId, setFromDraftId] = useState<string | null>(null);
  const [draftLoadedBanner, setDraftLoadedBanner] = useState(false);

  // Read optional handoff from WhatsApp Draft Workbench
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = window.sessionStorage.getItem('counterslate_custom_draft');
    if (!raw) return;
    window.sessionStorage.removeItem('counterslate_custom_draft');
    try {
      const payload = JSON.parse(raw) as CustomDraftPrefill;
      if (payload.draftId) setFromDraftId(payload.draftId);
      setDocType('challan');
      setDraftLoadedBanner(true);

      const hint = (payload.buyerName || '').trim();
      if (hint) {
        const lowerHint = hint.toLowerCase();
        const match = parties.find(
          (p) =>
            p.name.toLowerCase() === lowerHint ||
            p.name.toLowerCase().includes(lowerHint) ||
            lowerHint.includes(p.name.toLowerCase())
        );
        if (match) {
          setSelectedPartyId(match.id);
        } else {
          setCustomPartyName(hint);
          if (payload.buyerPhone) setCustomPartyPhone(payload.buyerPhone);
        }
      } else if (payload.buyerPhone) {
        setCustomPartyPhone(payload.buyerPhone);
      }

      if (Array.isArray(payload.items) && payload.items.length > 0) {
        setLines(
          payload.items.map((it) => {
            const rawDesc = String(it.raw_text || '').trim();
            const sizeSpec = (it.size_spec || '').trim();
            const hasSqft = typeof it.sqft === 'number' && it.sqft > 0;
            const qtyVal = hasSqft
              ? Math.round((it.sqft || 0) * Math.max(1, Number(it.qty) || 1) * 100) / 100
              : Math.max(0.01, Number(it.qty) || 1);
            const desc =
              sizeSpec && !rawDesc.toLowerCase().includes(sizeSpec.toLowerCase())
                ? `${rawDesc} (${sizeSpec})`
                : rawDesc;
            return {
              id: Math.random().toString(36).slice(2, 9),
              description: desc,
              hsn_code: '',
              qty: String(qtyVal),
              uom: hasSqft ? 'sqft' : it.uom || 'pcs',
              unit_rate: '',
              gst_rate: '18',
              showCalc: Boolean(sizeSpec),
              calcL: '',
              calcW: '',
              calcUnit: /mm/i.test(sizeSpec) ? 'mm' : /in|"/i.test(sizeSpec) ? 'in' : 'ft',
              calcPcs: String(Math.max(1, Number(it.qty) || 1)),
            };
          })
        );
      }
    } catch {
      // Ignore malformed draft handoff
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedParty = parties.find((p) => p.id === selectedPartyId) || null;
  const sellerState = resolveGstStateCode(client.gstin, client.state, '');
  const buyerState = resolveGstStateCode(
    selectedParty ? selectedParty.gstin : customPartyGstin,
    selectedParty ? selectedParty.state : customPartyState,
    ''
  );
  const isInterstate = Boolean(sellerState && buyerState) && sellerState !== buyerState;

  const totals = useMemo(() => {
    let taxable = 0;
    let tax = 0;
    for (const l of lines) {
      const qty = Math.max(0, Number(l.qty) || 0);
      const rate = Math.max(0, Number(l.unit_rate) || 0);
      const gst = docType === 'invoice' ? Math.max(0, Number(l.gst_rate) || 0) : 0;
      const gross = qty * rate;
      if (taxInclusive && gst > 0) {
        const base = gross / (1 + gst / 100);
        taxable += base;
        tax += gross - base;
      } else {
        taxable += gross;
        tax += (gross * gst) / 100;
      }
    }
    const freightNum = Math.max(0, Number(freight) || 0);
    const preRound = Math.round((taxable + tax + freightNum) * 100) / 100;
    const roundOff = roundOffAuto ? Math.round((Math.round(preRound) - preRound) * 100) / 100 : 0;
    const grandTotal = Math.round((preRound + roundOff) * 100) / 100;
    return {
      taxable: Math.round(taxable * 100) / 100,
      tax: Math.round(tax * 100) / 100,
      freightNum,
      roundOff,
      grandTotal,
    };
  }, [lines, docType, taxInclusive, freight, roundOffAuto]);

  const updateLine = (id: string, patch: Partial<CustomLine>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = lines
      .filter((l) => l.description.trim() && Number(l.qty) > 0 && Number(l.unit_rate) >= 0)
      .map((l) => ({
        description: l.description.trim(),
        hsn_code: l.hsn_code.trim() || null,
        qty: Number(l.qty),
        uom: l.uom.trim() || 'pcs',
        unit_rate: Number(l.unit_rate) || 0,
        gst_rate: docType === 'invoice' ? Number(l.gst_rate) || 0 : 0,
      }));

    if (validItems.length === 0) {
      showToast('Add at least one item description with qty and rate', 'warning');
      return;
    }

    const chosenAccountId = instantMode === 'cash' ? cashAccountId : upiAccountId || cashAccountId;
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        document: { id: string; total_amount: number };
        doc_number: string | null;
        pdf_url: string | null;
      }>('/orders/custom', {
        method: 'POST',
        body: JSON.stringify({
          doc_type: docType,
          party_id: selectedPartyId || null,
          custom_party_name: !selectedPartyId ? customPartyName.trim() || 'Walk-in Customer' : undefined,
          custom_party_phone: !selectedPartyId ? customPartyPhone.trim() || null : undefined,
          custom_party_gstin: !selectedPartyId ? customPartyGstin.trim() || null : undefined,
          custom_party_state: !selectedPartyId ? customPartyState.trim() || null : undefined,
          tax_inclusive: taxInclusive,
          skip_stock_deduction: skipStock,
          extra_charges: {
            freight: totals.freightNum,
            round_off: totals.roundOff,
          },
          items: validItems,
          instant_cash:
            instantPaid && chosenAccountId
              ? { bank_account_id: chosenAccountId, payment_mode: instantMode }
              : null,
        }),
      });

      if (fromDraftId) {
        const supabase = getSupabaseBrowser();
        if (supabase) {
          await supabase
            .from('whatsapp_drafts')
            .update({ status: 'approved' })
            .eq('id', fromDraftId)
            .eq('client_id', client.id);
        }
        setFromDraftId(null);
        setDraftLoadedBanner(false);
      }

      const buyerName = selectedParty?.name || customPartyName.trim() || 'Walk-in Customer';
      const buyerPhone = selectedParty?.phone || customPartyPhone.trim() || null;
      onIssued({
        docNumber: res.doc_number || 'DOC',
        partyName: buyerName,
        partyPhone: buyerPhone,
        totalAmount: res.document?.total_amount || totals.grandTotal,
        issueMode: docType,
        pdfUrl: res.pdf_url,
        hidePrice: false,
      });
      showToast(`Issued ${res.doc_number || 'Custom Bill'}`, 'success');
      setLines([makeLine()]);
      setFreight('');
      setInstantPaid(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not issue custom bill', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {draftLoadedBanner && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC] px-4 py-2.5 text-xs text-[#9E4222]">
          <div className="flex items-center gap-2 font-semibold">
            <Sparkles className="h-4 w-4 text-[#C85A32]" />
            Loaded custom sizes from WhatsApp draft — enter your rates below
          </div>
          <button
            type="button"
            onClick={() => setDraftLoadedBanner(false)}
            className="rounded-lg p-1 text-[#C85A32] hover:bg-white/60"
            aria-label="Dismiss banner"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Buyer Details */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#C85A32]">Buyer Details (Optional)</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedPartyId}
              onChange={(e) => setSelectedPartyId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="">Type custom buyer below…</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}{p.gstin ? ` (${p.gstin})` : ''}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setDocType('invoice')}
                className={`rounded-lg px-2.5 py-1 transition ${docType === 'invoice' ? 'bg-[#111827] text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                GST Bill
              </button>
              <button
                type="button"
                onClick={() => setDocType('challan')}
                className={`rounded-lg px-2.5 py-1 transition ${docType === 'challan' ? 'bg-[#111827] text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                DC / Memo
              </button>
            </div>
          </div>
        </div>

        {!selectedPartyId && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <input
              value={customPartyName}
              onChange={(e) => setCustomPartyName(e.target.value)}
              placeholder="Buyer / Company Name (default: Walk-in)"
              className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs"
            />
            <input
              value={customPartyPhone}
              onChange={(e) => setCustomPartyPhone(e.target.value)}
              placeholder="WhatsApp Phone (optional)"
              className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs"
            />
            <input
              value={customPartyGstin}
              onChange={(e) => setCustomPartyGstin(e.target.value.toUpperCase())}
              placeholder="Buyer GSTIN (optional)"
              className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs font-mono"
            />
            <input
              value={customPartyState}
              onChange={(e) => setCustomPartyState(e.target.value)}
              placeholder="State (e.g. Maharashtra)"
              className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs"
            />
          </div>
        )}
      </div>

      {/* Freeform Line Items */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#C85A32]">Items / Services</p>
          {docType === 'invoice' && (
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={taxInclusive}
                onChange={(e) => setTaxInclusive(e.target.checked)}
                className="accent-[#C85A32]"
              />
              Rates include GST
            </label>
          )}
        </div>

        <div className="space-y-2.5">
          {lines.map((l, idx) => {
            const calc = computeLineSqFt(l.calcL, l.calcW, l.calcUnit || 'ft', l.calcPcs);
            const sizeNote =
              Number(l.calcL) > 0 && Number(l.calcW) > 0
                ? `${l.calcL}×${l.calcW} ${l.calcUnit || 'ft'} × ${calc.pcs} pcs`
                : '';

            return (
              <div key={l.id} className="rounded-2xl border border-slate-100 bg-[#FAF9F6] p-2.5 space-y-2">
                <div className="grid grid-cols-12 gap-2 items-center">
                  <input
                    required
                    value={l.description}
                    onChange={(e) => updateLine(l.id, { description: e.target.value })}
                    placeholder={`Line ${idx + 1}: Item / Service / Custom Size`}
                    className="col-span-12 sm:col-span-4 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium"
                  />
                  <input
                    value={l.hsn_code}
                    onChange={(e) => updateLine(l.id, { hsn_code: e.target.value })}
                    placeholder="HSN/SAC"
                    className="col-span-4 sm:col-span-1 rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs"
                  />
                  <input
                    required
                    type="number"
                    min={0.001}
                    step="any"
                    value={l.qty}
                    onChange={(e) => updateLine(l.id, { qty: e.target.value })}
                    placeholder="Qty"
                    className="col-span-3 sm:col-span-1 rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-bold tabular-nums"
                  />
                  <input
                    value={l.uom}
                    onChange={(e) => updateLine(l.id, { uom: e.target.value })}
                    placeholder="Unit"
                    className="col-span-5 sm:col-span-1 rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs"
                  />
                  <input
                    required
                    type="number"
                    min={0}
                    step="any"
                    value={l.unit_rate}
                    onChange={(e) => updateLine(l.id, { unit_rate: e.target.value })}
                    placeholder="Rate ₹"
                    className="col-span-5 sm:col-span-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold tabular-nums"
                  />
                  <div className="col-span-7 sm:col-span-3 flex items-center justify-end gap-1">
                    {docType === 'invoice' ? (
                      <select
                        value={l.gst_rate}
                        onChange={(e) => updateLine(l.id, { gst_rate: e.target.value })}
                        className="w-full max-w-[72px] rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-semibold"
                      >
                        <option value="0">0%</option>
                        <option value="5">5%</option>
                        <option value="12">12%</option>
                        <option value="18">18%</option>
                        <option value="28">28%</option>
                      </select>
                    ) : (
                      <span className="text-[11px] text-slate-400 px-1.5">No GST</span>
                    )}
                    <button
                      type="button"
                      onClick={() => updateLine(l.id, { showCalc: !l.showCalc })}
                      title="Size / SqFt calculator (CNC & custom cuts)"
                      className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] font-bold transition ${
                        l.showCalc
                          ? 'border-[#C85A32] bg-[#FBF1EC] text-[#C85A32]'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-[#E6B8A2] hover:text-[#C85A32]'
                      }`}
                    >
                      <Ruler className="h-3 w-3" />
                      L×W
                    </button>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((x) => x.id !== l.id))}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label="Remove line"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {l.showCalc && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#F2D5C8] bg-white px-3 py-2 text-xs">
                    <span className="text-[11px] font-bold text-[#C85A32]">Size Calc:</span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={l.calcL || ''}
                      onChange={(e) => updateLine(l.id, { calcL: e.target.value })}
                      placeholder="L"
                      className="w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold tabular-nums"
                    />
                    <span className="text-slate-400">×</span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={l.calcW || ''}
                      onChange={(e) => updateLine(l.id, { calcW: e.target.value })}
                      placeholder="W"
                      className="w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold tabular-nums"
                    />
                    <select
                      value={l.calcUnit || 'ft'}
                      onChange={(e) => updateLine(l.id, { calcUnit: e.target.value as SizeUnit })}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold"
                    >
                      <option value="ft">ft</option>
                      <option value="in">in</option>
                      <option value="mm">mm</option>
                    </select>
                    <span className="text-slate-400">×</span>
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={l.calcPcs || '1'}
                        onChange={(e) => updateLine(l.id, { calcPcs: e.target.value })}
                        className="w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold tabular-nums"
                      />
                      <span className="text-[11px] text-slate-500">pcs</span>
                    </label>

                    <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                      {calc.totalSqFt > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(l.id, {
                                qty: String(calc.totalSqFt),
                                uom: 'sqft',
                                description: appendSizeNote(l.description, sizeNote),
                              })
                            }
                            className="rounded-lg bg-[#111827] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
                          >
                            Use Cut SqFt ({calc.totalSqFt} sqft)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(l.id, {
                                qty: String(calc.fullSheetSqFt),
                                uom: 'sqft',
                                description: appendSizeNote(
                                  l.description,
                                  `${sizeNote}, billed full sheet`
                                ),
                              })
                            }
                            className="rounded-lg border border-[#E6B8A2] bg-[#FBF1EC] px-2.5 py-1 text-[11px] font-bold text-[#C85A32] hover:bg-[#F6E2D8]"
                          >
                            Bill Full Sheet (32 × {calc.pcs} = {calc.fullSheetSqFt} sqft)
                          </button>
                        </>
                      )}
                      {calc.totalSqFt <= 0 && (
                        <span className="text-[11px] text-slate-400">
                          Enter L &amp; W to compute SqFt or bill full 8×4 sheet
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setLines((prev) => [...prev, makeLine()])}
          className="inline-flex items-center gap-1 rounded-xl border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#C85A32] hover:text-[#C85A32]"
        >
          <Plus className="h-3.5 w-3.5" /> Add Line Item
        </button>
      </div>

      {/* Totals & Issue */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                <span className="text-slate-500">Freight ₹</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={freight}
                  onChange={(e) => setFreight(e.target.value)}
                  className="w-20 bg-transparent font-bold focus:outline-none"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={roundOffAuto}
                  onChange={(e) => setRoundOffAuto(e.target.checked)}
                  className="accent-[#C85A32]"
                />
                Auto round-off
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipStock}
                  onChange={(e) => setSkipStock(e.target.checked)}
                  className="accent-[#C85A32]"
                />
                Don&apos;t deduct inventory
              </label>
            </div>
            {(cashAccountId || upiAccountId) && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={instantPaid}
                    onChange={(e) => setInstantPaid(e.target.checked)}
                    className="accent-[#C85A32]"
                  />
                  Paid immediately
                </label>
                {instantPaid && (
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setInstantMode('cash')}
                      className={`rounded-md px-2 py-0.5 ${instantMode === 'cash' ? 'bg-[#111827] text-white' : 'text-slate-600'}`}
                    >
                      Cash
                    </button>
                    <button
                      type="button"
                      onClick={() => setInstantMode('upi')}
                      className={`rounded-md px-2 py-0.5 ${instantMode === 'upi' ? 'bg-[#111827] text-white' : 'text-slate-600'}`}
                    >
                      UPI
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1 text-right text-xs">
            <p className="text-slate-500">Taxable: <strong className="tabular-nums text-slate-900">{formatINR(totals.taxable, true)}</strong></p>
            {docType === 'invoice' && (
              <p className="text-slate-500">
                {isInterstate ? 'IGST' : 'CGST + SGST'}:{' '}
                <strong className="tabular-nums text-slate-900">{formatINR(totals.tax, true)}</strong>
              </p>
            )}
            <p className="text-lg font-extrabold text-[#111827] tabular-nums">
              Total: {formatINR(totals.grandTotal, true)}
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-[#C85A32] px-5 py-3 text-sm font-bold text-white shadow-md shadow-[#C85A32]/20 hover:bg-[#B24D28] disabled:opacity-50 sm:w-auto"
            >
              {submitting ? 'Issuing…' : `Issue ${docType === 'invoice' ? 'GST Bill' : 'DC'}`}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
