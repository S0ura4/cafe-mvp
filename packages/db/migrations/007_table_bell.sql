-- A QR on each table that opens the menu and can ring the staff, plus web push so a locked phone still rings.
ALTER TABLE cafe_tables ADD COLUMN qr_slug text NOT NULL DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
ALTER TABLE cafe_tables ADD CONSTRAINT cafe_tables_qr_slug_key UNIQUE (qr_slug);
ALTER TABLE outlets ADD COLUMN guest_phone text;

CREATE TABLE table_calls (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  table_id uuid NOT NULL REFERENCES cafe_tables(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('waiter','bill','water','order')),
  items jsonb,               -- a guest's order, waiting for a member of staff to accept it
  note text,
  declined boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  answered_by uuid REFERENCES users(id)
);
-- at most one ringing bell and one waiting order per table, however many times a guest presses
CREATE UNIQUE INDEX table_calls_open ON table_calls(table_id, (kind = 'order')) WHERE answered_at IS NULL;

CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['table_calls','push_subscriptions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON table_calls, push_subscriptions TO app_user;

-- the server's own signing keys, made on first use so there is nothing to put in .env
CREATE TABLE app_keys (name text PRIMARY KEY, value text NOT NULL);
GRANT SELECT, INSERT ON app_keys TO app_user;

CREATE FUNCTION resolve_table(p_slug text) RETURNS TABLE (tenant_id uuid, outlet_id uuid, table_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT t.tenant_id, t.outlet_id, t.id FROM cafe_tables t JOIN outlets o ON o.id=t.outlet_id WHERE t.qr_slug = p_slug AND o.cafe_enabled $$;
-- a phone that changes hands must stop ringing for its previous owner, whichever business they were in
CREATE FUNCTION forget_push(p_endpoint text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ DELETE FROM push_subscriptions WHERE endpoint = p_endpoint $$;
GRANT EXECUTE ON FUNCTION resolve_table(text), forget_push(text) TO app_user;

-- Remarks a guest leaves after asking for the bill, and the outlet's Google review link.
ALTER TABLE outlets ADD COLUMN review_url text;
CREATE TABLE guest_feedback (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  table_name text NOT NULL,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (length(comment) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE guest_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON guest_feedback USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON guest_feedback TO app_user;
