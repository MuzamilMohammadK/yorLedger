import React from 'react';
import { Download, ExternalLink, Share2 } from 'lucide-react';
import type { PdfFallbackState } from '../../lib/openPdf';
import { shareFile } from '../../lib/platform';

interface Props {
  fallback: PdfFallbackState;
  onRetry?: () => void;
}

/**
 * Visible fallback controls when opening a PDF on mobile (Open in browser, Download PDF, Share).
 */
export const PdfFallbackBar: React.FC<Props> = ({ fallback, onRetry }) => {
  return (
    <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-indigo-900 mr-auto">PDF ready:</span>
      <a
        href={fallback.url}
        target="_blank"
        rel="noopener noreferrer"
        className="min-h-[38px] px-3 rounded-lg bg-indigo-600 text-white font-bold inline-flex items-center gap-1.5"
      >
        <ExternalLink className="w-3.5 h-3.5" /> Open in browser
      </a>
      <a
        href={fallback.url}
        download={fallback.filename}
        className="min-h-[38px] px-3 rounded-lg border border-indigo-300 bg-white text-indigo-800 font-bold inline-flex items-center gap-1.5"
      >
        <Download className="w-3.5 h-3.5" /> Download PDF
      </a>
      <button
        type="button"
        onClick={() => shareFile(fallback.blob, fallback.filename, fallback.title)}
        className="min-h-[38px] px-3 rounded-lg border border-indigo-300 bg-white text-indigo-800 font-bold inline-flex items-center gap-1.5"
      >
        <Share2 className="w-3.5 h-3.5" /> Share
      </button>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold"
        >
          Retry
        </button>
      )}
    </div>
  );
};
