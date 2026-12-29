export interface ParsedWhatsAppOrderItem {
  matched_item_id: string | null;
  raw_text: string;
  qty: number;
  uom: string;
  shade_hint: string | null;
  confidence: number;
  size_spec?: string | null;
  sqft?: number | null;
}

export interface ParsedWhatsAppOrder {
  party_hint: string | null;
  order_kind?: 'standard' | 'custom';
  items: ParsedWhatsAppOrderItem[];
}

export interface ParsedPurchaseBillItem {
  brand: string;
  item_name: string;
  category: string;
  hsn_code: string;
  gst_rate: number;
  qty: number;
  base_uom: string;
  mrp?: number | null;
}

export interface ParsedPurchaseBill {
  supplier_name: string;
  items: ParsedPurchaseBillItem[];
}

export type CatalogItemInput = {
  id: string;
  item_name: string;
  base_uom: string;
  ai_aliases: string[];
};

const CUSTOM_ORDER_KEYWORDS_RE =
  /\b(cnc|jali|jaali|cut\s*-?\s*size|custom|carving|router|grooving|fluted\s+cut|odd\s+size|door\s+size|mandap|panel\s+cut)\b/i;

const DIMENSION_RE =
  /(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(ft|feet|'|in|inch|inches|"|mm)?\b/i;

/**
 * Pure deterministic helper that detects custom/odd cut sizes (e.g. `4x2 ft`, `78x33 in`, `1200x600 mm`)
 * and CNC/custom-order keywords in a line of text.
 * Standard `8x4 ft` / `4x8 ft` full sheets stay `isCustom: false` unless custom keywords are present.
 */
export function detectCustomSizeFromText(text: string): {
  sizeSpec: string | null;
  sqft: number | null;
  isCustom: boolean;
} {
  const src = String(text || '').trim();
  const hasCustomKeyword = CUSTOM_ORDER_KEYWORDS_RE.test(src);
  const match = src.match(DIMENSION_RE);

  if (!match) {
    return { sizeSpec: null, sqft: null, isCustom: hasCustomKeyword };
  }

  const l = Number(match[1]);
  const w = Number(match[2]);
  const rawUnit = (match[3] || '').toLowerCase();

  if (!(l > 0) || !(w > 0)) {
    return { sizeSpec: null, sqft: null, isCustom: hasCustomKeyword };
  }

  let unit: 'ft' | 'in' | 'mm' = 'ft';
  if (rawUnit === 'mm') unit = 'mm';
  else if (rawUnit === 'in' || rawUnit === 'inch' || rawUnit === 'inches' || rawUnit === '"') unit = 'in';
  else if (rawUnit === 'ft' || rawUnit === 'feet' || rawUnit === "'") unit = 'ft';
  else {
    // Heuristic when unit is omitted: very large dims (> 200) are mm, > 15 are inches, else ft
    if (Math.max(l, w) >= 200) unit = 'mm';
    else if (Math.max(l, w) > 15) unit = 'in';
    else unit = 'ft';
  }

  let rawSqft = l * w;
  if (unit === 'in') rawSqft = (l * w) / 144;
  else if (unit === 'mm') rawSqft = (l * w) / 92903.04;

  const sqft = Math.round(rawSqft * 100) / 100;
  const sizeSpec = `${match[1]}x${match[2]} ${unit}`;

  const isStandardFullSheet =
    unit === 'ft' && ((l === 8 && w === 4) || (l === 4 && w === 8));

  const isCustom = hasCustomKeyword || !isStandardFullSheet;
  return { sizeSpec, sqft, isCustom };
}

function enrichParsedOrder(
  parsed: ParsedWhatsAppOrder,
  fullText: string
): ParsedWhatsAppOrder {
  let anyCustom = CUSTOM_ORDER_KEYWORDS_RE.test(fullText);

  const items = (parsed.items || []).map((it) => {
    const combinedText = [it.raw_text, it.size_spec || ''].filter(Boolean).join(' ');
    const detected = detectCustomSizeFromText(combinedText);
    const sizeSpec = it.size_spec || detected.sizeSpec || null;
    const sqft =
      typeof it.sqft === 'number' && it.sqft > 0
        ? Math.round(it.sqft * 100) / 100
        : detected.sqft;
    if (detected.isCustom || Boolean(it.size_spec)) {
      anyCustom = true;
    }
    return {
      matched_item_id: it.matched_item_id || null,
      raw_text: String(it.raw_text || fullText),
      qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
      uom: String(it.uom || 'unit'),
      shade_hint: it.shade_hint ?? null,
      confidence: typeof it.confidence === 'number' ? it.confidence : 0.7,
      size_spec: sizeSpec,
      sqft: sqft ?? null,
    };
  });

  const orderKind: 'standard' | 'custom' =
    parsed.order_kind === 'custom' || anyCustom ? 'custom' : 'standard';

  return {
    party_hint: parsed.party_hint ?? null,
    order_kind: orderKind,
    items,
  };
}

let cachedGroqModel: string | null = null;

/**
 * Resolves an active chat model from the user's Groq account automatically,
 * avoiding 404 model_not_found errors when Groq deprecates or rotates models.
 */
export async function resolveGroqModel(apiKey: string): Promise<string> {
  if (process.env.GROQ_MODEL) return process.env.GROQ_MODEL;
  if (cachedGroqModel) return cachedGroqModel;

  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id: string; active?: boolean }> };
      const ids = (json.data || [])
        .map((m) => m.id)
        .filter(
          (id) =>
            !/(whisper|tts|playai|guard|safeguard|embed|orpheus|compound)/i.test(id)
        );

      const preferredOrder = [
        'llama-3.3-70b-versatile',
        'meta-llama/llama-4-scout-17b-16e-instruct',
        'meta-llama/llama-4-maverick-17b-128e-instruct',
        'qwen/qwen3-32b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
        'llama-3.1-8b-instant',
      ];

      for (const pref of preferredOrder) {
        if (ids.includes(pref)) {
          cachedGroqModel = pref;
          return pref;
        }
      }
      if (ids.length > 0) {
        cachedGroqModel = ids[0];
        return ids[0];
      }
    }
  } catch {
    // Fallback below
  }

  return 'llama-3.1-8b-instant';
}

