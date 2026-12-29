-- Uma leitura por sigla, compartilhada entre as carteiras.
CREATE TABLE IF NOT EXISTS finance_radar (
  symbol TEXT PRIMARY KEY,
  snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS finance_radar_alerts (
  symbol TEXT NOT NULL,
  trading_day TEXT NOT NULL,
  message TEXT NOT NULL,
  sent_at TEXT,
  PRIMARY KEY (symbol, trading_day)
);
CREATE TABLE IF NOT EXISTS finance_radar_status (
  id INTEGER PRIMARY KEY CHECK(id=1),
  attempted_at INTEGER NOT NULL,
  report TEXT
);
