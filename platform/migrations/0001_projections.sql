CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  snapshot TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS campaigns_updated ON campaigns(updated_at DESC);
CREATE TABLE IF NOT EXISTS integration_exports (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  receipt TEXT NOT NULL,
  created_at TEXT NOT NULL
);
