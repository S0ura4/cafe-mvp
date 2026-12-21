-- Shop payment QR photos (Fonepay, eSewa/Khalti), one per outlet and method. Stored as a small data URL.
CREATE TABLE payment_qrs (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  method text NOT NULL CHECK (method IN ('fonepay','esewa_khalti')),
  image text NOT NULL CHECK (image ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' AND length(image) <= 400000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (outlet_id, method)
);
ALTER TABLE payment_qrs ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_qrs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_qrs USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_qrs TO app_user;
