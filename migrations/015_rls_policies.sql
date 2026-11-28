-- Migration 015: Row-Level Security (RLS) baseline for legacy PostgreSQL schema
-- Note: Production YorLedger runs on Firebase Firestore (enforced via firestore.rules).
-- This migration ensures any PostgreSQL instance using migrations 006-014 enforces
-- strict multi-tenant shop_id isolation via current_setting('app.current_shop_id', true).

DO $$
DECLARE
  tbl TEXT;
  shop_tables TEXT[] := ARRAY[
    'shop_settings',
    'parties',
    'transactions',
    'transaction_items',
    'payments',
    'returns',
    'stock_movements',
    'stock_items',
    'raw_materials',
    'weavers'
  ];
BEGIN
  FOREACH tbl IN ARRAY shop_tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = tbl) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (shop_id::text = current_setting(''app.current_shop_id'', true)) WITH CHECK (shop_id::text = current_setting(''app.current_shop_id'', true))',
        tbl
      );
    END IF;
  END LOOP;
END $$;
