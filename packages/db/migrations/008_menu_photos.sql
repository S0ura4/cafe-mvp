-- One photo per dish, kept apart from menu_items so the menu itself stays small to load.
-- The id is random and new on every upload: it is the public address of the picture and can be cached for ever.
CREATE TABLE menu_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid NOT NULL UNIQUE REFERENCES menu_items(id) ON DELETE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data bytea NOT NULL CHECK (octet_length(data) <= 200000),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE menu_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON menu_photos USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON menu_photos TO app_user;

CREATE FUNCTION resolve_photo(p_id uuid) RETURNS TABLE (mime text, data bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT p.mime, p.data FROM menu_photos p WHERE p.id = p_id $$;
GRANT EXECUTE ON FUNCTION resolve_photo(uuid) TO app_user;
