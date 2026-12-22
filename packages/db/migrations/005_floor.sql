-- No-prep items (cigarettes, bottled water), per-area and per-outlet colours, delay threshold, outlet logo.
ALTER TABLE menu_items DROP CONSTRAINT menu_items_station_check;
ALTER TABLE menu_items ADD CONSTRAINT menu_items_station_check CHECK (station IN ('kitchen','bar','direct'));
ALTER TABLE areas ADD COLUMN color text;
ALTER TABLE outlets ADD COLUMN accent text;
ALTER TABLE outlets ADD COLUMN late_after_min integer NOT NULL DEFAULT 12 CHECK (late_after_min BETWEEN 1 AND 180);
ALTER TABLE outlets ADD COLUMN logo text;
