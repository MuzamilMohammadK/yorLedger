import { test } from 'node:test';
import assert from 'node:assert';
import {
  ErpNotification,
  dedupeInboxNotifications,
  filterNotifications,
  formatRelativeTime,
  groupNotificationsByDate
} from '../notifications.js';

test('dedupeInboxNotifications removes duplicate SHOP_APPROVED docs while keeping unrelated history', () => {
  const raw = [
    { id: 'n1', kind: 'SHOP_APPROVED', payload: { shop_id: 's1' }, read_at: null, created_at: '2026-12-19T10:00:00Z' },
    { id: 'n2', kind: 'SHOP_APPROVED', payload: { shop_id: 's1' }, read_at: '2026-12-19T09:00:00Z', created_at: '2026-12-18T10:00:00Z' },
    { id: 'n3', kind: 'SHOP_REJECTED', payload: { shop_id: 's1', reason: 'blur' }, read_at: null, created_at: '2026-12-17T10:00:00Z' },
    { id: 'n4', kind: 'SHOP_APPROVED', payload: { shop_id: 's2' }, read_at: null, created_at: '2026-12-16T10:00:00Z' }
  ];
  const deduped = dedupeInboxNotifications(raw);
  assert.strictEqual(deduped.length, 3);
  assert.strictEqual(deduped[0].id, 'n1');
  // Merged read_at from duplicate n2
  assert.strictEqual(deduped[0].read_at, '2026-12-19T09:00:00Z');
  assert.strictEqual(deduped[1].id, 'n3');
  assert.strictEqual(deduped[2].id, 'n4');
});

test('filterNotifications and groupNotificationsByDate categorize and group accurately', () => {
  const items: ErpNotification[] = [
    {
      id: 'due-1',
      source: 'DUE',
      kind: 'PAYMENT_OVERDUE',
      category: 'PAYMENTS',
      priority: 'URGENT',
      title: 'Overdue',
      description: 'Rs 1,000',
      timestamp: '2026-12-19',
      read: false,
      dismissed: false
    },
    {
      id: 'stock-1',
      source: 'STOCK',
      kind: 'LOW_STOCK',
      category: 'STOCK',
      priority: 'WARNING',
      title: 'Low stock',
      description: '2 left',
      timestamp: '2026-12-18',
      read: true,
      dismissed: false
    },
    {
      id: 'sys-1',
      source: 'INBOX',
      kind: 'SHOP_APPROVED',
      category: 'SYSTEM',
      priority: 'SUCCESS',
      title: 'Approved',
      description: 'Ready',
      timestamp: '2026-12-10T08:00:00Z',
      read: false,
      dismissed: true
    }
  ];

  // Dismissed excluded
  assert.strictEqual(filterNotifications(items, 'ALL').length, 2);
  assert.strictEqual(filterNotifications(items, 'UNREAD').length, 1);
  assert.strictEqual(filterNotifications(items, 'PAYMENTS').length, 1);
  assert.strictEqual(filterNotifications(items, 'STOCK').length, 1);

  const grouped = groupNotificationsByDate(filterNotifications(items, 'ALL'), '2026-12-19');
  assert.strictEqual(grouped.today.length, 1);
  assert.strictEqual(grouped.yesterday.length, 1);
  assert.strictEqual(grouped.earlier.length, 0);

  assert.strictEqual(formatRelativeTime('2026-12-19', new Date('2026-12-19T12:00:00Z').getTime()), 'Today');
  assert.strictEqual(formatRelativeTime('2026-12-19T11:55:00Z', new Date('2026-12-19T12:00:00Z').getTime()), '5m ago');
});
