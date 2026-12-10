//! Acceso a datos del módulo identity. Consultas SQL explícitas; cada consulta
//! que pertenece a un workspace filtra por `workspace_id` en el propio SQL.

use chrono::{DateTime, Utc};
use sqlx::{FromRow, PgExecutor};
use uuid::Uuid;

use crate::shared::pagination::PageRequest;

#[derive(Debug, Clone, FromRow)]
pub struct UserRow {
    pub id: Uuid,
    pub email: String,
    pub display_name: String,
    pub password_hash: Option<String>,
    pub timezone: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct WorkspaceRow {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub timezone: String,
    pub working_currencies: Vec<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct WorkspaceWithRoleRow {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub timezone: String,
    pub working_currencies: Vec<String>,
    pub role: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct MemberRow {
    pub user_id: Uuid,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub joined_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct InvitationRow {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub email: String,
    pub role: String,
    pub expires_at: DateTime<Utc>,
    pub accepted_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// Datos necesarios para escribir el correo de una invitación.
#[derive(Debug, Clone, FromRow)]
pub struct InvitationEmailRow {
    pub id: Uuid,
    pub email: String,
    pub role: String,
    pub expires_at: DateTime<Utc>,
    pub accepted_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub workspace_name: String,
    pub inviter_name: String,
}

#[derive(Debug, Clone, FromRow)]
pub struct SessionRow {
    pub user_id: Uuid,
    pub family_id: Uuid,
    pub rotated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, FromRow)]
pub struct ApiKeyRow {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub role: String,
    pub lookup_prefix: String,
    pub secret_hash: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, FromRow)]
pub struct OauthStateRow {
    pub nonce: String,
    pub pkce_verifier: String,
}

/// `true` si el error es una violación de unicidad de PostgreSQL (SQLSTATE 23505).
pub fn is_unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .and_then(|db| db.code())
        .is_some_and(|code| code == "23505")
}

// ---------------------------------------------------------------- usuarios

pub async fn find_user_by_email(
    exec: impl PgExecutor<'_>,
    email: &str,
) -> sqlx::Result<Option<UserRow>> {
    sqlx::query_as::<_, UserRow>(
        "SELECT id, email, display_name, password_hash, timezone, created_at
         FROM users WHERE email = $1",
    )
    .bind(email)
    .fetch_optional(exec)
    .await
}

pub async fn find_user(exec: impl PgExecutor<'_>, id: Uuid) -> sqlx::Result<Option<UserRow>> {
    sqlx::query_as::<_, UserRow>(
        "SELECT id, email, display_name, password_hash, timezone, created_at
         FROM users WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(exec)
    .await
}

pub async fn insert_user(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    email: &str,
    display_name: &str,
    password_hash: Option<&str>,
    timezone: Option<&str>,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO users (id, email, display_name, password_hash, timezone)
         VALUES ($1, $2, $3, $4, COALESCE($5, 'UTC'))",
    )
    .bind(id)
    .bind(email)
    .bind(display_name)
    .bind(password_hash)
    .bind(timezone)
    .execute(exec)
    .await
    .map(|_| ())
}

pub async fn update_user(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    display_name: Option<&str>,
    timezone: Option<&str>,
) -> sqlx::Result<Option<UserRow>> {
    sqlx::query_as::<_, UserRow>(
        "UPDATE users
         SET display_name = COALESCE($2, display_name),
             timezone = COALESCE($3, timezone),
             updated_at = now()
         WHERE id = $1
         RETURNING id, email, display_name, password_hash, timezone, created_at",
    )
    .bind(id)
    .bind(display_name)
    .bind(timezone)
    .fetch_optional(exec)
    .await
}

// ------------------------------------------------------ identidades OAuth

pub async fn find_identity_user(
    exec: impl PgExecutor<'_>,
    provider: &str,
    subject: &str,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM oauth_identities WHERE provider = $1 AND subject = $2",
    )
    .bind(provider)
    .bind(subject)
    .fetch_optional(exec)
    .await
}

pub async fn insert_identity(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    user_id: Uuid,
    provider: &str,
    subject: &str,
    email: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO oauth_identities (id, user_id, provider, subject, email)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(user_id)
    .bind(provider)
    .bind(subject)
    .bind(email)
    .execute(exec)
    .await
    .map(|_| ())
}

// -------------------------------------------------------------- preferencias

/// Preferencias guardadas de un miembro en un workspace.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct PreferencesRow {
    pub daily_capacity_hours: Option<i16>,
    pub onboarding_dismissed: bool,
    pub onboarding_completed_steps: Vec<String>,
}

