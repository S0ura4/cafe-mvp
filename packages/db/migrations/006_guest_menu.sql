-- Public guest menu: each outlet gets a random link, so the business code (which opens the staff login) is never printed on a table.
ALTER TABLE outlets ADD COLUMN menu_slug text NOT NULL DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
ALTER TABLE outlets ADD CONSTRAINT outlets_menu_slug_key UNIQUE (menu_slug);
-- Whole categories can be kept off the guest menu (tobacco, staff meals).
ALTER TABLE menu_categories ADD COLUMN guest_visible boolean NOT NULL DEFAULT true;

CREATE FUNCTION resolve_menu(p_slug text) RETURNS TABLE (tenant_id uuid, outlet_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT o.tenant_id, o.id FROM outlets o WHERE o.menu_slug = p_slug AND o.cafe_enabled $$;
GRANT EXECUTE ON FUNCTION resolve_menu(text) TO app_user;
