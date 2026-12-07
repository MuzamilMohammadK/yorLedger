#!/usr/bin/env node
/**
 * Optional cleanup script for unused Firestore data left behind after removing Bills received:
 *   - gstinRegistry/{gstin}
 *   - gstinInbox/{gstin}/bills/{id}
 *   - shops/{shopId}/receivedBills/{id}
 *   - shops/{shopId}/settings/network
 *   - users/{uid}/notifications/recv_*
 *
 * Usage:
 *   node scripts/cleanup-bills-received.mjs          # Dry-run (default; writes nothing)
 *   node scripts/cleanup-bills-received.mjs --apply  # Exports JSON backup first, then deletes
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const APPLY = process.argv.includes('--apply');

initializeApp({ credential: applicationDefault() });
const db = getFirestore();

async function collectDocs() {
  const targets = [];

  const regSnap = await db.collection('gstinRegistry').get();
  for (const d of regSnap.docs) targets.push({ path: d.ref.path, data: d.data(), ref: d.ref });

  const inboxParents = await db.collection('gstinInbox').listDocuments();
  for (const p of inboxParents) {
    const billsSnap = await p.collection('bills').get();
    for (const d of billsSnap.docs) targets.push({ path: d.ref.path, data: d.data(), ref: d.ref });
  }

  const shopsSnap = await db.collection('shops').get();
  for (const s of shopsSnap.docs) {
    const recvSnap = await s.ref.collection('receivedBills').get();
    for (const d of recvSnap.docs) targets.push({ path: d.ref.path, data: d.data(), ref: d.ref });

    const netRef = s.ref.collection('settings').doc('network');
    const netSnap = await netRef.get();
    if (netSnap.exists) targets.push({ path: netRef.path, data: netSnap.data(), ref: netRef });
  }

  const usersSnap = await db.collection('users').get();
  for (const u of usersSnap.docs) {
    const notifSnap = await u.ref.collection('notifications').get();
    for (const d of notifSnap.docs) {
      if (d.id.startsWith('recv_')) {
        targets.push({ path: d.ref.path, data: d.data(), ref: d.ref });
      }
    }
  }

  return targets;
}

async function run() {
  const targets = await collectDocs();
  console.log(`Found ${targets.length} unused Bills-received document(s). Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`);
  if (!APPLY || targets.length === 0) {
    for (const t of targets.slice(0, 20)) console.log(`  [dry-run] would delete ${t.path}`);
    if (targets.length > 20) console.log(`  ... and ${targets.length - 20} more`);
    if (!APPLY) console.log('Re-run with --apply to export a backup and delete these documents.');
    return;
  }

  const backupDir = resolve('backups');
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = resolve(backupDir, `bills-received-cleanup-${stamp}.json`);
  writeFileSync(
    backupFile,
    JSON.stringify(targets.map(t => ({ path: t.path, data: t.data })), null, 2),
    'utf8'
  );
  console.log(`Backup written to ${backupFile}`);

  for (let i = 0; i < targets.length; i += 400) {
    const batch = db.batch();
    for (const t of targets.slice(i, i + 400)) batch.delete(t.ref);
    await batch.commit();
  }
  console.log(`Deleted ${targets.length} document(s).`);
}

run().catch(err => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