pub async fn find_preferences(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
) -> sqlx::Result<Option<PreferencesRow>> {
    sqlx::query_as::<_, PreferencesRow>(
        "SELECT daily_capacity_hours, onboarding_dismissed, onboarding_completed_steps
           FROM workspace_member_preferences
          WHERE workspace_id = $1 AND user_id = $2",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(exec)
    .await
}

pub async fn upsert_preferences(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
    daily_capacity_hours: Option<i16>,
    onboarding_dismissed: bool,
    onboarding_completed_steps: &[&str],
) -> sqlx::Result<PreferencesRow> {
    sqlx::query_as::<_, PreferencesRow>(
        "INSERT INTO workspace_member_preferences (workspace_id, user_id,
             daily_capacity_hours, onboarding_dismissed, onboarding_completed_steps)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, user_id) DO UPDATE
            SET daily_capacity_hours = EXCLUDED.daily_capacity_hours,
                onboarding_dismissed = EXCLUDED.onboarding_dismissed,
                onboarding_completed_steps = EXCLUDED.onboarding_completed_steps,
                updated_at = now()
         RETURNING daily_capacity_hours, onboarding_dismissed, onboarding_completed_steps",
    )
    .bind(workspace_id)
    .bind(user_id)
    .bind(daily_capacity_hours)
    .bind(onboarding_dismissed)
    .bind(onboarding_completed_steps)
    .fetch_one(exec)
    .await
}

// ------------------------------------------------------------ workspaces

/// Crea un workspace con la zona horaria de quien lo crea (ADR 0012).
pub async fn insert_workspace(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    name: &str,
    kind: &str,
    created_by: Uuid,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO workspaces (id, name, kind, created_by, timezone)
         SELECT $1, $2, $3, $4, u.timezone FROM users u WHERE u.id = $4",
    )
    .bind(id)
    .bind(name)
    .bind(kind)
    .bind(created_by)
    .execute(exec)
    .await
    .map(|_| ())
}

pub async fn insert_member(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
    role: &str,
) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)")
        .bind(workspace_id)
        .bind(user_id)
        .bind(role)
        .execute(exec)
        .await
        .map(|_| ())
}

