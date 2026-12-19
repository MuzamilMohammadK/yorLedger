import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFirestoreError, isTransientFirestoreError } from '../src/lib/firestoreDiagnostics.ts';

describe('Firestore error classification', () => {
  it('classifies QUIC reset and unavailable errors as transient', () => {
    assert.equal(classifyFirestoreError({ code: 'unavailable', message: 'Network unavailable' }), 'unavailable');
    assert.equal(
      classifyFirestoreError({ message: 'net::ERR_QUIC_PROTOCOL_ERROR.QUIC_PUBLIC_RESET' }),
      'unavailable'
    );
    assert.equal(classifyFirestoreError({ code: 'deadline-exceeded' }), 'transient');
    assert.equal(classifyFirestoreError({ code: 'aborted' }), 'transient');
    assert.equal(isTransientFirestoreError({ code: 'unavailable' }), true);
    assert.equal(isTransientFirestoreError({ message: 'QUIC_PUBLIC_RESET' }), true);
  });

  it('classifies permission-denied, unauthenticated, and database write failures as non-transient', () => {
    assert.equal(classifyFirestoreError({ code: 'permission-denied' }), 'permission-denied');
    assert.equal(classifyFirestoreError({ code: 'unauthenticated' }), 'unauthenticated');
    assert.equal(classifyFirestoreError({ code: 'invalid-argument' }), 'operation-failed');
    assert.equal(isTransientFirestoreError({ code: 'permission-denied' }), false);
    assert.equal(isTransientFirestoreError({ code: 'unauthenticated' }), false);
    assert.equal(isTransientFirestoreError({ code: 'invalid-argument' }), false);
  });
});
