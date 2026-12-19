export type FirestoreErrorKind =
  | 'transient'
  | 'permission-denied'
  | 'unauthenticated'
  | 'unavailable'
  | 'operation-failed';

export type ConnectionState = 'online' | 'reconnecting' | 'offline';

const TRANSIENT_CODES = new Set([
  'aborted',
  'cancelled',
  'deadline-exceeded',
  'resource-exhausted',
  'unknown',
]);

/**
 * Classifies Firestore errors without exposing sensitive payloads or treating
 * temporary QUIC/network disconnections as database write failures.
 */
export function classifyFirestoreError(err: unknown): FirestoreErrorKind {
  const code = String((err as { code?: unknown } | null)?.code ?? '').toLowerCase();
  const message = String((err as { message?: unknown } | null)?.message ?? '').toLowerCase();

  if (code === 'permission-denied') return 'permission-denied';
  if (code === 'unauthenticated') return 'unauthenticated';
  if (code === 'unavailable' || message.includes('quic') || message.includes('network')) {
    return 'unavailable';
  }
  if (TRANSIENT_CODES.has(code)) return 'transient';
  return 'operation-failed';
}

export function isTransientFirestoreError(err: unknown): boolean {
  const kind = classifyFirestoreError(err);
  return kind === 'transient' || kind === 'unavailable';
}

let currentState: ConnectionState =
  typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online';
const listeners = new Set<(state: ConnectionState) => void>();

function notify(next: ConnectionState) {
  if (currentState === next) return;
  currentState = next;
  listeners.forEach(cb => cb(next));
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => notify('online'));
  window.addEventListener('offline', () => notify('offline'));
}

export function reportListenerConnected() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    notify('offline');
    return;
  }
  notify('online');
}

export function reportListenerError(err: unknown, context: string) {
  const kind = classifyFirestoreError(err);
  if (kind === 'unavailable' || kind === 'transient') {
    notify(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting');
    console.debug(`[Firestore ${context}] Temporary connection reset (${kind}); SDK will reconnect.`);
    return;
  }
  if (kind === 'permission-denied' || kind === 'unauthenticated') {
    console.warn(`[Firestore ${context}] Authorization error (${kind}).`);
    return;
  }
  console.error(`[Firestore ${context}] Operation error (${kind}).`);
}

export function getConnectionState(): ConnectionState {
  return currentState;
}

export function subscribeConnectionState(cb: (state: ConnectionState) => void): () => void {
  listeners.add(cb);
  cb(currentState);
  return () => {
    listeners.delete(cb);
  };
}
