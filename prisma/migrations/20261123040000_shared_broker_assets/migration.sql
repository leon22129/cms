BEGIN;
-- Preserve legacy attribution without requiring an owning admin for shared assets.
ALTER TABLE asset_brokers ALTER COLUMN admin_id DROP NOT NULL;
ALTER TABLE asset_brokers DROP CONSTRAINT asset_brokers_admin_id_fkey;
ALTER TABLE asset_brokers ADD CONSTRAINT asset_brokers_admin_id_fkey
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE SET NULL;
COMMIT;
