'use client';

import { useEffect, useRef, useState } from 'react';
import { X, Sparkles, MessageSquare, Camera, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ui/ToastContext';

const SAMPLE_ORDERS: Array<{ label: string; text: string }> = [
  { label: 'Sample #1 (Ply + Glue)', text: '20 sh century 18mm sainik, 5 balti fevicol marine' },
  { label: 'Sample #2 (Tiles + Tape)', text: '12 box kajaria statuario 600x1200 shade A, 4 roll white edge banding' },
  {
    label: 'Custom CNC Size Sample',
    text: '2 pcs 4x2 ft 18mm HDHMR CNC jali, 1 pc 78x33 in pine door — for Verma Interiors',
  },
];

interface PasteWhatsAppModalProps {
  open: boolean;
  onClose: () => void;
  onIngested: () => Promise<void>;
}

export function PasteWhatsAppModal({ open, onClose, onIngested }: PasteWhatsAppModalProps) {
  const { showToast } = useToast();
  const [rawText, setRawText] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select an image file (JPG, PNG, WEBP)', 'warning');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setImageFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setErrorMsg(null);
  };

  const clearImage = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setImageFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim() && !imageFile) return;
    setParsing(true);
    setErrorMsg(null);
    try {
      let res: { ok?: boolean; draft?: { parsed_json?: { order_kind?: string } } };
      if (imageFile) {
        const fd = new FormData();
        fd.append('file', imageFile);
        if (rawText.trim()) fd.append('raw_text', rawText.trim());
        if (senderPhone.trim()) fd.append('sender_phone', senderPhone.trim());
        res = await apiFetch('/whatsapp/ingest-media', {
          method: 'POST',
          body: fd,
        });
      } else {
        res = await apiFetch('/whatsapp/ingest', {
          method: 'POST',
          body: JSON.stringify({
            raw_text: rawText.trim(),
            sender_phone: senderPhone.trim() || undefined,
          }),
        });
      }

      const isCustom = res?.draft?.parsed_json?.order_kind === 'custom';
      showToast(
        isCustom
          ? 'Custom-size order detected! Ready to open in Custom Bill / DC.'
          : 'AI parsed WhatsApp message into Draft Queue!',
        'success'
      );
      setRawText('');
      setSenderPhone('');
      clearImage();
      await onIngested();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI parse failed';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setParsing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 !mt-0 flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-200/80 bg-white p-5 pb-[max(24px,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <MessageSquare className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Paste Text or Upload DM Photo</h2>
              <p className="text-xs text-slate-500">
                Auto-detects standard vs custom CNC cut-size orders
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Photo upload / camera input */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            {previewUrl ? (
              <div className="flex items-center gap-3 rounded-2xl border border-[#F2D5C8] bg-[#FBF1EC] p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt="Uploaded DM preview"
                  className="h-14 w-14 rounded-xl object-cover border border-white shadow-sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-[#111827]">
                    {imageFile?.name || 'DM Photo'}
                  </p>
                  <p className="text-[11px] text-[#9E4222]">
                    AI Vision will read items, sizes &amp; detect custom CNC cuts
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearImage}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-rose-600"
                  aria-label="Remove photo"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-3 text-xs font-semibold text-slate-700 transition hover:border-[#C85A32] hover:bg-[#FBF1EC]/60 hover:text-[#C85A32]"
              >
                <Camera className="h-4 w-4" />
                Upload DM / Custom Size Slip Photo
              </button>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              1-Tap Order Samples
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_ORDERS.map((sample, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setRawText(sample.text)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    idx === 2
                      ? 'border-[#F2D5C8] bg-[#FBF1EC] text-[#C85A32] hover:border-[#C85A32]'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-[#E6B8A2] hover:bg-[#FBF1EC] hover:text-[#C85A32]'
                  }`}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </div>

          <textarea
            required={!imageFile}
            rows={4}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={
              imageFile
                ? 'Optional note / buyer name for this photo...'
                : 'Paste buyer WhatsApp text here, e.g. "2 pcs 4x2 ft 18mm HDHMR CNC jali"'
            }
            className="w-full rounded-2xl border border-slate-200 bg-slate-50/50 p-3.5 text-sm focus:border-[#C85A32] focus:bg-white focus:outline-none"
          />

          <input
            value={senderPhone}
            onChange={(e) => setSenderPhone(e.target.value)}
            placeholder="Forwarding staff phone (optional)"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2 text-xs focus:border-[#C85A32] focus:bg-white focus:outline-none"
          />

          <button
            type="submit"
            disabled={parsing || (!rawText.trim() && !imageFile)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#C85A32] py-2.5 text-sm font-semibold text-white shadow-md shadow-[#C85A32]/20 disabled:opacity-40"
          >
            <Sparkles className="h-4 w-4" />
            {parsing
              ? imageFile
                ? 'Reading photo with AI...'
                : 'Parsing with AI...'
              : 'Parse into Draft Queue'}
          </button>
        </form>
      </div>
    </div>
  );
}
