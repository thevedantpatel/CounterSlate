'use client';

import { useMemo, useState } from 'react';
import { Plus, Trash2, Sparkles } from 'lucide-react';
import { getSupabaseBrowser } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';
import { useStaff } from '@/components/AuthGate';
import { useToast } from '@/components/ui/ToastContext';
import {
  PLYWOOD_CORES,
  PLYWOOD_GRADES,
  PLYWOOD_THICKNESS,
  PLYWOOD_SIZES,
  LAMINATE_TYPES,
  LAMINATE_FINISHES,
  TILE_SIZES,
  TILE_FINISHES,
  DOOR_CORES,
  DOOR_THICKNESS,
  DOOR_SIZES,
  HARDWARE_SUBTYPES,
  HARDWARE_FINISHES,
  ADHESIVE_SUBTYPES,
  ADHESIVE_PACK_SIZES,
  ADHESIVE_UNITS,
  toggleChip,
} from '@/lib/inventoryPresets';

interface DraftVariant {
  id: string;
  brand: string;
  item_name: string;
  category: string;
  base_uom: string;
  alt_uom?: string | null;
  conversion_factor?: number | null;
  hsn_code: string;
  gst_rate: number;
  track_batch_shade: boolean;
  qty: string;
  mrp: string;
}

interface SmartInventoryBuilderProps {
  mode: 'matrix' | 'table';
  onSaved: () => Promise<void>;
  onClose: () => void;
}

const MATRIX_CATEGORIES = [
  { id: 'plywood', label: 'Boards & Ply' },
  { id: 'laminates', label: 'Laminates' },
  { id: 'tiles', label: 'Tiles & Slabs' },
  { id: 'doors', label: 'Doors' },
  { id: 'hardware', label: 'Hardware & Kitchen' },
  { id: 'glue', label: 'Adhesives & Cement' },
  { id: 'custom', label: 'Custom (Any)' },
] as const;

