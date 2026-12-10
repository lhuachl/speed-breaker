-- Preferencias de cada miembro en cada workspace (ADR 0016): lo que la interfaz
-- guardaba en el navegador. Columnas tipadas, no un JSON libre. Se borran con la
-- membresía.
CREATE TABLE workspace_member_preferences (
    workspace_id               UUID NOT NULL,
    user_id                    UUID NOT NULL,
    -- Horas disponibles al día; NULL = sin elegir (el cliente usa 8).
    daily_capacity_hours       SMALLINT CHECK (daily_capacity_hours BETWEEN 1 AND 16),
    onboarding_dismissed       BOOLEAN NOT NULL DEFAULT false,
    onboarding_completed_steps TEXT[] NOT NULL DEFAULT '{}'
        CHECK (onboarding_completed_steps
               <@ ARRAY['timezone', 'currencies', 'project', 'timer', 'account']),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id),
    FOREIGN KEY (workspace_id, user_id)
        REFERENCES workspace_members (workspace_id, user_id) ON DELETE CASCADE
);