async function callJsonLLM(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const provider = (process.env.LLM_PROVIDER || 'groq').toLowerCase();

  if (provider === 'groq' && process.env.GROQ_API_KEY) {
    const model = await resolveGroqModel(process.env.GROQ_API_KEY);
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content ?? null;
    }
  }

  if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
        }),
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    }
  }

  return null;
}

/**
 * 1. parseWhatsAppOrder(rawText, mediaUrl, clientItemsWithAliases)
 * Matches raw WhatsApp forwarded messages against the tenant's SKU catalog + ai_aliases,
 * and auto-detects custom-size / CNC orders (`order_kind: 'custom'`) with `size_spec` & `sqft`.
 */
export async function parseWhatsAppOrder(
  rawText: string,
  _mediaUrl: string | null,
  clientItemsWithAliases: CatalogItemInput[]
): Promise<ParsedWhatsAppOrder> {
  const catalogContext = clientItemsWithAliases
    .slice(0, 150)
    .map((i) => `${i.id} | ${i.item_name} (${i.base_uom}) | aliases: ${(i.ai_aliases || []).join(', ')}`)
    .join('\n');

  const systemPrompt = [
    'You extract B2B interior building-material orders (tiles, plywood, doors, laminates, glue, tapes, CNC/custom cut panels) into strict JSON.',
    'Classify order_kind as "custom" when the message contains odd/custom cut dimensions (e.g. 4x2 ft, 2x2, 78x33 in, 1200x600 mm) OR CNC/jali/carving/cut-size work; otherwise "standard".',
    'For every item, extract size_spec (e.g. "4x2 ft", "78x33 in", or null) and sqft (per-piece area in sq.ft rounded to 2 decimals, or null).',
    'Return ONLY JSON matching:',
    '{"party_hint": string|null, "order_kind": "standard"|"custom", "items": [{"matched_item_id": "uuid"|null, "raw_text": string, "qty": number, "uom": string, "shade_hint": string|null, "confidence": number, "size_spec": string|null, "sqft": number|null}]}',
    'Match matched_item_id from the provided catalog list using item_name or aliases when confident; otherwise null.',
  ].join('\n');

  const userPrompt = `CATALOG:\n${catalogContext || '(empty)'}\n\nMESSAGE:\n${rawText}`;
  const rawJson = rawText.trim() ? await callJsonLLM(systemPrompt, userPrompt) : null;

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as ParsedWhatsAppOrder;
      if (Array.isArray(parsed.items)) {
        return enrichParsedOrder(parsed, rawText);
      }
    } catch {
      // Fallback below
    }
  }

  // Deterministic regex fallback when no LLM key is configured
  const partyMatch = rawText.match(/(?:for|party|buyer)\s*[:-]?\s*([A-Za-z][A-Za-z0-9\s.&'-]{2,40})$/i);
  const lines = rawText
    .split(/\r?\n|,/)
    .map((l) => l.trim())
    .filter(Boolean);

  return enrichParsedOrder(
    {
      party_hint: partyMatch ? partyMatch[1].trim() : null,
      order_kind: 'standard',
      items: lines.map((line) => {
        const qtyMatch = line.match(/(\d+(?:\.\d+)?)/);
        const qty = qtyMatch ? Number(qtyMatch[1]) : 1;
        const lower = line.toLowerCase();
        const matched = clientItemsWithAliases.find(
          (c) =>
            lower.includes(c.item_name.toLowerCase()) ||
            (c.ai_aliases || []).some((a) => a && lower.includes(a.toLowerCase()))
        );
        const detected = detectCustomSizeFromText(line);
        return {
          matched_item_id: matched?.id ?? null,
          raw_text: line,
          qty,
          uom: detected.isCustom && detected.sizeSpec ? 'pcs' : matched?.base_uom || 'unit',
          shade_hint: null,
          confidence: matched ? 0.85 : 0.45,
          size_spec: detected.sizeSpec,
          sqft: detected.sqft,
        };
      }),
    },
    rawText
  );
}

/**
 * 1b. parseWhatsAppOrderImage(imageBuffer, mimeType, rawText, clientItemsWithAliases)
 * Reads a photo of a handwritten/printed DM, CNC cutting list, or custom-size order slip
 * strictly in memory using Groq Vision, and detects standard vs custom-size orders.
 */
export async function parseWhatsAppOrderImage(
  imageBuffer: Buffer,
  mimeType: string,
  rawText: string | null,
  clientItemsWithAliases: CatalogItemInput[]
): Promise<ParsedWhatsAppOrder> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    if (rawText && rawText.trim()) {
      return parseWhatsAppOrder(rawText, null, clientItemsWithAliases);
    }
    throw new Error('GROQ_API_KEY is required for DM photo scanning');
  }

  const model = await resolveGroqVisionModel(apiKey);
  const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
  const dataUrl = `data:${safeMime};base64,${imageBuffer.toString('base64')}`;

  const catalogContext = clientItemsWithAliases
    .slice(0, 120)
    .map((i) => `${i.id} | ${i.item_name} (${i.base_uom}) | aliases: ${(i.ai_aliases || []).join(', ')}`)
    .join('\n');

  const prompt = [
    'You are reading a photo of a customer order slip, handwritten DM, or CNC/custom-size cutting list for an Indian plywood, door, laminate, tile & hardware shop.',
    'Classify order_kind as "custom" if ANY line has odd/custom dimensions (like 4x2 ft, 2x2 ft, 78x33 in, 1200x600 mm) OR mentions CNC/jali/carving/cut-size work; otherwise "standard".',
    'Extract party_hint (buyer/company name if visible), order_kind ("standard"|"custom"), and every line item with: matched_item_id (from catalog if confident, else null), raw_text (include material + thickness + description), qty (number of pieces/sheets), uom, shade_hint (or null), confidence (0-1), size_spec (e.g. "4x2 ft", "78x33 in", or null), and sqft (single-piece area in sq.ft rounded to 2 decimals, or null).',
    rawText?.trim() ? `USER CAPTION/NOTE: ${rawText.trim()}` : '',
    `CATALOG:\n${catalogContext || '(empty)'}`,
    'Return ONLY valid JSON matching:',
    '{"party_hint": string|null, "order_kind": "standard"|"custom", "items": [{"matched_item_id": "uuid"|null, "raw_text": string, "qty": number, "uom": string, "shade_hint": string|null, "confidence": number, "size_spec": string|null, "sqft": number|null}]}',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`DM photo scan failed (${res.status}): ${errText.slice(0, 140)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) {
    return enrichParsedOrder({ party_hint: null, order_kind: 'standard', items: [] }, rawText || '');
  }

  try {
    const parsed = JSON.parse(content) as ParsedWhatsAppOrder;
    if (Array.isArray(parsed.items)) {
      return enrichParsedOrder(parsed, rawText || '');
    }
  } catch {
    // Fallback below
  }

  return enrichParsedOrder({ party_hint: null, order_kind: 'standard', items: [] }, rawText || '');
}

/**
 * 2. parsePurchaseBillPDF(pdfText) -- Extracts SKUs, quantities, HSN/GST & optional MRP/rate.
 */
export async function parsePurchaseBillPDF(pdfText: string): Promise<ParsedPurchaseBill> {
  const systemPrompt = [
    'You extract supplier purchase bill line items for an interior building-materials distributor.',
    'Extract item_name, brand, category, hsn_code, gst_rate, qty, base_uom, and optional mrp (unit price/MRP if printed, otherwise null).',
    'Return ONLY JSON matching:',
    '{"supplier_name": string, "items": [{"brand": string, "item_name": string, "category": "tiles"|"plywood"|"doors"|"laminates"|"panels"|"glue"|"tapes", "hsn_code": string, "gst_rate": number, "qty": number, "base_uom": string, "mrp": number|null}]}',
  ].join('\n');

  const rawJson = pdfText.trim() ? await callJsonLLM(systemPrompt, pdfText.slice(0, 12000)) : null;

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as ParsedPurchaseBill;
      if (Array.isArray(parsed.items)) {
        return {
          supplier_name: String(parsed.supplier_name || ''),
          items: parsed.items.map((it) => ({
            brand: String(it.brand || ''),
            item_name: String(it.item_name || ''),
            category: String(it.category || 'plywood'),
            hsn_code: String(it.hsn_code || ''),
            gst_rate: Number(it.gst_rate) || 18,
            qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
            base_uom: String(it.base_uom || 'unit'),
            mrp: typeof it.mrp === 'number' && it.mrp > 0 ? it.mrp : null,
          })),
        };
      }
    } catch {
      // Fallback below
    }
  }

  return { supplier_name: '', items: [] };
}

let cachedGroqVisionModel: string | null = null;

async function resolveGroqVisionModel(apiKey: string): Promise<string> {
  if (process.env.GROQ_VISION_MODEL) return process.env.GROQ_VISION_MODEL;
  if (cachedGroqVisionModel) return cachedGroqVisionModel;

  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      const ids = (json.data || []).map((m) => m.id);
      const preferred = [
        'meta-llama/llama-4-scout-17b-16e-instruct',
        'meta-llama/llama-4-maverick-17b-128e-instruct',
      ];
      for (const p of preferred) {
        if (ids.includes(p)) {
          cachedGroqVisionModel = p;
          return p;
        }
      }
      const anyVision = ids.find((id) => /(llama-4|vision)/i.test(id));
      if (anyVision) {
        cachedGroqVisionModel = anyVision;
        return anyVision;
      }
    }
  } catch {
    // Fall through to default
  }
  return 'meta-llama/llama-4-scout-17b-16e-instruct';
}

/**
 * 3. parsePurchaseBillImage(imageBuffer, mimeType)
 * Reads a snapped photo or uploaded image of a supplier bill strictly in memory
 * using Groq Vision, returns structured SKUs + optional prices, and discards the image.
 */
export async function parsePurchaseBillImage(
  imageBuffer: Buffer,
  mimeType: string
): Promise<ParsedPurchaseBill> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is required for photo bill scanning');
  }

  const model = await resolveGroqVisionModel(apiKey);
  const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
  const dataUrl = `data:${safeMime};base64,${imageBuffer.toString('base64')}`;

  const prompt = [
    'You are reading a photo of an Indian interior/building-materials supplier bill (plywood, laminates, tiles, doors, panels, glue, tapes).',
    'Extract the supplier_name and every line item with: brand, item_name, category ("tiles"|"plywood"|"doors"|"laminates"|"panels"|"glue"|"tapes"), hsn_code, gst_rate, qty, base_uom (sheet/box/pcs/roll/bucket/unit), and mrp (unit price or MRP number if visible, else null).',
    'Return ONLY valid JSON matching:',
    '{"supplier_name": string, "items": [{"brand": string, "item_name": string, "category": string, "hsn_code": string, "gst_rate": number, "qty": number, "base_uom": string, "mrp": number|null}]}',
  ].join('\n');

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Vision scan failed (${res.status}): ${errText.slice(0, 140)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  if (!content) return { supplier_name: '', items: [] };

  try {
    const parsed = JSON.parse(content) as ParsedPurchaseBill;
    if (Array.isArray(parsed.items)) {
      return {
        supplier_name: String(parsed.supplier_name || ''),
        items: parsed.items
          .filter((it) => it && String(it.item_name || '').trim().length > 0)
          .map((it) => ({
            brand: String(it.brand || ''),
            item_name: String(it.item_name || '').trim(),
            category: String(it.category || 'plywood').toLowerCase(),
            hsn_code: String(it.hsn_code || ''),
            gst_rate: Number(it.gst_rate) || 18,
            qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
            base_uom: String(it.base_uom || 'unit'),
            mrp: typeof it.mrp === 'number' && it.mrp > 0 ? it.mrp : null,
          })),
      };
    }
  } catch {
    // Ignore malformed JSON
  }

  return { supplier_name: '', items: [] };
}
