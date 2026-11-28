import { isAndroidApp, isDesktopApp, shareFile } from './platform';

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export interface PdfFallbackState {
  url: string;
  blob: Blob;
  filename: string;
  title: string;
}

export interface OpenPdfOptions {
  getBlob: () => Promise<Blob>;
  getHttpsUrl?: () => Promise<string | null>;
  filename: string;
  title: string;
  onStatus?: (msg: string | null) => void;
  onFallback?: (fb: PdfFallbackState) => void;
  onError?: (msg: string) => void;
}

/**
 * Shared mobile-safe PDF opener used by every "Open PDF" / "View PDF" button:
 * - Opens a tab synchronously inside the tap handler to prevent mobile popup blocking.
 * - Detects installed PWA standalone mode & native wrappers, using Web Share / system viewer.
 * - Always exposes a visible fallback bar (Open in browser, Download PDF, Share) and error toast.
 */
export async function openPdf(opts: OpenPdfOptions): Promise<void> {
  const { getBlob, getHttpsUrl, filename, title, onStatus, onFallback, onError } = opts;
  onStatus?.('Preparing PDF…');

  // Installed Android/Desktop wrapper: hand off directly to native share / system PDF viewer
  if (isAndroidApp || isDesktopApp) {
    try {
      const blob = await getBlob();
      await shareFile(blob, filename, title);
    } catch (e: any) {
      onError?.(e?.message || 'Could not open PDF. Tap Download instead.');
    } finally {
      onStatus?.(null);
    }
    return;
  }

  // Installed PWA (iOS Home Screen / Android TWA): window.open / target="_blank" is often ignored
  if (isStandalonePwa()) {
    try {
      const httpsUrl = await getHttpsUrl?.().catch(() => null);
      if (httpsUrl) {
        window.location.assign(httpsUrl);
        return;
      }
      const blob = await getBlob();
      const url = URL.createObjectURL(blob);
      onFallback?.({ url, blob, filename, title });
      await shareFile(blob, filename, title);
    } catch (e: any) {
      onError?.(e?.message || 'Could not open PDF. Tap Download instead.');
    } finally {
      onStatus?.(null);
    }
    return;
  }

  // Browser tab: open the new tab synchronously during the user tap gesture
  const win = window.open('', '_blank');
  if (win) {
    try {
      win.document.write(
        '<!doctype html><html><head><title>Preparing PDF…</title></head>' +
        '<body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#334155">' +
        '<p>Preparing PDF…</p></body></html>'
      );
    } catch { /* ignore */ }
  }

  try {
    const httpsUrl = await getHttpsUrl?.().catch(() => null);
    const blob = await getBlob();
    const url = httpsUrl || URL.createObjectURL(blob);
    onFallback?.({ url, blob, filename, title });

    if (win && !win.closed) {
      win.location.href = url;
      if (!httpsUrl) {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      return;
    }

    // Popup was blocked: trigger share/download and leave visible fallback links active
    await shareFile(blob, filename, title);
  } catch (e: any) {
    if (win && !win.closed) {
      try { win.close(); } catch { /* ignore */ }
    }
    onError?.(e?.message || 'Could not open PDF. Tap Download instead.');
  } finally {
    onStatus?.(null);
  }
}