export function SmartInventoryBuilder({ mode, onSaved, onClose }: SmartInventoryBuilderProps) {
  const { staff, pricingEnabled } = useStaff();
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);

  // Shared
  const [cat, setCat] = useState<string>('plywood');
  const [brand, setBrand] = useState('');
  const [defaultQty, setDefaultQty] = useState('');
  const [defaultMrp, setDefaultMrp] = useState('');
  const [draftOverrides, setDraftOverrides] = useState<Record<string, { qty?: string; mrp?: string; removed?: boolean; name?: string }>>({});

  // Plywood state
  const [plyCore, setPlyCore] = useState('Gurjan');
  const [plyGrade, setPlyGrade] = useState('BWP 710');
  const [plyThick, setPlyThick] = useState<string[]>(['18mm', '12mm']);
  const [plySizes, setPlySizes] = useState<string[]>(['8×4']);

  // Laminates state
  const [lamType, setLamType] = useState('1.0mm');
  const [lamFinish, setLamFinish] = useState('SF');
  const [lamSeries, setLamSeries] = useState('');
  const [lamNumbers, setLamNumbers] = useState('101, 102, 103');

  // Tiles state
  const [tileSize, setTileSize] = useState('2×4 ft');
  const [tileFinish, setTileFinish] = useState('GVT Glossy');
  const [tileSqftPerBox, setTileSqftPerBox] = useState('16');
  const [tileNames, setTileNames] = useState('Statuario, Armani Grey');

  // Doors state
  const [doorCore, setDoorCore] = useState('Pine');
  const [doorThick, setDoorThick] = useState<string[]>(['32mm']);
  const [doorSizes, setDoorSizes] = useState<string[]>(['78×30', '78×33', '81×36']);

  // Hardware & Kitchen Baskets state
  const [hwSubtype, setHwSubtype] = useState('Kitchen Basket');
  const [hwSizes, setHwSizes] = useState<string[]>(['15×20×4"', '17×20×4"', '19×20×6"']);
  const [hwFinish, setHwFinish] = useState('SS');

  // Adhesives, Putty, Grout & Cement state
  const [adhSubtype, setAdhSubtype] = useState('Tile Adhesive T2');
  const [adhPacks, setAdhPacks] = useState<string[]>(['20kg']);
  const [adhUnit, setAdhUnit] = useState('bag');

  // Custom matrix state
  const [customCategoryName, setCustomCategoryName] = useState('custom');
  const [customAttr1, setCustomAttr1] = useState('White, Ivory, Grey');
  const [customAttr2, setCustomAttr2] = useState('1L, 4L, 10L');
  const [customUom, setCustomUom] = useState('pcs');
  const [customHsn, setCustomHsn] = useState('');
  const [customGst, setCustomGst] = useState('18');

  // Rapid Table state
  const [tableRows, setTableRows] = useState<Array<{ id: string; brand: string; item_name: string; category: string; base_uom: string; qty: string; mrp: string }>>([
    { id: 'r1', brand: '', item_name: '', category: 'hardware', base_uom: 'pcs', qty: '', mrp: '' },
    { id: 'r2', brand: '', item_name: '', category: 'hardware', base_uom: 'pcs', qty: '', mrp: '' },
    { id: 'r3', brand: '', item_name: '', category: 'hardware', base_uom: 'pcs', qty: '', mrp: '' },
  ]);

  // Extra user-added chips per group + inline "+ Add" input
  const [extras, setExtras] = useState<Record<string, string[]>>({});
  const [addingGroup, setAddingGroup] = useState<string | null>(null);
  const [addText, setAddText] = useState('');

  const sqftFromLabel = (label: string): number => {
    const preset = PLYWOOD_SIZES.find((s) => s.label === label);
    if (preset) return preset.sqft;
    const m = label.match(/(\d+(?:\.\d+)?)\s*[×x*]\s*(\d+(?:\.\d+)?)/i);
    return m ? Math.round(Number(m[1]) * Number(m[2]) * 100) / 100 : 32;
  };

  const chipClsFn = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
      active
        ? 'border-[#C85A32] bg-[#C85A32] text-white'
        : 'border-slate-200 bg-white text-slate-700 hover:border-[#C85A32]/50'
    }`;

  const renderGroup = (
    id: string,
    label: string,
    base: string[],
    selected: string[],
    onToggle: (v: string) => void,
    opts?: { fmt?: (x: string) => string; norm?: (x: string) => string }
  ) => {
    const all = [...base, ...(extras[id] || []).filter((x) => !base.includes(x))];
    const commit = () => {
      const raw = addText.trim();
      setAddingGroup(null);
      setAddText('');
      if (!raw) return;
      const v = opts?.norm ? opts.norm(raw) : raw;
      if (!all.includes(v)) setExtras((p) => ({ ...p, [id]: [...(p[id] || []), v] }));
      if (!selected.includes(v)) onToggle(v);
    };
    return (
      <div key={id}>
        <span className="text-[10px] font-bold uppercase text-slate-500">{label}:</span>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {all.map((x) => (
            <button key={x} type="button" onClick={() => onToggle(x)} className={chipClsFn(selected.includes(x))}>
              {opts?.fmt ? opts.fmt(x) : x}
            </button>
          ))}
          {addingGroup === id ? (
            <input
              autoFocus
              value={addText}
              onChange={(e) => setAddText(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); commit(); }
                if (e.key === 'Escape') { setAddingGroup(null); setAddText(''); }
              }}
              placeholder="Type & Enter"
              className="w-28 rounded-full border border-[#C85A32] bg-white px-2.5 py-1 text-[11px] focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => { setAddingGroup(id); setAddText(''); }}
              className="rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:border-[#C85A32] hover:text-[#C85A32]"
            >
              + Add
            </button>
          )}
        </div>
      </div>
    );
  };

  const generatedVariants = useMemo<DraftVariant[]>(() => {
    const out: DraftVariant[] = [];
    const push = (v: Omit<DraftVariant, 'id' | 'qty' | 'mrp'>) => {
      const id = `${v.category}|${v.brand}|${v.item_name}`;
      const ov = draftOverrides[id];
      if (ov?.removed) return;
      out.push({
        ...v,
        item_name: ov?.name ?? v.item_name,
        id,
        qty: ov?.qty ?? defaultQty,
        mrp: ov?.mrp ?? defaultMrp,
      });
    };

    const cleanBrand = brand.trim();

    if (cat === 'plywood') {
      for (const t0 of plyThick) {
        const t = /[a-z]/i.test(t0) ? t0 : `${t0}mm`;
        for (const szLabel of plySizes) {
                    push({
            category: 'plywood',
            brand: cleanBrand,
            item_name: [plyCore, plyGrade, t, szLabel].filter(Boolean).join(' '),
            base_uom: 'sheet',
            alt_uom: 'sqft',
            conversion_factor: sqftFromLabel(szLabel),
            hsn_code: '4412',
            gst_rate: 18,
            track_batch_shade: false,
          });
        }
      }
    } else if (cat === 'laminates') {
      const nums = lamNumbers.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      for (const n of nums) {
        push({
          category: 'laminates',
          brand: cleanBrand,
          item_name: [lamSeries.trim(), n, lamType, lamFinish].filter(Boolean).join(' '),
          base_uom: 'sheet',
          alt_uom: 'sqft',
          conversion_factor: 32,
          hsn_code: '4823',
          gst_rate: 18,
          track_batch_shade: true,
        });
      }
    } else if (cat === 'tiles') {
      const names = tileNames.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      const conv = Number(tileSqftPerBox) || 16;
      for (const n of names) {
        push({
          category: 'tiles',
          brand: cleanBrand,
          item_name: [n, tileSize, tileFinish].filter(Boolean).join(' '),
          base_uom: 'box',
          alt_uom: 'sqft',
          conversion_factor: conv,
          hsn_code: '6907',
          gst_rate: 18,
          track_batch_shade: true,
        });
      }
    } else if (cat === 'doors') {
      for (const t0 of doorThick) {
        const t = /[a-z]/i.test(t0) ? t0 : `${t0}mm`;
        for (const sz of doorSizes) {
          push({
            category: 'doors',
            brand: cleanBrand,
            item_name: [doorCore, 'Door', t, sz].filter(Boolean).join(' '),
            base_uom: 'piece',
            hsn_code: '4418',
            gst_rate: 18,
            track_batch_shade: false,
          });
        }
      }
    } else if (cat === 'hardware') {
      const cfg = HARDWARE_SUBTYPES[hwSubtype] || HARDWARE_SUBTYPES['Kitchen Basket'];
      for (const sz of hwSizes) {
        push({
          category: 'hardware',
          brand: cleanBrand,
          item_name: [hwSubtype, sz, hwFinish].filter(Boolean).join(' '),
          base_uom: cfg.uom,
          hsn_code: cfg.hsn,
          gst_rate: 18,
          track_batch_shade: false,
        });
      }
    } else if (cat === 'glue') {
      const cfg = ADHESIVE_SUBTYPES.find((a) => a.label === adhSubtype) || ADHESIVE_SUBTYPES[0];
      for (const pk of adhPacks) {
        push({
          category: 'glue',
          brand: cleanBrand,
          item_name: [adhSubtype, pk].filter(Boolean).join(' '),
          base_uom: adhUnit || cfg.defaultUnit,
          hsn_code: cfg.hsn,
          gst_rate: cfg.gst,
          track_batch_shade: false,
        });
      }
    } else if (cat === 'custom') {
      const a1 = customAttr1.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      const a2 = customAttr2.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      const cName = customCategoryName.trim().toLowerCase() || 'custom';
      const firstList = a1.length > 0 ? a1 : [''];
      const secondList = a2.length > 0 ? a2 : [''];
      for (const x of firstList) {
        for (const y of secondList) {
          const name = [x, y].filter(Boolean).join(' ');
          if (!name) continue;
          push({
            category: cName,
            brand: cleanBrand,
            item_name: name,
            base_uom: customUom.trim() || 'pcs',
            hsn_code: customHsn.trim(),
            gst_rate: Number(customGst) || 18,
            track_batch_shade: false,
          });
        }
      }
    }
    return out.slice(0, 60);
  }, [
    cat, brand, defaultQty, defaultMrp, draftOverrides,
    plyCore, plyGrade, plyThick, plySizes,
    lamType, lamFinish, lamSeries, lamNumbers,
    tileSize, tileFinish, tileSqftPerBox, tileNames,
    doorCore, doorThick, doorSizes,
    hwSubtype, hwSizes, hwFinish,
    adhSubtype, adhPacks, adhUnit,
    customCategoryName, customAttr1, customAttr2, customUom, customHsn, customGst,
  ]);

  const bulkInsert = async (rows: Array<{ category: string; brand: string | null; item_name: string; base_uom: string; alt_uom?: string | null; conversion_factor?: number | null; hsn_code?: string | null; gst_rate?: number; track_batch_shade?: boolean; qty: number; mrp: number | null }>) => {
    const supabase = getSupabaseBrowser();
    if (!supabase || rows.length === 0) return;
    setSaving(true);
    let okCount = 0;
    let failCount = 0;

    for (const r of rows) {
      const payload: Record<string, unknown> = {
        client_id: staff.client_id,
        category: r.category,
        brand: r.brand || null,
        item_name: r.item_name,
        base_uom: r.base_uom || 'pcs',
        alt_uom: r.alt_uom || null,
        conversion_factor: r.conversion_factor || null,
        secondary_uom: r.alt_uom || null,
        uom_conversion_factor: r.conversion_factor || 1,
        mrp: r.mrp,
        hsn_code: r.hsn_code || null,
        gst_rate: r.gst_rate ?? 18,
        track_batch_shade: Boolean(r.track_batch_shade),
        ai_aliases: [],
      };
      let ins = await supabase.from('client_items').insert(payload).select('id').single();
      if (ins.error && /secondary_uom|uom_conversion_factor/i.test(ins.error.message)) {
        const copy = { ...payload };
        delete copy.secondary_uom;
        delete copy.uom_conversion_factor;
        ins = await supabase.from('client_items').insert(copy).select('id').single();
      }
      if (ins.error || !ins.data) {
        failCount += 1;
        continue;
      }
      okCount += 1;
      if (r.qty > 0) {
        await apiFetch('/stock/in', {
          method: 'POST',
          body: JSON.stringify({
            item_id: ins.data.id,
            batch_shade_code: r.track_batch_shade ? 'Shade A' : 'DEFAULT',
            qty: r.qty,
            note: 'Opening Stock (Bulk Add)',
          }),
        }).catch(() => {});
      }
    }

    setSaving(false);
    if (okCount > 0) {
      showToast(`Added ${okCount} SKU${okCount === 1 ? '' : 's'}${failCount ? ` (${failCount} failed)` : ''}!`, 'success');
      await onSaved();
      onClose();
    } else {
      showToast('Could not add SKUs — check required fields', 'error');
    }
  };

  const addTableRow = () => {
    const last = tableRows[tableRows.length - 1];
    setTableRows((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).slice(2, 8),
        brand: last?.brand || '',
        item_name: '',
        category: last?.category || 'hardware',
        base_uom: last?.base_uom || 'pcs',
        qty: '',
        mrp: '',
      },
    ]);
  };

  if (mode === 'table') {
    const validCount = tableRows.filter((r) => r.item_name.trim()).length;
    return (
      <div className="space-y-3">
        <p className="text-xs text-slate-500">
          Fast spreadsheet entry for mixed Hardware, Kitchen Accessories, Fasteners, Putty or small items. Brand &amp; Unit auto-copy when adding a row.
        </p>
        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
          {tableRows.map((row, idx) => (
            <div key={row.id} className="grid grid-cols-12 gap-1.5 items-center">
              <input
                value={row.brand}
                onChange={(e) => setTableRows((p) => p.map((x) => (x.id === row.id ? { ...x, brand: e.target.value } : x)))}
                placeholder="Brand"
                className="col-span-3 rounded-lg border border-slate-200 bg-slate-50/50 px-2 py-1.5 text-xs"
              />
              <input
                value={row.item_name}
                onChange={(e) => setTableRows((p) => p.map((x) => (x.id === row.id ? { ...x, item_name: e.target.value } : x)))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && idx === tableRows.length - 1) {
                    e.preventDefault();
                    addTableRow();
                  }
                }}
                placeholder="Item Name *"
                className="col-span-4 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium"
              />
              <input
                value={row.base_uom}
                onChange={(e) => setTableRows((p) => p.map((x) => (x.id === row.id ? { ...x, base_uom: e.target.value } : x)))}
                placeholder="Unit"
                className="col-span-2 rounded-lg border border-slate-200 bg-slate-50/50 px-2 py-1.5 text-xs"
              />
              <input
                type="number"
                min={0}
                value={row.qty}
                onChange={(e) => setTableRows((p) => p.map((x) => (x.id === row.id ? { ...x, qty: e.target.value } : x)))}
                placeholder="Qty"
                className="col-span-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-xs tabular-nums"
              />
              {pricingEnabled ? (
                <input
                  type="number"
                  min={0}
                  value={row.mrp}
                  onChange={(e) => setTableRows((p) => p.map((x) => (x.id === row.id ? { ...x, mrp: e.target.value } : x)))}
                  placeholder="MRP"
                  className="col-span-2 rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-xs tabular-nums"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setTableRows((p) => p.filter((x) => x.id !== row.id))}
                  className="col-span-2 flex justify-center text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 pt-2">
          <button
            type="button"
            onClick={addTableRow}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add Row
          </button>
          <button
            type="button"
            disabled={saving || validCount === 0}
            onClick={() =>
              void bulkInsert(
                tableRows
                  .filter((r) => r.item_name.trim())
                  .map((r) => ({
                    category: r.category,
                    brand: r.brand.trim() || null,
                    item_name: r.item_name.trim(),
                    base_uom: r.base_uom.trim() || 'pcs',
                    qty: Math.max(0, Number(r.qty) || 0),
                    mrp: r.mrp !== '' ? Number(r.mrp) : null,
                  }))
              )
            }
            className="rounded-xl bg-[#C85A32] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#B24D28] disabled:opacity-50"
          >
            {saving ? 'Saving…' : `Save ${validCount} Items`}
          </button>
        </div>
      </div>
    );
  }

  const chipCls = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
      active
        ? 'border-[#C85A32] bg-[#C85A32] text-white'
        : 'border-slate-200 bg-white text-slate-700 hover:border-[#C85A32]/50'
    }`;

  return (
    <div className="space-y-3">
      {/* Category Pills */}
      <div className="flex flex-wrap gap-1.5">
        {MATRIX_CATEGORIES.map((c) => (
          <button key={c.id} type="button" onClick={() => { setCat(c.id); setDraftOverrides({}); }} className={chipCls(cat === c.id)}>
            {c.label}
          </button>
        ))}
      </div>

      {/* Shared Brand & Default Qty/MRP */}
      <div className="grid grid-cols-3 gap-2">
        <input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Brand (e.g. Century)" className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs font-medium" />
        <input type="number" min={0} value={defaultQty} onChange={(e) => setDefaultQty(e.target.value)} placeholder="Default Qty" className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs tabular-nums" />
        {pricingEnabled && <input type="number" min={0} value={defaultMrp} onChange={(e) => setDefaultMrp(e.target.value)} placeholder="Default MRP ₹" className="rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs tabular-nums" />}
      </div>

      {/* Trade-Specific Chips — every group is optional (tap again to clear) and extendable with "+ Add" */}
      <div className="space-y-2 rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC]/60 p-3 text-xs">
        {cat === 'plywood' && (
          <>
            {renderGroup('ply_core', 'Core / Type', PLYWOOD_CORES, [plyCore], (v) => setPlyCore(plyCore === v ? '' : v))}
            {renderGroup('ply_grade', 'Grade', PLYWOOD_GRADES, [plyGrade], (v) => setPlyGrade(plyGrade === v ? '' : v))}
            {renderGroup('ply_thick', 'Thickness (multi)', PLYWOOD_THICKNESS, plyThick, (v) => setPlyThick((p) => toggleChip(p, v)), { fmt: (x) => (/[a-z]/i.test(x) ? x : `${x}mm`) })}
            {renderGroup('ply_size', 'Size (multi)', PLYWOOD_SIZES.map((s) => s.label), plySizes, (v) => setPlySizes((p) => toggleChip(p, v)), { fmt: (x) => `${x} (${sqftFromLabel(x)} sqft)`, norm: (x) => x.replace(/\s*[x*]\s*/i, '×') })}
          </>
        )}

        {cat === 'laminates' && (
          <>
            {renderGroup('lam_type', 'Type / Thickness', LAMINATE_TYPES, [lamType], (v) => setLamType(lamType === v ? '' : v))}
            {renderGroup('lam_finish', 'Finish', LAMINATE_FINISHES, [lamFinish], (v) => setLamFinish(lamFinish === v ? '' : v))}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input value={lamSeries} onChange={(e) => setLamSeries(e.target.value)} placeholder="Series / Folder (optional)" className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs" />
              <input value={lamNumbers} onChange={(e) => setLamNumbers(e.target.value)} placeholder="Design Nos: 101, 102, 2104…" className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs" />
            </div>
          </>
        )}

        {cat === 'tiles' && (
          <>
            {renderGroup('tile_size', 'Size', TILE_SIZES.map((s) => s.label), [tileSize], (v) => {
              setTileSize(tileSize === v ? '' : v);
              const f = TILE_SIZES.find((s) => s.label === v);
              if (f) setTileSqftPerBox(String(f.sqftPerBox));
            })}
            {renderGroup('tile_finish', 'Finish', TILE_FINISHES, [tileFinish], (v) => setTileFinish(tileFinish === v ? '' : v))}
            <div className="grid grid-cols-3 gap-2">
              <input value={tileNames} onChange={(e) => setTileNames(e.target.value)} placeholder="Series names (comma-sep)" className="col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs" />
              <input type="number" min={1} step="any" value={tileSqftPerBox} onChange={(e) => setTileSqftPerBox(e.target.value)} placeholder="SqFt/Box" className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
            </div>
          </>
        )}

        {cat === 'doors' && (
          <>
            {renderGroup('door_core', 'Core / Type', DOOR_CORES, [doorCore], (v) => setDoorCore(doorCore === v ? '' : v))}
            {renderGroup('door_thick', 'Thickness (multi)', DOOR_THICKNESS, doorThick, (v) => setDoorThick((p) => toggleChip(p, v)), { fmt: (x) => (/[a-z]/i.test(x) ? x : `${x}mm`) })}
            {renderGroup('door_size', 'Sizes in inches (multi)', DOOR_SIZES, doorSizes, (v) => setDoorSizes((p) => toggleChip(p, v)), { norm: (x) => x.replace(/\s*[x*]\s*/i, '×') })}
          </>
        )}

        {cat === 'hardware' && (
          <>
            {renderGroup('hw_type', 'Type', Object.keys(HARDWARE_SUBTYPES), [hwSubtype], (v) => {
              setHwSubtype(v);
              setHwSizes((HARDWARE_SUBTYPES[v]?.sizes || []).slice(0, 3));
            })}
            {renderGroup(`hw_size_${hwSubtype}`, 'Sizes / Spec (multi)', HARDWARE_SUBTYPES[hwSubtype]?.sizes || [], hwSizes, (v) => setHwSizes((p) => toggleChip(p, v)))}
            {renderGroup('hw_finish', 'Finish', HARDWARE_FINISHES, [hwFinish], (v) => setHwFinish(hwFinish === v ? '' : v))}
          </>
        )}

        {cat === 'glue' && (
          <>
            {renderGroup('adh_type', 'Product', ADHESIVE_SUBTYPES.map((a) => a.label), [adhSubtype], (v) => {
              setAdhSubtype(v);
              const f = ADHESIVE_SUBTYPES.find((a) => a.label === v);
              if (f) setAdhUnit(f.defaultUnit);
            })}
            {renderGroup('adh_pack', 'Pack Sizes (multi)', ADHESIVE_PACK_SIZES, adhPacks, (v) => setAdhPacks((p) => toggleChip(p, v)))}
            {renderGroup('adh_unit', 'Unit', ADHESIVE_UNITS, [adhUnit], (v) => setAdhUnit(v))}
          </>
        )}

        {cat === 'custom' && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input value={customCategoryName} onChange={(e) => setCustomCategoryName(e.target.value)} placeholder="Category (e.g. Paint, Sanitaryware)" className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs" />
            <div className="flex gap-1.5">
              <input value={customUom} onChange={(e) => setCustomUom(e.target.value)} placeholder="Unit" className="w-1/3 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
              <input value={customHsn} onChange={(e) => setCustomHsn(e.target.value)} placeholder="HSN" className="w-1/3 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
              <input type="number" value={customGst} onChange={(e) => setCustomGst(e.target.value)} placeholder="GST%" className="w-1/3 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
            </div>
            <input value={customAttr1} onChange={(e) => setCustomAttr1(e.target.value)} placeholder="Attribute 1 (comma-sep): White, Ivory" className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs" />
            <input value={customAttr2} onChange={(e) => setCustomAttr2(e.target.value)} placeholder="Attribute 2 (comma-sep): 1L, 4L, 10L" className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs" />
          </div>
        )}
      </div>

      {/* Preview Table */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
          <span className="inline-flex items-center gap-1"><Sparkles className="h-3.5 w-3.5 text-[#C85A32]" /> {generatedVariants.length} SKU{generatedVariants.length === 1 ? '' : 's'} ready to add</span>
          {Object.keys(draftOverrides).length > 0 && (
            <button type="button" onClick={() => setDraftOverrides({})} className="text-[#C85A32] hover:underline">Reset</button>
          )}
        </div>
        <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {generatedVariants.length === 0 ? (
            <p className="p-4 text-center text-xs text-slate-400">Select chips above to generate variants.</p>
          ) : (
            generatedVariants.map((v) => (
              <div key={v.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                <input
                  value={v.item_name}
                  onChange={(e) => setDraftOverrides((p) => ({ ...p, [v.id]: { ...p[v.id], name: e.target.value } }))}
                  title={v.brand ? `Brand: ${v.brand}` : 'Tap to edit name'}
                  className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs font-medium text-slate-800 hover:border-slate-200 focus:border-[#C85A32] focus:bg-white focus:outline-none"
                />
                <input
                  type="number"
                  min={0}
                  value={v.qty}
                  onChange={(e) => setDraftOverrides((p) => ({ ...p, [v.id]: { ...p[v.id], qty: e.target.value } }))}
                  placeholder="Qty"
                  className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs tabular-nums"
                />
                {pricingEnabled && (
                  <input
                    type="number"
                    min={0}
                    value={v.mrp}
                    onChange={(e) => setDraftOverrides((p) => ({ ...p, [v.id]: { ...p[v.id], mrp: e.target.value } }))}
                    placeholder="MRP"
                    className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-xs tabular-nums"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setDraftOverrides((p) => ({ ...p, [v.id]: { ...p[v.id], removed: true } }))}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <button
        type="button"
        disabled={saving || generatedVariants.length === 0}
        onClick={() =>
          void bulkInsert(
            generatedVariants.map((v) => ({
              category: v.category,
              brand: v.brand || null,
              item_name: v.item_name,
              base_uom: v.base_uom,
              alt_uom: v.alt_uom,
              conversion_factor: v.conversion_factor,
              hsn_code: v.hsn_code,
              gst_rate: v.gst_rate,
              track_batch_shade: v.track_batch_shade,
              qty: Math.max(0, Number(v.qty) || 0),
              mrp: v.mrp !== '' ? Number(v.mrp) : null,
            }))
          )
        }
        className="w-full rounded-2xl bg-[#C85A32] py-3 text-xs font-bold text-white shadow-md shadow-[#C85A32]/20 hover:bg-[#B24D28] disabled:opacity-50"
      >
        {saving ? 'Adding SKUs…' : `Save All ${generatedVariants.length} SKUs`}
      </button>
    </div>
  );
}
