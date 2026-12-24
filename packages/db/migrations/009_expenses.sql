-- Daily expenses. Cash ones come out of the drawer at day close. Rows are never deleted, only voided.
CREATE TABLE expenses (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  business_date date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  category text NOT NULL CHECK (length(category) BETWEEN 1 AND 40),
  note text CHECK (length(note) <= 200),
  paid_from text NOT NULL DEFAULT 'cash' CHECK (paid_from IN ('cash','other')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid REFERENCES users(id)
);
CREATE INDEX expenses_day ON expenses(outlet_id, business_date);
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON expenses USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON expenses TO app_user;
