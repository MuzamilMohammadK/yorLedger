import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pickTopBackLayer, resolveBackAction } from '../src/lib/backNavigationCore.ts';

describe('resolveBackAction', () => {
  it('closes exit confirmation modal first when open', () => {
    assert.equal(
      resolveBackAction({
        exitConfirmOpen: true,
        hasLayers: true,
        pathname: '/dashboard',
        historyIdx: 0,
      }),
      'close_exit_confirm'
    );
  });

  it('closes open modal/overlay layer before navigating back', () => {
    assert.equal(
      resolveBackAction({
        exitConfirmOpen: false,
        hasLayers: true,
        pathname: '/settings',
        historyIdx: 3,
      }),
      'close_layer'
    );
    assert.equal(
      resolveBackAction({
        exitConfirmOpen: false,
        hasLayers: true,
        pathname: '/dashboard',
        historyIdx: 0,
      }),
      'close_layer'
    );
  });

  it('shows exit confirmation on root Dashboard even if historyIdx > 0', () => {
    assert.equal(
      resolveBackAction({
        exitConfirmOpen: false,
        hasLayers: false,
        pathname: '/dashboard',
        historyIdx: 2,
      }),
      'show_exit_confirm'
    );
  });

  it('navigates back on internal routes when historyIdx > 0', () => {
    for (const pathname of ['/settings', '/dues', '/ledger', '/parties', '/history', '/stock', '/reports']) {
      assert.equal(
        resolveBackAction({
          exitConfirmOpen: false,
          hasLayers: false,
          pathname,
          historyIdx: 1,
        }),
        'go_back',
        `Expected go_back for ${pathname}`
      );
    }
  });

  it('falls back to root when deep-linked directly to an internal route (historyIdx === 0)', () => {
    assert.equal(
      resolveBackAction({
        exitConfirmOpen: false,
        hasLayers: false,
        pathname: '/settings',
        historyIdx: 0,
      }),
      'go_root'
    );
  });
});

describe('pickTopBackLayer', () => {
  it('prioritizes modals over overlays regardless of open order', () => {
    const overlay = { id: Symbol('overlay'), priority: 'overlay' as const, seq: 5, onClose: () => {} };
    const modal = { id: Symbol('modal'), priority: 'modal' as const, seq: 2, onClose: () => {} };
    assert.equal(pickTopBackLayer([overlay, modal]), modal);
    assert.equal(pickTopBackLayer([modal, overlay]), modal);
  });

  it('uses LIFO order within the same priority', () => {
    const firstModal = { id: Symbol('m1'), priority: 'modal' as const, seq: 1, onClose: () => {} };
    const nestedModal = { id: Symbol('m2'), priority: 'modal' as const, seq: 2, onClose: () => {} };
    assert.equal(pickTopBackLayer([firstModal, nestedModal]), nestedModal);
  });

  it('returns undefined when no layers are open', () => {
    assert.equal(pickTopBackLayer([]), undefined);
  });
});
