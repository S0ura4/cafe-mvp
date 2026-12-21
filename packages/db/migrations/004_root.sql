-- Platform "root" account: one login that can enter every business. Not tied to any tenant, so no RLS.
-- Inside a business root appears as a hidden user with role 'root' (created on first entry).
CREATE TABLE platform_root (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  username text NOT NULL DEFAULT 'root',
  pin_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON platform_root TO app_user;
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner','manager','cashier','waiter','kitchen','receptionist','housekeeping','root'));
-- All businesses, for root's picker (tenants itself is under RLS).
CREATE FUNCTION list_businesses() RETURNS TABLE (code text, name text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT code, name FROM tenants WHERE code IS NOT NULL ORDER BY name $$;
GRANT EXECUTE ON FUNCTION list_businesses() TO app_user;
