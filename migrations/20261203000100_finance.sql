-- Fase 3: Finance. Ledger de doble entrada multi-divisa (ADR 0002 y 0003).
--
-- Modelo:
--   currencies         catálogo global (workspace_id NULL) + divisas propias del workspace
--   exchange_rates     tipos de cambio explícitos con vigencia (1 base = rate quote)
--   ledger_accounts    cuentas contables, una divisa cada una
--   financial_accounts cuentas visibles para el usuario (banco, efectivo, tarjeta...),
--                      1:1 con una cuenta contable de activo o pasivo
--   categories         dimensión de ingresos y gastos (no son cuentas contables)
--   transactions       cabecera de cada movimiento
--   ledger_entries     asientos: débito o crédito, importe > 0, en la divisa de la cuenta
--   budgets            presupuesto por categoría, periodo y divisa
--
-- Las invariantes del ledger (balance por divisa, inmutabilidad) viven en
-- 20261203000200_finance_ledger_guards.sql.

-- ------------------------------------------------------------------ divisas

-- La tabla ya existe (sembrada en Fase 2 con identity); Finance es su dueño.
ALTER TABLE currencies ADD COLUMN name TEXT;
UPDATE currencies SET name = CASE code
    WHEN 'USD' THEN 'US Dollar'
    WHEN 'EUR' THEN 'Euro'
    WHEN 'BOB' THEN 'Boliviano'
    ELSE code END;
ALTER TABLE currencies
    ALTER COLUMN name SET NOT NULL,
    ADD CONSTRAINT currencies_name_len CHECK (char_length(name) BETWEEN 1 AND 80),
    -- Las divisas fiat son el catálogo ISO global; un workspace solo crea las suyas.
    ADD CONSTRAINT currencies_fiat_is_global CHECK (kind <> 'fiat' OR workspace_id IS NULL);

-- Código único dentro de su ámbito: global o por workspace.
CREATE UNIQUE INDEX currencies_workspace_code
    ON currencies(workspace_id, code) WHERE workspace_id IS NOT NULL;
CREATE INDEX currencies_list_idx ON currencies(created_at, id);

-- Una divisa propia no puede tapar a una global: "USD" significa siempre lo mismo.
CREATE FUNCTION finance_currency_no_shadowing() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.workspace_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM currencies WHERE workspace_id IS NULL AND code = NEW.code
    ) THEN
        RAISE EXCEPTION 'currency % already exists in the global catalog', NEW.code
            USING ERRCODE = 'unique_violation';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER currencies_no_shadowing
    BEFORE INSERT OR UPDATE OF code, workspace_id ON currencies
    FOR EACH ROW EXECUTE FUNCTION finance_currency_no_shadowing();

-- Comprueba que las columnas de divisa nombradas en los argumentos del trigger
-- contienen una divisa visible en el workspace de la fila: global o propia.
-- No es una FK porque las divisas globales no tienen workspace.
CREATE FUNCTION finance_check_currency_visible() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    col    TEXT;
    wanted TEXT;
BEGIN
    FOREACH col IN ARRAY TG_ARGV LOOP
        wanted := to_jsonb(NEW) ->> col;
        IF NOT EXISTS (
            SELECT 1 FROM currencies
             WHERE currencies.code = wanted
               AND (workspace_id IS NULL OR workspace_id = NEW.workspace_id)
        ) THEN
            RAISE EXCEPTION 'unknown currency % in %.%', wanted, TG_TABLE_NAME, col
                USING ERRCODE = 'foreign_key_violation';
        END IF;
    END LOOP;
    RETURN NEW;
END
$$;

-- ----------------------------------------------------------- tipos de cambio

CREATE TABLE exchange_rates (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    base         TEXT NOT NULL,
    quote        TEXT NOT NULL,
    -- 1 unidad de `base` = `rate` unidades de `quote`.
    rate         NUMERIC(38, 18) NOT NULL CHECK (rate > 0),
    -- Vigente desde este instante hasta el siguiente tipo del mismo par.
    valid_at     TIMESTAMPTZ NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, base, quote, valid_at),
    CONSTRAINT exchange_rates_distinct_pair CHECK (base <> quote)
);
CREATE INDEX exchange_rates_lookup_idx ON exchange_rates(workspace_id, base, quote, valid_at DESC);
CREATE INDEX exchange_rates_list_idx ON exchange_rates(workspace_id, created_at, id);
CREATE TRIGGER exchange_rates_currency_visible
    BEFORE INSERT OR UPDATE ON exchange_rates
    FOR EACH ROW EXECUTE FUNCTION finance_check_currency_visible('base', 'quote');

-- -------------------------------------------------------- cuentas contables

CREATE TABLE ledger_accounts (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL
                 CHECK (kind IN ('asset', 'liability', 'income', 'expense', 'equity', 'conversion')),
    currency     TEXT NOT NULL,
    name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    -- Destino de las FK que exigen que la divisa coincida con la de la cuenta.
    UNIQUE (workspace_id, id, currency)
);
-- Cuentas de sistema: una de ingresos, gastos, patrimonio y conversión por divisa.
CREATE UNIQUE INDEX ledger_accounts_system_idx ON ledger_accounts(workspace_id, kind, currency)
    WHERE kind IN ('income', 'expense', 'equity', 'conversion');
