-- Fase 3: invariantes del ledger en la base de datos (ADR 0003). La aplicación
-- ya las respeta; estos triggers garantizan que tampoco se rompen con SQL directo.
--
-- 1. Débitos = créditos por transacción y por divisa (constraint trigger diferido:
--    se comprueba al hacer commit, cuando ya están todos los asientos).
-- 2. Toda transacción tiene al menos dos asientos, insertados en la misma
--    transacción de base de datos que su cabecera.
-- 3. Los asientos no admiten UPDATE ni DELETE.
-- 4. De una transacción registrada solo cambian los metadatos (descripción, nota,
--    categoría, etiquetas) y el paso posted -> reversed, que exige una reversión.
--
-- Única excepción a los DELETE: borrar el workspace entero (ON DELETE CASCADE).
-- Cuando el trigger se ejecuta dentro de esa cascada, la fila del workspace ya no existe.

CREATE FUNCTION finance_workspace_is_gone(ws UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
    SELECT NOT EXISTS (SELECT 1 FROM workspaces WHERE id = ws)
$$;

-- ---------------------------------------------------------------- balance

CREATE FUNCTION finance_check_transaction_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    unbalanced TEXT;
BEGIN
    SELECT currency INTO unbalanced
      FROM ledger_entries
     WHERE workspace_id = NEW.workspace_id AND transaction_id = NEW.transaction_id
     GROUP BY currency
    HAVING sum(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0
     LIMIT 1;
    IF unbalanced IS NOT NULL THEN
        RAISE EXCEPTION 'transaction % is unbalanced in %', NEW.transaction_id, unbalanced
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER ledger_entries_balanced
    AFTER INSERT ON ledger_entries
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION finance_check_transaction_balanced();

CREATE FUNCTION finance_check_transaction_has_entries() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT count(*) FROM ledger_entries
         WHERE workspace_id = NEW.workspace_id AND transaction_id = NEW.id) < 2 THEN
        RAISE EXCEPTION 'transaction % needs at least two ledger entries', NEW.id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER transactions_have_entries
    AFTER INSERT ON transactions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION finance_check_transaction_has_entries();

-- Los asientos se insertan junto con su cabecera, nunca después: `now()` es el
-- instante de inicio de la transacción de base de datos y `created_at` es inmutable.
CREATE FUNCTION finance_entries_only_with_header() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM transactions
         WHERE workspace_id = NEW.workspace_id AND id = NEW.transaction_id
           AND created_at = now() AND status = 'posted'
    ) THEN
        RAISE EXCEPTION 'ledger entries can only be added together with their transaction'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER ledger_entries_with_header
    BEFORE INSERT ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION finance_entries_only_with_header();

-- ----------------------------------------------------------- inmutabilidad

CREATE FUNCTION finance_forbid_entry_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND finance_workspace_is_gone(OLD.workspace_id) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'ledger entries are immutable; post a reversal instead'
        USING ERRCODE = 'integrity_constraint_violation';
END
$$;
CREATE TRIGGER ledger_entries_immutable
    BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION finance_forbid_entry_changes();

CREATE FUNCTION finance_guard_transaction_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF finance_workspace_is_gone(OLD.workspace_id) THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'transactions cannot be deleted; post a reversal instead'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
       OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
       OR NEW.reverses_id IS DISTINCT FROM OLD.reverses_id
       OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'only metadata of a posted transaction can change'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status = 'posted' AND NEW.status = 'reversed') THEN
        RAISE EXCEPTION 'transaction status can only go from posted to reversed'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER transactions_guarded
    BEFORE UPDATE OR DELETE ON transactions
    FOR EACH ROW EXECUTE FUNCTION finance_guard_transaction_changes();

-- `reversed` si y solo si existe su reversión, y la reversión solo se registra
-- marcando la original. Diferido: ambas filas se escriben en la misma transacción.
CREATE FUNCTION finance_check_reversal_link() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind = 'reversal' AND NOT EXISTS (
        SELECT 1 FROM transactions
         WHERE workspace_id = NEW.workspace_id AND id = NEW.reverses_id AND status = 'reversed'
    ) THEN
        RAISE EXCEPTION 'reversal % must mark transaction % as reversed', NEW.id, NEW.reverses_id
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'reversed' AND NOT EXISTS (
        SELECT 1 FROM transactions
         WHERE workspace_id = NEW.workspace_id AND reverses_id = NEW.id
    ) THEN
        RAISE EXCEPTION 'transaction % is marked reversed without a reversal', NEW.id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER transactions_reversal_consistent
    AFTER INSERT OR UPDATE OF status ON transactions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION finance_check_reversal_link();

-- Una cuenta contable no cambia de tipo ni de divisa: sus asientos dependen de ello.
CREATE FUNCTION finance_guard_ledger_account_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
        RAISE EXCEPTION 'ledger account kind and currency are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER ledger_accounts_guarded
    BEFORE UPDATE ON ledger_accounts
    FOR EACH ROW EXECUTE FUNCTION finance_guard_ledger_account_changes();
