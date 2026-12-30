-- A versão anterior só registrava quedas.
CREATE TABLE finance_radar_alerts_new (
  symbol TEXT NOT NULL,
  trading_day TEXT NOT NULL,
  message TEXT NOT NULL,
  sent_at TEXT,
  direction TEXT NOT NULL DEFAULT 'queda' CHECK(direction IN ('alta','queda')),
  PRIMARY KEY (symbol, trading_day, direction)
);
INSERT INTO finance_radar_alerts_new(symbol,trading_day,message,sent_at)
SELECT symbol,trading_day,message,sent_at FROM finance_radar_alerts;
DROP TABLE finance_radar_alerts;
ALTER TABLE finance_radar_alerts_new RENAME TO finance_radar_alerts;
