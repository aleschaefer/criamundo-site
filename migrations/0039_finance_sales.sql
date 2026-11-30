ALTER TABLE finance_transactions ADD COLUMN operation TEXT NOT NULL DEFAULT 'COMPRA' CHECK(operation IN ('COMPRA','VENDA'));
ALTER TABLE finance_transactions ADD COLUMN sale_symbol TEXT;
ALTER TABLE finance_transactions ADD COLUMN sale_average_price REAL;
ALTER TABLE finance_transactions ADD COLUMN sale_current_price REAL;
ALTER TABLE finance_transactions ADD COLUMN sale_cost REAL;
ALTER TABLE finance_transactions ADD COLUMN sale_batch TEXT;
ALTER TABLE finance_transactions ADD COLUMN sale_snapshot TEXT;
ALTER TABLE finance_transactions ADD COLUMN sale_revision INTEGER;
CREATE INDEX finance_sale_batch ON finance_transactions(sale_batch);
DROP TRIGGER finance_transaction_apply;
CREATE TRIGGER IF NOT EXISTS finance_transaction_apply AFTER INSERT ON finance_transactions
WHEN NEW.operation = 'COMPRA'
BEGIN
  UPDATE finance_assets SET
    quantity = quantity + NEW.quantity,
    value = round(value + NEW.value, 2),
    average_price = round(round(value + NEW.value, 2) * 1.0 / (quantity + NEW.quantity), 2),
    revision = revision + 1
  WHERE id = NEW.asset_id;
END;
DROP TRIGGER finance_transaction_edit;
CREATE TRIGGER IF NOT EXISTS finance_transaction_edit AFTER UPDATE OF asset_id, quantity, value ON finance_transactions
WHEN NEW.operation = 'COMPRA'
BEGIN
  UPDATE finance_assets SET
    quantity = quantity - CASE WHEN id = OLD.asset_id THEN OLD.quantity ELSE 0 END + CASE WHEN id = NEW.asset_id THEN NEW.quantity ELSE 0 END,
    value = round(value - CASE WHEN id = OLD.asset_id THEN OLD.value ELSE 0 END + CASE WHEN id = NEW.asset_id THEN NEW.value ELSE 0 END, 2),
    average_price = CASE WHEN quantity - CASE WHEN id = OLD.asset_id THEN OLD.quantity ELSE 0 END + CASE WHEN id = NEW.asset_id THEN NEW.quantity ELSE 0 END = 0 THEN 0 ELSE
      round(round(value - CASE WHEN id = OLD.asset_id THEN OLD.value ELSE 0 END + CASE WHEN id = NEW.asset_id THEN NEW.value ELSE 0 END, 2) * 1.0 /
      (quantity - CASE WHEN id = OLD.asset_id THEN OLD.quantity ELSE 0 END + CASE WHEN id = NEW.asset_id THEN NEW.quantity ELSE 0 END), 2) END,
    revision = revision + 1
  WHERE id IN (OLD.asset_id, NEW.asset_id);
END;
DROP TRIGGER finance_transaction_delete;
CREATE TRIGGER IF NOT EXISTS finance_transaction_delete AFTER DELETE ON finance_transactions
WHEN OLD.operation = 'COMPRA'
BEGIN
  UPDATE finance_assets SET
    quantity = quantity - OLD.quantity,
    value = round(value - OLD.value, 2),
    average_price = CASE WHEN quantity = OLD.quantity THEN 0 ELSE round(round(value - OLD.value, 2) * 1.0 / (quantity - OLD.quantity), 2) END,
    revision = revision + 1
  WHERE id = OLD.asset_id;
END;

CREATE TRIGGER finance_sale_validate BEFORE INSERT ON finance_transactions WHEN NEW.operation='VENDA'
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM finance_assets WHERE id=NEW.asset_id AND revision=NEW.sale_revision AND quantity=NEW.quantity AND average_price=NEW.sale_average_price AND COALESCE(current_price,average_price)=NEW.sale_current_price) THEN RAISE(ABORT,'Ativo alterado. Atualize a simulação.') END;
END;
CREATE TRIGGER finance_sale_apply AFTER INSERT ON finance_transactions WHEN NEW.operation='VENDA'
BEGIN
 UPDATE finance_assets SET quantity=quantity-NEW.quantity,value=0,revision=revision+1 WHERE id=NEW.asset_id;
END;
CREATE TRIGGER finance_sale_immutable BEFORE UPDATE OF asset_id,quantity,value,operation,transaction_date,owner,sale_cost,sale_average_price,sale_current_price,sale_snapshot ON finance_transactions WHEN OLD.operation='VENDA'
BEGIN SELECT RAISE(ABORT,'Venda registrada não pode ser editada.'); END;
CREATE TRIGGER finance_sale_no_delete BEFORE DELETE ON finance_transactions WHEN OLD.operation='VENDA'
BEGIN SELECT RAISE(ABORT,'Venda registrada não pode ser excluída.'); END;
