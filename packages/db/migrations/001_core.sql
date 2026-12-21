-- Core schema: tenants, outlets, bill series, append-only invoices, credit notes, audit log.
-- Backlog: F8 (tenant_id + RLS), C6 (gap-free series), C7 (append-only), C8 (void reason), C9 (audit).
-- Run as the owner role. The app connects as `app_user`, which gets only the grants below.

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_user_dev';
  END IF;
END $$;

CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  pan text,
  vat_registered boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outlets (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  code text NOT NULL,                       -- used in bill numbers, e.g. KTM1
  cafe_enabled boolean NOT NULL DEFAULT false,
  hotel_enabled boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, code)
);

-- One row per outlet and fiscal year. Locked by UPDATE inside the billing transaction.
CREATE TABLE bill_series (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  fiscal_year text NOT NULL,                -- '2083/84'
  last_no integer NOT NULL DEFAULT 0 CHECK (last_no >= 0),
  PRIMARY KEY (outlet_id, fiscal_year)
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY,                      -- generated on the device (UUID v7)
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  fiscal_year text NOT NULL,
  bill_no integer NOT NULL,
  bill_number text NOT NULL,                -- 'KTM1/2083-84/000123'
  bs_date text NOT NULL,                    -- '2083-09-06'
  ad_date date NOT NULL,
  buyer_name text,
  buyer_pan text,
  gross_total bigint NOT NULL,
  discount_total bigint NOT NULL,
  net_total bigint NOT NULL,
  service_charge bigint NOT NULL,
  vat bigint NOT NULL,
  rounding_adjustment bigint NOT NULL DEFAULT 0,
  grand_total bigint NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (grand_total = net_total + service_charge + vat + rounding_adjustment),
  UNIQUE (outlet_id, fiscal_year, bill_no)
);

CREATE TABLE invoice_lines (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  description text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  unit_price bigint NOT NULL,
  discount bigint NOT NULL DEFAULT 0,
  net bigint NOT NULL,
  service_charge bigint NOT NULL,
  vat bigint NOT NULL,
  total bigint NOT NULL
);

-- "Each bill printed once; reprints marked Copy of Original": print count = rows here.
CREATE TABLE invoice_prints (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  printed_by uuid NOT NULL,
  printed_at timestamptz NOT NULL DEFAULT now()
);

-- A void is a new row, never an edit. Reason is mandatory.
CREATE TABLE credit_notes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  amount bigint NOT NULL CHECK (amount > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid,
  device_id text,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now()
);

-- Row-level security: every table is scoped by app.tenant_id, even for the table owner.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenants','outlets','bill_series','invoices','invoice_lines','invoice_prints','credit_notes','audit_log']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (%s = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (%s = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t, CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END, CASE WHEN t = 'tenants' THEN 'id' ELSE 'tenant_id' END);
  END LOOP;
END $$;

-- Grants. Append-only tables get INSERT and SELECT only: no UPDATE, no DELETE.
GRANT SELECT, INSERT, UPDATE ON tenants, outlets TO app_user;
GRANT SELECT, INSERT, UPDATE ON bill_series TO app_user;
GRANT SELECT, INSERT ON invoices, invoice_lines, invoice_prints, credit_notes, audit_log TO app_user;

-- Next bill number. Call inside the same transaction that inserts the invoice:
-- the UPDATE holds a row lock until commit, so concurrent cashiers queue up, and a
-- rollback also rolls back the increment, so numbers never skip or repeat.
CREATE FUNCTION next_bill_number(p_tenant uuid, p_outlet uuid, p_fy text) RETURNS integer
LANGUAGE sql AS $$
  INSERT INTO bill_series (tenant_id, outlet_id, fiscal_year, last_no)
  VALUES (p_tenant, p_outlet, p_fy, 1)
  ON CONFLICT (outlet_id, fiscal_year) DO UPDATE SET last_no = bill_series.last_no + 1
  RETURNING last_no;
$$;
