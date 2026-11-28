import React, { useEffect, useRef, useState } from 'react';
import { Upload, Trash2, Sparkles, Check, X } from 'lucide-react';

interface Props {
  currentUrl?: string | null;
  busy?: boolean;
  onUpload: (blob: Blob, fileName: string) => Promise<void>;
  onRemove: () => Promise<void>;
}

/**
 * Signature uploader with simple edge crop + "make white background transparent" canvas processing.
 */
export const SignatureEditor: React.FC<Props> = ({ currentUrl, busy = false, onUpload, onRemove }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [rawDataUrl, setRawDataUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState('signature.png');
  const [makeTransparent, setMakeTransparent] = useState(true);
  const [trimEdges, setTrimEdges] = useState(true);
  const [processedPreview, setProcessedPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFile = (file: File) => {
    setError(null);
    const type = file.type.toLowerCase();
    const isHeic = type === 'image/heic' || type === 'image/heif' || /\.heic$/i.test(file.name) || /\.heif$/i.test(file.name);
    if (!isHeic && !['image/png', 'image/jpeg', 'image/jpg', 'image/svg+xml'].includes(type)) {
      setError('Allowed formats: PNG, JPG, SVG');
      return;
    }
    if (file.size > 1 * 1024 * 1024) {
      setError('Signature file must be 1 MB or smaller');
      return;
    }
    setFileName(file.name.replace(/\.[^.]+$/, '') + '.png');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      if (isHeic) {
        const testImg = new Image();
        testImg.onerror = () => setError('HEIC photos are not supported by this browser. Please select a PNG or JPG image.');
        testImg.onload = () => setRawDataUrl(dataUrl);
        testImg.src = dataUrl;
      } else {
        setRawDataUrl(dataUrl);
      }
    };
    reader.onerror = () => setError('Could not read file. Check permissions and try again.');
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (!rawDataUrl) {
      setProcessedPreview(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const maxW = 600;
      const scale = Math.min(1, maxW / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 300) * scale));
      const h = Math.max(1, Math.round((img.height || 120) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;

      if (makeTransparent) {
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if (r > 232 && g > 232 && b > 232) {
            d[i + 3] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }

      if (trimEdges) {
        let minX = w, minY = h, maxX = 0, maxY = 0, found = false;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            const alpha = d[idx + 3];
            const lum = (d[idx] + d[idx + 1] + d[idx + 2]) / 3;
            if (alpha > 15 && lum < 245) {
              found = true;
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (found && maxX > minX && maxY > minY) {
          const pad = 6;
          const sx = Math.max(0, minX - pad);
          const sy = Math.max(0, minY - pad);
          const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
          const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);
          const out = document.createElement('canvas');
          out.width = sw;
          out.height = sh;
          out.getContext('2d')?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
          setProcessedPreview(out.toDataURL('image/png'));
          return;
        }
      }
      setProcessedPreview(canvas.toDataURL('image/png'));
    };
    img.src = rawDataUrl;
  }, [rawDataUrl, makeTransparent, trimEdges]);

  const commitUpload = async () => {
    if (!processedPreview) return;
    setError(null);
    try {
      const [header, b64] = processedPreview.split(',');
      const mime = /data:([^;]+)/.exec(header)?.[1] ?? 'image/png';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: mime });
      await onUpload(blob, fileName);
      setRawDataUrl(null);
      setProcessedPreview(null);
    } catch (e: any) {
      setError(e?.message || 'Could not upload signature. Check your connection and try again.');
    }
  };

  return (
    <div className="space-y-3">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/svg+xml"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
          e.target.value = '';
        }}
      />

      {currentUrl && !rawDataUrl && (
        <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
          <img src={currentUrl} alt="Authorised signature" className="max-h-12 max-w-[160px] object-contain" />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Replace
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onRemove}
              className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove
            </button>
          </div>
        </div>
      )}

      {!currentUrl && !rawDataUrl && (
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="w-full min-h-[48px] px-4 py-3 rounded-xl border-2 border-dashed border-slate-300 hover:border-indigo-400 text-sm font-semibold text-slate-700 flex items-center justify-center gap-2"
        >
          <Upload className="w-4 h-4 text-indigo-600" /> Upload signature (PNG / JPG / SVG, max 1 MB)
        </button>
      )}

      {rawDataUrl && (
        <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-3">
          <div className="bg-white rounded-lg border border-slate-200 p-3 flex items-center justify-center min-h-[84px]"
            style={{ backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)', backgroundSize: '10px 10px' }}>
            {processedPreview && <img src={processedPreview} alt="Signature preview" className="max-h-16 max-w-full object-contain" />}
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
              <input type="checkbox" checked={makeTransparent} onChange={e => setMakeTransparent(e.target.checked)} className="rounded" />
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" /> Make white background transparent
            </label>
            <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
              <input type="checkbox" checked={trimEdges} onChange={e => setTrimEdges(e.target.checked)} className="rounded" />
              Auto-crop whitespace
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={commitUpload}
              className="px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 inline-flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" /> Save signature
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setRawDataUrl(null)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
    </div>
  );
};
