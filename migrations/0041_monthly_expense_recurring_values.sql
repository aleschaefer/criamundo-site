-- Mantém o valor padrão no cadastro recorrente e permite uma exceção por competência.
-- NULL preserva o valor padrão de monthly_expenses.value.
ALTER TABLE monthly_expense_entries
ADD COLUMN value DECIMAL(10,2)
CHECK (value IS NULL OR (value >= 0 AND value <= 99999999.99 AND value = round(value,2)));
