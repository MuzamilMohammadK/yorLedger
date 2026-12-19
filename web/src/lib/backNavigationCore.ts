export type BackLayerPriority = 'overlay' | 'modal';

export const PRIORITY_WEIGHT: Record<BackLayerPriority, number> = {
  overlay: 10,
  modal: 20,
};

export interface BackLayerEntry {
  id: symbol;
  priority: BackLayerPriority;
  seq: number;
  onClose: () => void;
}

export const ROOT_EXIT_ROUTES = new Set(['/dashboard', '/admin', '/login', '/pending-approval']);
export const AUTH_FALLBACK_ROUTES = new Set(['/register-shop', '/forgot-password', '/admin-login']);

export type BackAction =
  | 'close_exit_confirm'
  | 'close_layer'
  | 'show_exit_confirm'
  | 'go_back'
  | 'go_root';

/**
 * Pure decision helper for Android/system back-button handling.
 */
export function resolveBackAction(params: {
  exitConfirmOpen: boolean;
  hasLayers: boolean;
  pathname: string;
  historyIdx: number;
}): BackAction {
  if (params.exitConfirmOpen) return 'close_exit_confirm';
  if (params.hasLayers) return 'close_layer';
  if (ROOT_EXIT_ROUTES.has(params.pathname)) return 'show_exit_confirm';
  if (params.historyIdx > 0) return 'go_back';
  return 'go_root';
}

/**
 * Selects the highest-priority (and most recently opened within the same priority) layer.
 */
export function pickTopBackLayer<T extends Pick<BackLayerEntry, 'priority' | 'seq'>>(layers: readonly T[]): T | undefined {
  if (layers.length === 0) return undefined;
  return [...layers].sort((a, b) => {
    const diff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
    return diff !== 0 ? diff : b.seq - a.seq;
  })[0];
}
