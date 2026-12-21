-- App schema: users, settings, cafe, stock, payments, day close, hotel, folios, housekeeping, night audit.

-- ---------- tenants / outlets: settings ----------
ALTER TABLE tenants
  ADD COLUMN code text UNIQUE,
  ADD COLUMN address text,
  ADD COLUMN plan text NOT NULL DEFAULT 'cafe_starter',
  ADD COLUMN trial_ends_at date,
  ADD COLUMN paid_until date;
ALTER TABLE outlets
  ADD COLUMN address text,
  ADD COLUMN service_charge_bp integer NOT NULL DEFAULT 1000,
  ADD COLUMN vat_bp integer NOT NULL DEFAULT 1300,
  ADD COLUMN business_date date NOT NULL DEFAULT current_date,
  ADD COLUMN void_limit bigint NOT NULL DEFAULT 50000,
  ADD COLUMN exchange_rate numeric(10,4) NOT NULL DEFAULT 133.5;  -- NPR per USD

-- Login needs to find a tenant before any tenant is set, so a narrow definer function does it.
CREATE FUNCTION resolve_tenant(p_code text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT id FROM tenants WHERE code = lower(p_code) $$;
GRANT EXECUTE ON FUNCTION resolve_tenant(text) TO app_user;

CREATE TABLE users (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid REFERENCES outlets(id),          -- null = all outlets
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','manager','cashier','waiter','kitchen','receptionist','housekeeping')),
  pin_hash text NOT NULL,
  phone text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- bill series: add a kind so credit notes have their own gap-free series ----------
ALTER TABLE bill_series ADD COLUMN kind text NOT NULL DEFAULT 'invoice';
ALTER TABLE bill_series DROP CONSTRAINT bill_series_pkey;
ALTER TABLE bill_series ADD PRIMARY KEY (outlet_id, fiscal_year, kind);
CREATE OR REPLACE FUNCTION next_series_number(p_tenant uuid, p_outlet uuid, p_fy text, p_kind text) RETURNS integer
LANGUAGE sql AS $$
  INSERT INTO bill_series (tenant_id, outlet_id, fiscal_year, kind, last_no)
  VALUES (p_tenant, p_outlet, p_fy, p_kind, 1)
  ON CONFLICT (outlet_id, fiscal_year, kind) DO UPDATE SET last_no = bill_series.last_no + 1
  RETURNING last_no;
$$;
CREATE OR REPLACE FUNCTION next_bill_number(p_tenant uuid, p_outlet uuid, p_fy text) RETURNS integer
LANGUAGE sql AS $$ SELECT next_series_number(p_tenant, p_outlet, p_fy, 'invoice') $$;

-- ---------- invoices: link to source, rates ----------
ALTER TABLE invoices
  ADD COLUMN customer_id uuid,
  ADD COLUMN source text NOT NULL DEFAULT 'order',       -- 'order' | 'folio'
  ADD COLUMN source_id uuid,
  ADD COLUMN service_charge_bp integer NOT NULL DEFAULT 0,
  ADD COLUMN vat_bp integer NOT NULL DEFAULT 0,
  ADD COLUMN vat_registered boolean NOT NULL DEFAULT true,
  ADD COLUMN exchange_rate numeric(10,4),
  ADD COLUMN usd_total numeric(12,2),
  ADD COLUMN table_label text;
ALTER TABLE invoice_lines ADD COLUMN menu_item_id uuid, ADD COLUMN kind text NOT NULL DEFAULT 'item', ADD COLUMN sort integer NOT NULL DEFAULT 0;
ALTER TABLE credit_notes
  ADD COLUMN outlet_id uuid REFERENCES outlets(id),
  ADD COLUMN fiscal_year text,
  ADD COLUMN credit_note_no integer,
  ADD COLUMN credit_note_number text,
  ADD COLUMN bs_date text,
  ADD COLUMN ad_date date;
CREATE UNIQUE INDEX credit_note_number_uq ON credit_notes (outlet_id, fiscal_year, credit_note_no) WHERE credit_note_no IS NOT NULL;

CREATE TABLE payments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  method text NOT NULL CHECK (method IN ('cash','card','fonepay','esewa_khalti','credit','room','deposit')),
  amount bigint NOT NULL CHECK (amount > 0),
  reference text,
  business_date date NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- customers ----------
CREATE TABLE customers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  phone text,
  pan text,
  credit_balance bigint NOT NULL DEFAULT 0,         -- what they owe us (paisa)
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE credit_ledger (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  delta bigint NOT NULL,                             -- + sold on credit, - paid back
  reason text NOT NULL,
  invoice_id uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- cafe: menu ----------
CREATE TABLE menu_categories (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  name text NOT NULL,
  sort integer NOT NULL DEFAULT 0
);
CREATE TABLE stock_items (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  name text NOT NULL,
  unit text NOT NULL DEFAULT 'pcs',
  qty integer NOT NULL DEFAULT 0,
  low_threshold integer NOT NULL DEFAULT 10,
  cost bigint NOT NULL DEFAULT 0
);
CREATE TABLE menu_items (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  category_id uuid NOT NULL REFERENCES menu_categories(id),
  name text NOT NULL,
  note text,
  price bigint NOT NULL CHECK (price >= 0),
  price_includes_tax boolean NOT NULL DEFAULT false,
  station text NOT NULL DEFAULT 'kitchen' CHECK (station IN ('kitchen','bar')),
  available boolean NOT NULL DEFAULT true,
  vatable boolean NOT NULL DEFAULT true,
  service_chargeable boolean NOT NULL DEFAULT true,
  stock_item_id uuid REFERENCES stock_items(id),
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);
CREATE TABLE menu_options (                          -- size variants and add-ons
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid NOT NULL REFERENCES menu_items(id),
  kind text NOT NULL CHECK (kind IN ('variant','addon')),
  name text NOT NULL,
  price_delta bigint NOT NULL DEFAULT 0
);
CREATE TABLE stock_moves (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  stock_item_id uuid NOT NULL REFERENCES stock_items(id),
  delta integer NOT NULL,
  reason text NOT NULL,
  ref text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- cafe: floor, orders, kitchen ----------
CREATE TABLE areas (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  name text NOT NULL, sort integer NOT NULL DEFAULT 0
);
CREATE TABLE cafe_tables (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  area_id uuid NOT NULL REFERENCES areas(id), name text NOT NULL, seats integer NOT NULL DEFAULT 4,
  UNIQUE (outlet_id, name)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  order_no text NOT NULL,                            -- display number 'A-0142', per outlet and day
  kind text NOT NULL CHECK (kind IN ('dine_in','takeaway','phone','room_service')),
  table_id uuid REFERENCES cafe_tables(id),
  reservation_id uuid,                               -- room service
  guests integer NOT NULL DEFAULT 1,
  waiter_id uuid REFERENCES users(id),
  customer_id uuid REFERENCES customers(id),
  contact text,
  note text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','billed','to_room','cancelled')),
  discount_kind text CHECK (discount_kind IN ('amount','percent')),
  discount_value bigint NOT NULL DEFAULT 0,
  bill_requested boolean NOT NULL DEFAULT false,
  business_date date NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE (outlet_id, business_date, order_no)
);
CREATE TABLE kitchen_tickets (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  station text NOT NULL,
  kot_no integer NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','cooking','ready','served')),
  note text,
  business_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz, ready_at timestamptz, served_at timestamptz
);
CREATE TABLE order_lines (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  menu_item_id uuid REFERENCES menu_items(id),
  name text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  unit_price bigint NOT NULL,
  price_includes_tax boolean NOT NULL DEFAULT false,
  vatable boolean NOT NULL DEFAULT true,
  service_chargeable boolean NOT NULL DEFAULT true,
  station text NOT NULL DEFAULT 'kitchen',
  options jsonb NOT NULL DEFAULT '[]',
  note text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','cancelled')),
  ticket_id uuid REFERENCES kitchen_tickets(id),
  cancel_reason text,
  cancelled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_lines_order_idx ON order_lines(order_id);

-- ---------- day close ----------
CREATE TABLE day_closes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  business_date date NOT NULL,
  opening_cash bigint NOT NULL DEFAULT 0,
  expected_cash bigint NOT NULL,
  counted_cash bigint NOT NULL,
  difference bigint NOT NULL,
  sales_total bigint NOT NULL,
  notes text,
  closed_by uuid NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, business_date)
);

-- ---------- hotel ----------
CREATE TABLE room_types (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  name text NOT NULL, code text NOT NULL, capacity integer NOT NULL DEFAULT 2, amenities text[] NOT NULL DEFAULT '{}',
  base_rate bigint NOT NULL                          -- NPR paisa, room only, Nepali guest
);
CREATE TABLE rooms (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  type_id uuid NOT NULL REFERENCES room_types(id), number text NOT NULL, floor integer NOT NULL DEFAULT 1,
  hk_status text NOT NULL DEFAULT 'clean' CHECK (hk_status IN ('clean','dirty','inspected','out_of_order')),
  UNIQUE (outlet_id, number)
);
CREATE TABLE rate_plans (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  name text NOT NULL, meal text NOT NULL CHECK (meal IN ('room_only','bed_breakfast','half_board')), active boolean NOT NULL DEFAULT true
);
CREATE TABLE rate_plan_rates (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id),
  rate_plan_id uuid NOT NULL REFERENCES rate_plans(id), room_type_id uuid NOT NULL REFERENCES room_types(id),
  guest_category text NOT NULL CHECK (guest_category IN ('nepali','saarc','foreign')),
  currency text NOT NULL CHECK (currency IN ('NPR','USD')),
  amount bigint NOT NULL,                            -- minor units (paisa or cents)
  weekend_amount bigint,                             -- Fri/Sat nights; null = same as weekday
  season_start date, season_end date                 -- null = all year; a seasonal row wins over all-year
);
CREATE TABLE guests (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL, phone text, email text, nationality text NOT NULL DEFAULT 'Nepal',
  id_type text, id_number text, visa_no text, visa_expiry date, address text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE reservations (                          -- a stay is a reservation that has been checked in
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  code text NOT NULL,
  guest_id uuid NOT NULL REFERENCES guests(id),
  room_id uuid NOT NULL REFERENCES rooms(id),
  rate_plan_id uuid NOT NULL REFERENCES rate_plans(id),
  check_in date NOT NULL, check_out date NOT NULL CHECK (check_out > check_in),
  adults integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','in_house','checked_out','cancelled','no_show')),
  source text NOT NULL DEFAULT 'walk_in' CHECK (source IN ('walk_in','phone','agent','online')),
  agent_name text, company_name text, company_pan text,
  guest_category text NOT NULL DEFAULT 'nepali',
  currency text NOT NULL DEFAULT 'NPR',
  exchange_rate numeric(10,4),
  deposit_required bigint NOT NULL DEFAULT 0,
  deposit_paid bigint NOT NULL DEFAULT 0,
  notes text,
  checked_in_at timestamptz, checked_out_at timestamptz,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, code)
);
CREATE INDEX reservations_room_dates ON reservations(room_id, check_in, check_out);
CREATE TABLE folios (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id),
  reservation_id uuid NOT NULL REFERENCES reservations(id),
  label text NOT NULL CHECK (label IN ('guest','company')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled')),
  invoice_id uuid,
  UNIQUE (reservation_id, label)
);
CREATE TABLE folio_lines (                           -- append-only: corrections are reversing lines
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id),
  folio_id uuid NOT NULL REFERENCES folios(id),
  kind text NOT NULL CHECK (kind IN ('room','restaurant','laundry','extra','deposit')),
  description text NOT NULL,
  qty integer NOT NULL DEFAULT 1,
  unit_price bigint NOT NULL,                        -- NPR paisa; negative for reversals/deposits
  price_includes_tax boolean NOT NULL DEFAULT false,
  vatable boolean NOT NULL DEFAULT true,
  service_chargeable boolean NOT NULL DEFAULT true,
  discount bigint NOT NULL DEFAULT 0,
  reverses_id uuid,                                  -- set on a reversing line; both are then left off the invoice
  source_order_id uuid,
  business_date date NOT NULL,
  note text,
  posted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE housekeeping_tasks (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  room_id uuid NOT NULL REFERENCES rooms(id),
  task text NOT NULL CHECK (task IN ('clean','inspect')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  assigned_to uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), done_at timestamptz
);
CREATE TABLE night_audits (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  business_date date NOT NULL, rooms_posted integer NOT NULL, amount_posted bigint NOT NULL, no_shows integer NOT NULL DEFAULT 0,
  closed_by uuid NOT NULL, closed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, business_date)
);

-- ---------- print queue (print bridge pulls these) ----------
CREATE TABLE print_jobs (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), outlet_id uuid NOT NULL REFERENCES outlets(id),
  kind text NOT NULL CHECK (kind IN ('kot','receipt')),
  title text NOT NULL, body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','printed','failed')),
  created_at timestamptz NOT NULL DEFAULT now(), printed_at timestamptz
);

-- ---------- RLS on every new table ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','payments','customers','credit_ledger','menu_categories','stock_items','menu_items','menu_options','stock_moves',
    'areas','cafe_tables','orders','kitchen_tickets','order_lines','day_closes','room_types','rooms','rate_plans','rate_plan_rates','guests',
    'reservations','folios','folio_lines','housekeeping_tasks','night_audits','print_jobs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- ---------- grants ----------
-- Append-only: money and history. No UPDATE/DELETE.
GRANT SELECT, INSERT ON payments, credit_ledger, stock_moves, day_closes, night_audits, folio_lines TO app_user;
-- Mutable working data.
GRANT SELECT, INSERT, UPDATE, DELETE ON users, customers, menu_categories, stock_items, menu_items, menu_options, areas, cafe_tables,
  orders, kitchen_tickets, order_lines, room_types, rooms, rate_plans, rate_plan_rates, guests, reservations, folios,
  housekeeping_tasks, print_jobs TO app_user;
-- Credit notes get their number after insert-free flow; still insert-only (granted in 001).