pub async fn find_workspace(
    exec: impl PgExecutor<'_>,
    id: Uuid,
) -> sqlx::Result<Option<WorkspaceRow>> {
    sqlx::query_as::<_, WorkspaceRow>(
        "SELECT id, name, kind, timezone, working_currencies, created_at
           FROM workspaces WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(exec)
    .await
}

/// Workspaces de un usuario, paginados por `(created_at, id)` del workspace.
pub async fn list_user_workspaces(
    exec: impl PgExecutor<'_>,
    user_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<WorkspaceWithRoleRow>> {
    sqlx::query_as::<_, WorkspaceWithRoleRow>(
        "SELECT w.id, w.name, w.kind, w.timezone, w.working_currencies, m.role, w.created_at
         FROM workspace_members m
         JOIN workspaces w ON w.id = m.workspace_id
         WHERE m.user_id = $1
           AND ($2::timestamptz IS NULL OR (w.created_at, w.id) > ($2, $3::uuid))
         ORDER BY w.created_at, w.id
         LIMIT $4",
    )
    .bind(user_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Rol de un usuario en un workspace. `None` si no es miembro.
pub async fn membership_role(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar::<_, String>(
        "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(exec)
    .await
}

/// Cambia el nombre, la zona horaria y/o las divisas de trabajo; `None` deja el
/// valor como está.
pub async fn update_workspace(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    name: Option<&str>,
    timezone: Option<&str>,
    working_currencies: Option<&[String]>,
) -> sqlx::Result<Option<WorkspaceRow>> {
    sqlx::query_as::<_, WorkspaceRow>(
        "UPDATE workspaces
         SET name = COALESCE($2, name), timezone = COALESCE($3, timezone),
             working_currencies = COALESCE($4, working_currencies), updated_at = now()
         WHERE id = $1
         RETURNING id, name, kind, timezone, working_currencies, created_at",
    )
    .bind(workspace_id)
    .bind(name)
    .bind(timezone)
    .bind(working_currencies)
    .fetch_optional(exec)
    .await
}

/// Zona horaria de un workspace; `None` si no existe.
pub async fn workspace_timezone(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar::<_, String>("SELECT timezone FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_optional(exec)
        .await
}

/// El workspace personal sigue la zona horaria de su dueño.
pub async fn update_personal_workspace_timezone(
    exec: impl PgExecutor<'_>,
    user_id: Uuid,
    timezone: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE workspaces SET timezone = $2, updated_at = now()
         WHERE created_by = $1 AND kind = 'personal' AND timezone <> $2",
    )
    .bind(user_id)
    .bind(timezone)
    .execute(exec)
    .await
    .map(|_| ())
}

// --------------------------------------------------------------- miembros

/// Miembros de un workspace, paginados por `(created_at, user_id)` de la membresía.
pub async fn list_members(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<MemberRow>> {
    sqlx::query_as::<_, MemberRow>(
        "SELECT m.user_id, u.email, u.display_name, m.role, m.created_at AS joined_at
         FROM workspace_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = $1
           AND ($2::timestamptz IS NULL OR (m.created_at, m.user_id) > ($2, $3::uuid))
         ORDER BY m.created_at, m.user_id
         LIMIT $4",
    )
    .bind(workspace_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

pub async fn update_member_role(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
    role: &str,
) -> sqlx::Result<u64> {
    // El owner solo cambia con un traspaso: la condición también cubre uno que
    // se confirme entre la comprobación y esta escritura.
    sqlx::query(
        "UPDATE workspace_members SET role = $3
          WHERE workspace_id = $1 AND user_id = $2 AND role <> 'owner'",
    )
    .bind(workspace_id)
    .bind(user_id)
    .bind(role)
    .execute(exec)
    .await
    .map(|r| r.rows_affected())
}

/// Roles de esos miembros, bloqueando sus filas hasta el final de la
/// transacción. El orden fijo evita interbloqueos entre traspasos.
pub async fn lock_member_roles(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_ids: &[Uuid],
) -> sqlx::Result<Vec<(Uuid, String)>> {
    sqlx::query_as::<_, (Uuid, String)>(
        "SELECT user_id, role FROM workspace_members
          WHERE workspace_id = $1 AND user_id = ANY($2)
          ORDER BY user_id
            FOR UPDATE",
    )
    .bind(workspace_id)
    .bind(user_ids)
    .fetch_all(exec)
    .await
}

/// Escribe el rol de un miembro sin proteger al owner: solo para el traspaso de
/// propiedad, con las filas ya bloqueadas.
pub async fn set_transferred_role(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
    role: &str,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2")
        .bind(workspace_id)
        .bind(user_id)
        .bind(role)
        .execute(exec)
        .await
        .map(|_| ())
}

pub async fn delete_member(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query(
        "DELETE FROM workspace_members
          WHERE workspace_id = $1 AND user_id = $2 AND role <> 'owner'",
    )
    .bind(workspace_id)
    .bind(user_id)
    .execute(exec)
    .await
    .map(|r| r.rows_affected())
}

// ------------------------------------------------------------ invitaciones

#[allow(clippy::too_many_arguments)]
pub async fn insert_invitation(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    email: &str,
    role: &str,
    token_hash: &str,
    invited_by: Uuid,
    expires_at: DateTime<Utc>,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO workspace_invitations
            (id, workspace_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(email)
    .bind(role)
    .bind(token_hash)
    .bind(invited_by)
    .bind(expires_at)
    .execute(exec)
    .await
    .map(|_| ())
}

/// Invitaciones de un workspace, paginadas por `(created_at, id)`.
pub async fn list_invitations(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<InvitationRow>> {
    sqlx::query_as::<_, InvitationRow>(
        "SELECT id, workspace_id, email, role, expires_at, accepted_at, revoked_at, created_at
         FROM workspace_invitations
         WHERE workspace_id = $1
           AND ($2::timestamptz IS NULL OR (created_at, id) > ($2, $3::uuid))
         ORDER BY created_at, id
         LIMIT $4",
    )
    .bind(workspace_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Invitación con el nombre del workspace y de quien invita, para el correo.
pub async fn find_invitation_for_email(
    exec: impl PgExecutor<'_>,
    id: Uuid,
) -> sqlx::Result<Option<InvitationEmailRow>> {
    sqlx::query_as::<_, InvitationEmailRow>(
        "SELECT i.id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at,
                w.name AS workspace_name, u.display_name AS inviter_name
         FROM workspace_invitations i
         JOIN workspaces w ON w.id = i.workspace_id
         JOIN users u ON u.id = i.invited_by
         WHERE i.id = $1",
    )
    .bind(id)
    .fetch_optional(exec)
    .await
}

/// Sustituye el hash del token de una invitación pendiente. Cada envío genera un
/// token nuevo; el anterior deja de valer. Devuelve 0 si ya no está pendiente.
pub async fn set_invitation_token_hash(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    token_hash: &str,
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE workspace_invitations SET token_hash = $2
         WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL",
    )
    .bind(id)
    .bind(token_hash)
    .execute(exec)
    .await
    .map(|r| r.rows_affected())
}

/// Una invitación concreta de un workspace.
pub async fn find_invitation(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<InvitationRow>> {
    sqlx::query_as::<_, InvitationRow>(
        "SELECT id, workspace_id, email, role, expires_at, accepted_at, revoked_at, created_at
         FROM workspace_invitations WHERE id = $1 AND workspace_id = $2",
    )
    .bind(id)
    .bind(workspace_id)
    .fetch_optional(exec)
    .await
}

/// Invitación por hash del token, sin filtrar estado: el llamador decide.
pub async fn find_invitation_by_hash(
    exec: impl PgExecutor<'_>,
    token_hash: &str,
) -> sqlx::Result<Option<InvitationRow>> {
    sqlx::query_as::<_, InvitationRow>(
        "SELECT id, workspace_id, email, role, expires_at, accepted_at, revoked_at, created_at
         FROM workspace_invitations WHERE token_hash = $1",
    )
    .bind(token_hash)
    .fetch_optional(exec)
    .await
}

/// Marca como aceptada solo si sigue pendiente. Devuelve filas afectadas (0 = ya no válida).
pub async fn mark_invitation_accepted(exec: impl PgExecutor<'_>, id: Uuid) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE workspace_invitations SET accepted_at = now()
         WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
    )
    .bind(id)
    .execute(exec)
    .await
    .map(|r| r.rows_affected())
}

pub async fn revoke_invitation(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE workspace_invitations SET revoked_at = now()
         WHERE id = $1 AND workspace_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL",
    )
    .bind(id)
    .bind(workspace_id)
    .execute(exec)
    .await
    .map(|r| r.rows_affected())
}

// --------------------------------------------------------------- sesiones

pub async fn insert_session(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    user_id: Uuid,
    family_id: Uuid,
    refresh_token_hash: &str,
    expires_at: DateTime<Utc>,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO sessions (id, user_id, family_id, refresh_token_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(user_id)
    .bind(family_id)
    .bind(refresh_token_hash)
    .bind(expires_at)
    .execute(exec)
    .await
    .map(|_| ())
}

/// Rota atómicamente una sesión válida. Si dos peticiones compiten con el mismo
/// token, solo una gana: la otra recibe `None` y se trata como reuso.
pub async fn rotate_session(
    exec: impl PgExecutor<'_>,
    refresh_token_hash: &str,
) -> sqlx::Result<Option<SessionRow>> {
    sqlx::query_as::<_, SessionRow>(
        "UPDATE sessions SET rotated_at = now()
         WHERE refresh_token_hash = $1
           AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > now()
         RETURNING user_id, family_id, rotated_at",
    )
    .bind(refresh_token_hash)
    .fetch_optional(exec)
    .await
}

pub async fn find_session_by_hash(
    exec: impl PgExecutor<'_>,
    refresh_token_hash: &str,
) -> sqlx::Result<Option<SessionRow>> {
    sqlx::query_as::<_, SessionRow>(
        "SELECT user_id, family_id, rotated_at
         FROM sessions WHERE refresh_token_hash = $1",
    )
    .bind(refresh_token_hash)
    .fetch_optional(exec)
    .await
}

pub async fn revoke_family(exec: impl PgExecutor<'_>, family_id: Uuid) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL",
    )
    .bind(family_id)
    .execute(exec)
    .await
    .map(|r| r.rows_affected())
}

/// Revoca una sesión por su hash de refresh. Idempotente.
pub async fn revoke_session_by_hash(
    exec: impl PgExecutor<'_>,
    refresh_token_hash: &str,
) -> sqlx::Result<u64> {
    sqlx::query("UPDATE sessions SET revoked_at = now() WHERE refresh_token_hash = $1 AND revoked_at IS NULL")
        .bind(refresh_token_hash)
        .execute(exec)
        .await
        .map(|r| r.rows_affected())
}

/// La sesión sigue viva: no revocada, no expirada y no rotada.
pub async fn session_is_active(
    exec: impl PgExecutor<'_>,
    session_id: Uuid,
    user_id: Uuid,
) -> sqlx::Result<bool> {
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (
            SELECT 1 FROM sessions
            WHERE id = $1 AND user_id = $2
              AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at > now())",
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_one(exec)
    .await
}

// --------------------------------------------------------------- API keys

#[allow(clippy::too_many_arguments)]
pub async fn insert_api_key(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    name: &str,
    role: &str,
    lookup_prefix: &str,
    secret_hash: &str,
    created_by: Uuid,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO api_keys (id, workspace_id, name, role, lookup_prefix, secret_hash, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(name)
    .bind(role)
    .bind(lookup_prefix)
    .bind(secret_hash)
    .bind(created_by)
    .execute(exec)
    .await
    .map(|_| ())
}

pub async fn find_api_key_by_prefix(
    exec: impl PgExecutor<'_>,
    lookup_prefix: &str,
) -> sqlx::Result<Option<ApiKeyRow>> {
    sqlx::query_as::<_, ApiKeyRow>(
        "SELECT id, workspace_id, name, role, lookup_prefix, secret_hash, created_at, last_used_at, revoked_at
         FROM api_keys WHERE lookup_prefix = $1",
    )
    .bind(lookup_prefix)
    .fetch_optional(exec)
    .await
}

/// API keys de un workspace, paginadas por `(created_at, id)`.
pub async fn list_api_keys(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<ApiKeyRow>> {
    sqlx::query_as::<_, ApiKeyRow>(
        "SELECT id, workspace_id, name, role, lookup_prefix, secret_hash, created_at, last_used_at, revoked_at
         FROM api_keys
         WHERE workspace_id = $1
           AND ($2::timestamptz IS NULL OR (created_at, id) > ($2, $3::uuid))
         ORDER BY created_at, id
         LIMIT $4",
    )
    .bind(workspace_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

pub async fn revoke_api_key(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query("UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL")
        .bind(id)
        .bind(workspace_id)
        .execute(exec)
        .await
        .map(|r| r.rows_affected())
}

pub async fn touch_api_key(exec: impl PgExecutor<'_>, id: Uuid) -> sqlx::Result<()> {
    sqlx::query("UPDATE api_keys SET last_used_at = now() WHERE id = $1")
        .bind(id)
        .execute(exec)
        .await
        .map(|_| ())
}

// ------------------------------------------------------- estado OAuth

pub async fn insert_oauth_state(
    exec: impl PgExecutor<'_>,
    state: &str,
    nonce: &str,
    pkce_verifier: &str,
    expires_at: DateTime<Utc>,
) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO oauth_states (state, nonce, pkce_verifier, expires_at) VALUES ($1, $2, $3, $4)")
        .bind(state)
        .bind(nonce)
        .bind(pkce_verifier)
        .bind(expires_at)
        .execute(exec)
        .await
        .map(|_| ())
}

/// Consume el estado OAuth: lo borra y lo devuelve solo si sigue vigente (un solo uso).
pub async fn take_oauth_state(
    exec: impl PgExecutor<'_>,
    state: &str,
) -> sqlx::Result<Option<OauthStateRow>> {
    sqlx::query_as::<_, OauthStateRow>(
        "DELETE FROM oauth_states WHERE state = $1 AND expires_at > now()
         RETURNING nonce, pkce_verifier",
    )
    .bind(state)
    .fetch_optional(exec)
    .await
}

/// Borra los estados OAuth vencidos en `now`. Recibe el instante para que las
/// pruebas controlen el tiempo.
pub async fn purge_expired_oauth_states(
    exec: impl PgExecutor<'_>,
    now: DateTime<Utc>,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM oauth_states WHERE expires_at <= $1")
        .bind(now)
        .execute(exec)
        .await
        .map(|r| r.rows_affected())
}

/// Borra las sesiones cuyo refresh token venció antes de `expired_before`.
/// Una sesión vencida ya no sirve para rotar, así que tampoco hace falta para
/// detectar reuso.
pub async fn purge_expired_sessions(
    exec: impl PgExecutor<'_>,
    expired_before: DateTime<Utc>,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM sessions WHERE expires_at < $1")
        .bind(expired_before)
        .execute(exec)
        .await
        .map(|r| r.rows_affected())
}
