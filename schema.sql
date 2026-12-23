CREATE TABLE IF NOT EXISTS wallets (
  id text PRIMARY KEY,
  balance integer NOT NULL CHECK (balance >= 0)
);

CREATE TABLE IF NOT EXISTS purchases (
  id uuid PRIMARY KEY,
  wallet text NOT NULL REFERENCES wallets(id),
  request_key text NOT NULL,
  plan text NOT NULL,
  phone text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE(wallet, request_key)
);

CREATE TABLE IF NOT EXISTS entries (
  purchase uuid NOT NULL REFERENCES purchases(id),
  kind text NOT NULL CHECK (kind IN ('debit','refund')),
  delta integer NOT NULL,
  CHECK ((kind='debit' AND delta<0) OR (kind='refund' AND delta>0)),
  PRIMARY KEY(purchase,kind)
);

-- Stand-in for a provider's independent status endpoint.
CREATE TABLE IF NOT EXISTS provider_results (
  reference uuid PRIMARY KEY REFERENCES purchases(id),
  outcome text NOT NULL CHECK (outcome IN ('success','failure'))
);
INSERT INTO wallets VALUES ('demo',500000) ON CONFLICT DO NOTHING;