CREATE TRIGGER ledger_accounts_currency_visible
    BEFORE INSERT OR UPDATE ON ledger_accounts
    FOR EACH ROW EXECUTE FUNCTION finance_check_currency_visible('currency');

-- ---------------------------------------------------- cuentas del usuario

CREATE TABLE financial_accounts (
    id                UUID PRIMARY KEY,
    workspace_id      UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    ledger_account_id UUID NOT NULL,
    name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    kind              TEXT NOT NULL
                      CHECK (kind IN ('bank', 'cash', 'card', 'savings', 'wallet', 'loan', 'other')),
    currency          TEXT NOT NULL,
    archived_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, ledger_account_id),
    FOREIGN KEY (workspace_id, ledger_account_id, currency)
        REFERENCES ledger_accounts(workspace_id, id, currency)
);
CREATE INDEX financial_accounts_list_idx ON financial_accounts(workspace_id, created_at, id);

-- --------------------------------------------------------------- categorías

-- Las categorías son una dimensión de la cabecera, no cuentas contables: así
-- recategorizar un movimiento no toca sus asientos (que son inmutables).
CREATE TABLE categories (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    kind         TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX categories_name_idx ON categories(workspace_id, kind, lower(name));
CREATE INDEX categories_list_idx ON categories(workspace_id, created_at, id);

-- ------------------------------------------------------------ transacciones

CREATE TABLE transactions (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL
                 CHECK (kind IN ('income', 'expense', 'transfer', 'exchange', 'reversal', 'opening')),
    status       TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
    occurred_at  TIMESTAMPTZ NOT NULL,
    description  TEXT CHECK (char_length(description) BETWEEN 1 AND 200),
    note         TEXT CHECK (char_length(note) BETWEEN 1 AND 2000),
    category_id  UUID,
    tags         TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
    -- Transacción que esta revierte. UNIQUE: cada transacción se revierte una sola vez.
    reverses_id  UUID UNIQUE,
    -- Solo en cambios de divisa: 1 unidad de la divisa de origen = fx_rate de la de destino.
    fx_rate      NUMERIC(38, 18) CHECK (fx_rate > 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    FOREIGN KEY (workspace_id, category_id)
        REFERENCES categories(workspace_id, id) ON DELETE SET NULL (category_id),
    FOREIGN KEY (workspace_id, reverses_id) REFERENCES transactions(workspace_id, id),
    CONSTRAINT transactions_reversal_link CHECK ((kind = 'reversal') = (reverses_id IS NOT NULL)),
    CONSTRAINT transactions_exchange_rate CHECK ((kind = 'exchange') = (fx_rate IS NOT NULL)),
    -- Transferencias, cambios y aperturas no son ingreso ni gasto: no llevan categoría.
    CONSTRAINT transactions_category_kind CHECK (
        category_id IS NULL OR kind IN ('income', 'expense', 'reversal')
    )
);
CREATE INDEX transactions_occurred_idx ON transactions(workspace_id, occurred_at DESC, id DESC);
CREATE INDEX transactions_category_idx ON transactions(workspace_id, category_id)
    WHERE category_id IS NOT NULL;

CREATE TABLE ledger_entries (
    id                UUID PRIMARY KEY,
    workspace_id      UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    transaction_id    UUID NOT NULL,
    ledger_account_id UUID NOT NULL,
    side              TEXT NOT NULL CHECK (side IN ('debit', 'credit')),
    amount            NUMERIC(38, 18) NOT NULL CHECK (amount > 0),
    currency          TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, transaction_id) REFERENCES transactions(workspace_id, id),
    -- La divisa del asiento es siempre la de su cuenta.
    FOREIGN KEY (workspace_id, ledger_account_id, currency)
        REFERENCES ledger_accounts(workspace_id, id, currency)
);
CREATE INDEX ledger_entries_transaction_idx ON ledger_entries(workspace_id, transaction_id);
CREATE INDEX ledger_entries_account_idx ON ledger_entries(workspace_id, ledger_account_id);

-- ------------------------------------------------------------- presupuestos

CREATE TABLE budgets (
    id           UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    category_id  UUID NOT NULL,
    period       TEXT NOT NULL CHECK (period IN ('weekly', 'monthly', 'yearly')),
    amount       NUMERIC(38, 18) NOT NULL CHECK (amount > 0),
    currency     TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    UNIQUE (workspace_id, category_id, period, currency),
    FOREIGN KEY (workspace_id, category_id) REFERENCES categories(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX budgets_list_idx ON budgets(workspace_id, created_at, id);
CREATE TRIGGER budgets_currency_visible
    BEFORE INSERT OR UPDATE ON budgets
    FOR EACH ROW EXECUTE FUNCTION finance_check_currency_visible('currency');
