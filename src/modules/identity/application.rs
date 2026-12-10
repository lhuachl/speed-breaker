//! Casos de uso de identidad y tenancy. Aquí viven las reglas de autorización
//! entre miembros: quién puede asignar qué rol, registro con verificación de
//! email (ADR 0015), rotación de sesiones y aceptación de invitaciones.

use std::sync::OnceLock;

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgExecutor, PgPool, Postgres, Transaction};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::config::AuthConfig;
use crate::infrastructure::jobs::{self, NewJob};
use crate::infrastructure::mail::OutgoingEmail;
use crate::modules::finance::application as finance;
/// Rol de workspace, reexportado para que otros módulos lo usen a través de la fachada.
pub use crate::modules::identity::domain::Role;

use crate::modules::identity::domain::{
    GoogleLink, assignable, decide_google_link, encode_query_value, normalize_email,
    validate_api_key_name, validate_display_name, validate_next_path, validate_password,
    validate_timezone, validate_workspace_name,
};
use crate::modules::identity::repository::{self as repo, UserRow, is_unique_violation};
use crate::modules::identity::tokens::{
    hash_password, hash_token, issue_access_token, new_api_key, new_invitation_token,
    new_refresh_token, new_verification_token, verify_password,
};
use crate::shared::errors::AppError;
use crate::shared::ids::new_id;
use crate::shared::money::CurrencyCode;
use crate::shared::pagination::{Cursor, Page, PageRequest, split_page};
use crate::shared::time::{Tz, parse_timezone};

const INVITATION_TTL_DAYS: i64 = 7;
/// Horas de validez de un enlace de verificación de email.
pub const VERIFICATION_TTL_HOURS: i64 = 24;
/// Días que se conservan las sesiones vencidas antes de borrarlas.
pub const EXPIRED_SESSION_RETENTION_DAYS: i64 = 1;
const DISPLAY_NAME_MAX: usize = 80;

// ------------------------------------------------------------------ vistas

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Perfil público de un usuario.
pub struct UserView {
    /// Identificador del usuario.
    pub id: Uuid,
    /// Email normalizado en minúsculas.
    pub email: String,
    /// Nombre visible.
    pub display_name: String,
    /// Zona horaria IANA.
    pub timezone: String,
    /// Fecha de alta.
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Par de tokens de una sesión.
pub struct TokenPair {
    /// JWT de acceso para la cabecera `Authorization: Bearer`.
    pub access_token: String,
    /// Token opaco para `POST /auth/refresh`; se rota en cada uso.
    pub refresh_token: String,
    /// Segundos de vida del access token.
    pub expires_in: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Resultado de registrarse o iniciar sesión.
pub struct AuthOutcome {
    /// Usuario autenticado.
    pub user: UserView,
    /// Tokens de la nueva sesión.
    pub tokens: TokenPair,
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
/// Respuesta de registrarse o pedir otro enlace. Es la misma exista o no la
/// cuenta: nada en ella permite saber qué emails están registrados.
pub struct VerificationSent {
    /// Siempre `verification_sent`.
    #[schema(example = "verification_sent")]
    pub status: &'static str,
}

impl Default for VerificationSent {
    fn default() -> Self {
        Self {
            status: "verification_sent",
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Workspace visto por uno de sus miembros.
pub struct WorkspaceView {
    /// Identificador del workspace.
    pub id: Uuid,
    /// Nombre.
    pub name: String,
    /// `personal` o `shared`.
    pub kind: String,
    /// Zona horaria IANA con la que se cortan los días de los informes (ADR 0012).
    #[schema(example = "America/La_Paz")]
    pub timezone: String,
    /// Divisas de trabajo del workspace, en el orden en que se eligieron: las
    /// que los clientes ofrecen primero. Vacía si no se han elegido.
    pub working_currencies: Vec<String>,
    /// Rol del usuario que consulta.
    pub role: Option<Role>,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Miembro de un workspace.
pub struct MemberView {
    /// Identificador del usuario.
    pub user_id: Uuid,
    /// Email del miembro.
    pub email: String,
    /// Nombre visible.
    pub display_name: String,
    /// Rol en el workspace.
    pub role: Role,
    /// Fecha de incorporación.
    pub joined_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Invitación a un workspace, sin el token (solo viaja por correo).
pub struct InvitationView {
    /// Identificador de la invitación.
    pub id: Uuid,
    /// Email invitado; solo ese usuario puede aceptarla.
    pub email: String,
    /// Rol que obtendrá al aceptar.
    pub role: Role,
    /// `pending`, `accepted`, `revoked` o `expired`.
    pub status: &'static str,
    /// Fecha de caducidad.
    pub expires_at: DateTime<Utc>,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// API key de un workspace, sin su secreto.
pub struct ApiKeyView {
    /// Identificador de la clave.
    pub id: Uuid,
    /// Nombre descriptivo.
    pub name: String,
    /// Rol con el que actúa la clave.
    pub role: Role,
    /// Identificador público de la clave (parte visible del token).
    pub prefix: String,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Último uso, si lo hubo.
    pub last_used_at: Option<DateTime<Utc>>,
    /// Fecha de revocación, si está revocada.
    pub revoked_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// API key recién creada, con su token completo.
pub struct CreatedApiKey {
    /// Datos de la clave.
    pub key: ApiKeyView,
    /// Token completo. Se muestra una sola vez.
    pub token: String,
}

fn user_view(row: UserRow) -> UserView {
    UserView {
        id: row.id,
        email: row.email,
        display_name: row.display_name,
        timezone: row.timezone,
        created_at: row.created_at,
    }
}

fn workspace_view(row: repo::WorkspaceRow, role: Role) -> WorkspaceView {
    WorkspaceView {
        id: row.id,
        name: row.name,
        kind: row.kind,
        timezone: row.timezone,
        working_currencies: row.working_currencies,
        role: Some(role),
        created_at: row.created_at,
    }
}

fn parse_role(raw: &str) -> Result<Role, AppError> {
    Role::parse(raw)
        .ok_or_else(|| AppError::internal(std::io::Error::other("unknown role in database")))
}

fn unique_conflict(err: sqlx::Error, message: &str) -> AppError {
    if is_unique_violation(&err) {
        AppError::Conflict {
            message: message.to_owned(),
        }
    } else {
        AppError::from(err)
    }
}

// --------------------------------------------------------- sesiones y tokens

/// Abre una sesión nueva (familia propia) y devuelve el par de tokens.
async fn open_session(
    exec: impl PgExecutor<'_>,
    auth: &AuthConfig,
    user_id: Uuid,
) -> Result<TokenPair, AppError> {
    open_session_in_family(exec, auth, user_id, new_id()).await
}

async fn open_session_in_family(
    exec: impl PgExecutor<'_>,
    auth: &AuthConfig,
    user_id: Uuid,
    family_id: Uuid,
) -> Result<TokenPair, AppError> {
    let session_id = new_id();
    let refresh_token = new_refresh_token();
    let now = Utc::now();
    let refresh_expires = now + Duration::seconds(auth.refresh_ttl_seconds);

    repo::insert_session(
        exec,
        session_id,
        user_id,
        family_id,
        &hash_token(&refresh_token),
        refresh_expires,
    )
    .await?;

    let access_token = issue_access_token(
        &auth.jwt_secret,
        user_id,
        session_id,
        auth.access_ttl_seconds,
        now.timestamp(),
    )?;
    Ok(TokenPair {
        access_token,
        refresh_token,
        expires_in: auth.access_ttl_seconds,
    })
}

/// Hash de contraseña en un hilo bloqueante: argon2 es costoso en CPU.
async fn hash_password_blocking(password: String) -> Result<String, AppError> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(AppError::internal)?
}

async fn verify_password_blocking(password: String, stored_hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&password, &stored_hash))
        .await
        .unwrap_or(false)
}

/// Hash válido usado cuando el email no existe, para que el tiempo de respuesta
/// no revele si una cuenta existe.
fn dummy_hash() -> &'static str {
    static DUMMY: OnceLock<String> = OnceLock::new();
    DUMMY.get_or_init(|| hash_password("timing-equalization-only").unwrap_or_default())
}

/// Crea usuario y su workspace personal (rol owner) en la misma transacción. El
/// workspace toma la zona horaria del usuario (`UTC` si no se indica). `None`
/// si el email ya está registrado (no se crea nada).
async fn create_user_with_personal_workspace(
    tx: &mut Transaction<'_, Postgres>,
    email: &str,
    display_name: &str,
    password_hash: Option<&str>,
    timezone: Option<&str>,
    email_verified_at: Option<DateTime<Utc>>,
) -> Result<Option<Uuid>, AppError> {
    let user_id = new_id();
    let created = repo::insert_user_if_absent(
        &mut **tx,
        user_id,
        email,
        display_name,
        password_hash,
        timezone,
        email_verified_at,
    )
    .await?;
    if !created {
        return Ok(None);
    }

    let workspace_id = new_id();
    repo::insert_workspace(&mut **tx, workspace_id, "Personal", "personal", user_id).await?;
    repo::insert_member(&mut **tx, workspace_id, user_id, Role::Owner.as_str()).await?;
    Ok(Some(user_id))
}

// -------------------------------------------- registro y verificación de email

/// Datos de un registro con email y contraseña.
#[derive(Debug, Clone, Copy)]
pub struct Registration<'a> {
    /// Email de la cuenta; solo se confirma al abrir el enlace enviado a él.
    pub email: &'a str,
    /// Contraseña en claro (solo se guarda su hash).
    pub password: &'a str,
    /// Nombre visible.
    pub display_name: &'a str,
    /// Zona horaria IANA del usuario y de su workspace personal; `UTC` si falta.
    pub timezone: Option<&'a str>,
    /// Ruta de la web a la que volver tras confirmar, incluida en el enlace.
    pub next: Option<&'a str>,
}

/// Registra una cuenta pendiente de confirmar y encola su correo (ADR 0015).
///
/// No revela si el email ya existía: valida lo mismo, calcula el hash de la
/// contraseña y termina igual en los tres casos.
///
/// - Email nuevo: crea usuario sin verificar y workspace personal, y envía el
///   enlace de verificación.
/// - Email sin verificar: gana este registro (nombre, zona y contraseña) y se
///   envía otro enlace. No se crea nada más.
/// - Email verificado: no cambia nada; se avisa a su dueño por correo.
pub async fn register(db: &PgPool, registration: Registration<'_>) -> Result<(), AppError> {
    let email = normalize_email(registration.email)?;
    validate_password(registration.password)?;
    let display_name = validate_display_name(registration.display_name)?;
    let timezone = registration.timezone.map(validate_timezone).transpose()?;
    let next = registration.next.map(validate_next_path).transpose()?;

    // Antes de mirar si existe: el coste de argon2 domina el tiempo de respuesta.
    let password_hash = hash_password_blocking(registration.password.to_owned()).await?;

    let mut tx = db.begin().await?;
    let created = create_user_with_personal_workspace(
        &mut tx,
        &email,
        &display_name,
        Some(&password_hash),
        timezone.as_deref(),
        None,
    )
    .await?;
    match created {
        Some(user_id) => {
            start_verification(&mut tx, user_id, &password_hash, next.as_deref()).await?;
        }
        None => {
            let user = repo::lock_user_by_email(&mut *tx, &email)
                .await?
                .ok_or(AppError::NotFound)?;
            if user.email_verified_at.is_some() {
                enqueue_registration_notice(&mut tx, user.id).await?;
            } else {
                repo::replace_unverified_profile(
                    &mut *tx,
                    user.id,
                    &display_name,
                    &password_hash,
                    timezone.as_deref(),
                )
                .await?;
                repo::update_personal_workspace_timezone(
                    &mut *tx,
                    user.id,
                    timezone.as_deref().unwrap_or("UTC"),
                )
                .await?;
                let next = match next {
                    Some(next) => Some(next),
                    None => repo::latest_verification_next(&mut *tx, user.id).await?,
                };
                start_verification(&mut tx, user.id, &password_hash, next.as_deref()).await?;
            }
        }
    }
    tx.commit().await?;
    Ok(())
}

/// Guarda un enlace pendiente ligado a `password_hash`. El token real se genera
/// al enviar el correo; hasta entonces la fila lleva el hash de uno que nadie
/// conoce.
async fn insert_pending_verification(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    password_hash: &str,
    next: Option<&str>,
) -> Result<Uuid, AppError> {
    let id = new_id();
    repo::insert_verification(
        &mut **tx,
        id,
        user_id,
        &hash_token(&new_verification_token()),
        password_hash,
        next,
        Utc::now() + Duration::hours(VERIFICATION_TTL_HOURS),
    )
    .await?;
    Ok(id)
}

/// Enlace pendiente y su envío en la misma transacción (outbox).
async fn start_verification(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    password_hash: &str,
    next: Option<&str>,
) -> Result<(), AppError> {
    let id = insert_pending_verification(tx, user_id, password_hash, next).await?;
    jobs::enqueue(
        &mut **tx,
        NewJob {
            kind: SEND_VERIFICATION_JOB,
            payload: serde_json::json!({ "verification_id": id }),
            run_at: Utc::now(),
            dedupe_key: None,
        },
    )
    .await?;
    Ok(())
}

async fn enqueue_registration_notice(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
) -> Result<(), AppError> {
    let dedupe_key = format!("{SEND_REGISTRATION_NOTICE_JOB}:{user_id}");
    jobs::enqueue(
        &mut **tx,
        NewJob {
            kind: SEND_REGISTRATION_NOTICE_JOB,
            payload: serde_json::json!({ "user_id": user_id }),
            run_at: Utc::now(),
            dedupe_key: Some(&dedupe_key),
        },
    )
    .await?;
    Ok(())
}

/// Pide otro enlace de verificación. La petición solo encola el trabajo, así que
/// hace lo mismo (y tarda lo mismo) exista o no la cuenta; el worker decide si
/// hay algo que enviar.
pub async fn resend_verification(db: &PgPool, email_raw: &str) -> Result<(), AppError> {
    let email = normalize_email(email_raw)?;
    let dedupe_key = format!("{RESEND_VERIFICATION_JOB}:{email}");
    jobs::enqueue(
        db,
        NewJob {
            kind: RESEND_VERIFICATION_JOB,
            payload: serde_json::json!({ "email": email }),
            run_at: Utc::now(),
            dedupe_key: Some(&dedupe_key),
        },
    )
    .await?;
    Ok(())
}

/// Crea un enlace nuevo para un usuario sin verificar, con su contraseña actual y
/// la ruta `next` del enlace anterior. `None` si no hay nada que reenviar.
pub async fn reissue_verification(db: &PgPool, email: &str) -> Result<Option<Uuid>, AppError> {
    let mut tx = db.begin().await?;
    let Some(user) = repo::lock_user_by_email(&mut *tx, email).await? else {
        return Ok(None);
    };
    let (None, Some(password_hash)) = (user.email_verified_at, user.password_hash) else {
        return Ok(None);
    };
    let next = repo::latest_verification_next(&mut *tx, user.id).await?;
    let id = insert_pending_verification(&mut tx, user.id, &password_hash, next.as_deref()).await?;
    tx.commit().await?;
    Ok(Some(id))
}

/// Tipo del job que envía un enlace de verificación (`identity::jobs`).
pub const SEND_VERIFICATION_JOB: &str = "identity.send_verification";
/// Tipo del job que atiende `POST /auth/resend-verification`.
pub const RESEND_VERIFICATION_JOB: &str = "identity.resend_verification";
/// Tipo del job que avisa de un intento de registro sobre una cuenta existente.
pub const SEND_REGISTRATION_NOTICE_JOB: &str = "identity.send_registration_notice";

/// Prepara el correo de un enlace pendiente: genera un token nuevo, guarda solo
/// su hash y devuelve el correo. `None` si ya no hay nada que enviar (usado,
/// vencido o cuenta ya verificada).
pub async fn prepare_verification_email(
    db: &PgPool,
    verification_id: Uuid,
    app_base_url: &str,
    now: DateTime<Utc>,
) -> Result<Option<OutgoingEmail>, AppError> {
    let Some(row) = repo::find_verification_for_email(db, verification_id, now).await? else {
        return Ok(None);
    };
    let token = new_verification_token();
    if repo::set_verification_token_hash(db, verification_id, &hash_token(&token)).await? == 0 {
        return Ok(None);
    }

    let mut url = format!("{app_base_url}/verificar?token={token}");
    if let Some(next) = &row.next_path {
        url.push_str("&next=");
        url.push_str(&encode_query_value(next));
    }
    Ok(Some(verification_email(&row.email, &url, row.expires_at)))
}

/// Prepara el aviso al dueño de una cuenta de que intentaron registrarla otra vez.
pub async fn prepare_registration_notice(
    db: &PgPool,
    user_id: Uuid,
    app_base_url: &str,
) -> Result<Option<OutgoingEmail>, AppError> {
    Ok(repo::find_user(db, user_id)
        .await?
        .map(|user| registration_notice_email(&user.email, &format!("{app_base_url}/entrar"))))
}

/// Texto del correo de verificación. No incluye el nombre que se escribió en el
/// registro: es texto de quien hace la petición, no del dueño del buzón.
pub fn verification_email(to: &str, verify_url: &str, expires_at: DateTime<Utc>) -> OutgoingEmail {
    OutgoingEmail {
        to: to.to_owned(),
        subject: "Confirma tu correo en Speed-Breaker".to_owned(),
        text_body: format!(
            "Hola:\n\n\
             Para terminar de crear tu cuenta en Speed-Breaker, abre este enlace y confirma tu correo:\n\
             {verify_url}\n\n\
             El enlace caduca el {expires} (UTC) y solo sirve una vez. Si no creaste esta cuenta, no lo abras: \
             sin confirmar, nadie puede entrar con tu dirección.\n",
            expires = expires_at.format("%Y-%m-%d %H:%M"),
        ),
    }
}

/// Texto del aviso de intento de registro sobre una cuenta existente.
pub fn registration_notice_email(to: &str, login_url: &str) -> OutgoingEmail {
    OutgoingEmail {
        to: to.to_owned(),
        subject: "Intentaron crear una cuenta con tu correo".to_owned(),
        text_body: format!(
            "Hola:\n\n\
             Alguien intentó crear una cuenta en Speed-Breaker con esta dirección, que ya tiene una. \
             No cambiamos nada.\n\n\
             Si fuiste tú, entra aquí:\n\
             {login_url}\n\n\
             Si no fuiste tú, puedes ignorar este mensaje.\n"
        ),
    }
}

/// Confirma el email con el token del correo e inicia sesión. El token es de un
/// solo uso; uno desconocido, vencido o ya usado da el mismo error.
pub async fn verify_email(
    db: &PgPool,
    auth: &AuthConfig,
    token: &str,
) -> Result<AuthOutcome, AppError> {
    let hash = hash_token(token);
    let now = Utc::now();
    let invalid = || AppError::VerificationTokenInvalid;

    let mut tx = db.begin().await?;
    let user_id = repo::find_verification_user(&mut *tx, &hash, now)
        .await?
        .ok_or_else(invalid)?;
    // Primero el usuario y después el enlace, el mismo orden en todas las rutas:
    // dos confirmaciones simultáneas se serializan aquí sin interbloquearse.
    if !repo::lock_unverified_user(&mut *tx, user_id).await? {
        return Err(invalid());
    }
    let password_hash = repo::consume_verification(&mut *tx, &hash)
        .await?
        .ok_or_else(invalid)?;
    repo::mark_email_verified(&mut *tx, user_id, Some(&password_hash), now).await?;
    repo::delete_user_verifications(&mut *tx, user_id).await?;

    let tokens = open_session(&mut *tx, auth, user_id).await?;
    let user = repo::find_user(&mut *tx, user_id)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;

    Ok(AuthOutcome {
        user: user_view(user),
        tokens,
    })
}

// ----------------------------------------------------------- autenticación

/// Inicia sesión con email y contraseña. Un email inexistente y una contraseña
/// incorrecta responden igual y tardan lo mismo. Con la contraseña correcta de
/// una cuenta sin confirmar responde `EmailNotVerified`: solo lo ve quien ya la
/// conoce.
pub async fn login(
    db: &PgPool,
    auth: &AuthConfig,
    email_raw: &str,
    password: &str,
) -> Result<AuthOutcome, AppError> {
    // Un email mal formado nunca existe: se responde igual que una credencial incorrecta.
    let email = normalize_email(email_raw).map_err(|_| AppError::Unauthenticated)?;
    let user = repo::find_user_by_email(db, &email).await?;

    let stored = user
        .as_ref()
        .and_then(|u| u.password_hash.clone())
        .unwrap_or_else(|| dummy_hash().to_owned());
    let password_ok = verify_password_blocking(password.to_owned(), stored).await;

    let user = match user {
        Some(row) if row.password_hash.is_some() && password_ok => row,
        _ => return Err(AppError::Unauthenticated),
    };
    if user.email_verified_at.is_none() {
        return Err(AppError::EmailNotVerified);
    }

    let tokens = open_session(db, auth, user.id).await?;
    Ok(AuthOutcome {
        user: user_view(user),
        tokens,
    })
}

/// Rota el refresh token. Un token ya rotado indica reuso (posible robo): se
/// revoca toda la familia y el cliente debe volver a autenticarse.
pub async fn refresh(
    db: &PgPool,
    auth: &AuthConfig,
    refresh_token: &str,
) -> Result<TokenPair, AppError> {
    let hash = hash_token(refresh_token);
    let mut tx = db.begin().await?;

    if let Some(session) = repo::rotate_session(&mut *tx, &hash).await? {
        let tokens =
            open_session_in_family(&mut *tx, auth, session.user_id, session.family_id).await?;
        tx.commit().await?;
        return Ok(tokens);
    }

    if let Some(existing) = repo::find_session_by_hash(&mut *tx, &hash)
        .await?
        .filter(|session| session.rotated_at.is_some())
    {
        repo::revoke_family(&mut *tx, existing.family_id).await?;
    }
    tx.commit().await?;
    Err(AppError::Unauthenticated)
}

/// Revoca la sesión asociada al refresh token. Idempotente: no revela si existía.
pub async fn logout(db: &PgPool, refresh_token: &str) -> Result<(), AppError> {
    repo::revoke_session_by_hash(db, &hash_token(refresh_token)).await?;
    Ok(())
}

/// `true` si la sesión del access token sigue viva. Permite invalidar tokens al cerrar sesión.
pub async fn session_is_active(
    db: &PgPool,
    user_id: Uuid,
    session_id: Uuid,
) -> Result<bool, AppError> {
    Ok(repo::session_is_active(db, session_id, user_id).await?)
}

// ------------------------------------------------------------- Google OAuth

#[derive(Debug, Clone)]
/// Identidad verificada devuelta por Google.
pub struct GoogleIdentity {
    /// Identificador estable del usuario en Google (`sub`).
    pub subject: String,
    /// Email de la cuenta de Google.
    pub email: String,
    /// `true` si Google verificó el email.
    pub email_verified: bool,
    /// Nombre de la cuenta, si lo hay.
    pub name: Option<String>,
}

/// Inicia o enlaza sesión con una identidad de Google aplicando la regla de
/// `decide_google_link`. Nunca enlaza por un email no verificado.
pub async fn sign_in_with_google(
    db: &PgPool,
    auth: &AuthConfig,
    identity: GoogleIdentity,
) -> Result<AuthOutcome, AppError> {
    let email = normalize_email(&identity.email)?;
    let mut tx = db.begin().await?;

    let identity_user = repo::find_identity_user(&mut *tx, "google", &identity.subject).await?;
    let email_user = repo::lock_user_by_email(&mut *tx, &email).await?;

    let user_id = match decide_google_link(
        identity_user.is_some(),
        email_user.is_some(),
        identity.email_verified,
    ) {
        GoogleLink::SignIn => identity_user.ok_or(AppError::Unauthenticated)?,
        GoogleLink::RejectUnverifiedEmail => {
            return Err(AppError::Forbidden);
        }
        GoogleLink::LinkExistingUser => {
            let user = email_user.ok_or(AppError::Unauthenticated)?;
            if user.email_verified_at.is_none() {
                // Nadie probó que esa cuenta fuera del dueño del correo: pierde la
                // contraseña, el nombre y los enlaces pendientes de quien la creó.
                let display_name = google_display_name(identity.name.as_deref(), &email);
                repo::mark_email_verified(&mut *tx, user.id, None, Utc::now()).await?;
                repo::delete_user_verifications(&mut *tx, user.id).await?;
                repo::update_user(&mut *tx, user.id, Some(&display_name), None).await?;
            }
            repo::insert_identity(
                &mut *tx,
                new_id(),
                user.id,
                "google",
                &identity.subject,
                &email,
            )
            .await?;
            user.id
        }
        GoogleLink::CreateUser => {
            let display_name = google_display_name(identity.name.as_deref(), &email);
            let user_id = create_user_with_personal_workspace(
                &mut tx,
                &email,
                &display_name,
                None,
                None,
                Some(Utc::now()),
            )
            .await?
            .ok_or_else(|| AppError::Conflict {
                message: "sign-in raced with a registration; try again".to_owned(),
            })?;
            repo::insert_identity(
                &mut *tx,
                new_id(),
                user_id,
                "google",
                &identity.subject,
                &email,
            )
            .await?;
            user_id
        }
    };

    let tokens = open_session(&mut *tx, auth, user_id).await?;
    let user = repo::find_user(&mut *tx, user_id)
        .await?
        .ok_or(AppError::Unauthenticated)?;
    tx.commit().await?;

    Ok(AuthOutcome {
        user: user_view(user),
        tokens,
    })
}

fn google_display_name(name: Option<&str>, email: &str) -> String {
    let candidate = name
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| email.split('@').next().unwrap_or("usuario").to_owned());
    candidate.chars().take(DISPLAY_NAME_MAX).collect()
}

// ------------------------------------------------------------------ usuario

/// Perfil del usuario autenticado.
pub async fn get_me(db: &PgPool, user_id: Uuid) -> Result<UserView, AppError> {
    let user = repo::find_user(db, user_id)
        .await?
        .ok_or(AppError::Unauthenticated)?;
    Ok(user_view(user))
}

/// Actualiza el nombre visible y la zona horaria del usuario. Su workspace
/// personal sigue la zona nueva; los compartidos conservan la suya.
pub async fn update_me(
    db: &PgPool,
    user_id: Uuid,
    display_name: Option<&str>,
    timezone: Option<&str>,
) -> Result<UserView, AppError> {
    let display_name = display_name.map(validate_display_name).transpose()?;
    let timezone = timezone.map(validate_timezone).transpose()?;
    let mut tx = db.begin().await?;
    let user = repo::update_user(
        &mut *tx,
        user_id,
        display_name.as_deref(),
        timezone.as_deref(),
    )
    .await?
    .ok_or(AppError::Unauthenticated)?;
    if let Some(timezone) = &timezone {
        repo::update_personal_workspace_timezone(&mut *tx, user_id, timezone).await?;
    }
    tx.commit().await?;
    Ok(user_view(user))
}

// --------------------------------------------------------------- workspaces

/// Página de workspaces del usuario, con su rol en cada uno.
pub async fn list_workspaces(
    db: &PgPool,
    user_id: Uuid,
    page: &PageRequest,
) -> Result<Page<WorkspaceView>, AppError> {
    let rows = repo::list_user_workspaces(db, user_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .into_iter()
        .map(|row| {
            Ok(WorkspaceView {
                id: row.id,
                name: row.name,
                kind: row.kind,
                timezone: row.timezone,
                working_currencies: row.working_currencies,
                role: Some(parse_role(&row.role)?),
                created_at: row.created_at,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(Page { data, next_cursor })
}

/// Crea un workspace compartido con el usuario como owner y su zona horaria.
pub async fn create_shared_workspace(
    db: &PgPool,
    user_id: Uuid,
    name_raw: &str,
) -> Result<WorkspaceView, AppError> {
    let name = validate_workspace_name(name_raw)?;
    let workspace_id = new_id();
    let mut tx = db.begin().await?;
    repo::insert_workspace(&mut *tx, workspace_id, &name, "shared", user_id).await?;
    repo::insert_member(&mut *tx, workspace_id, user_id, Role::Owner.as_str()).await?;
    let row = repo::find_workspace(&mut *tx, workspace_id)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(workspace_view(row, Role::Owner))
}

/// Detalle de un workspace para un miembro con el rol dado.
pub async fn get_workspace(
    db: &PgPool,
    workspace_id: Uuid,
    role: Role,
) -> Result<WorkspaceView, AppError> {
    let row = repo::find_workspace(db, workspace_id)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(workspace_view(row, role))
}

/// Divisas de trabajo que admite como máximo un workspace.
pub const WORKING_CURRENCIES_MAX: usize = 20;

/// Sin repetidos, conservando el orden, y solo códigos que Finance muestra a
/// este workspace (catálogo global o divisas propias).
async fn validate_working_currencies(
    db: &PgPool,
    workspace_id: Uuid,
    raw: &[String],
) -> Result<Vec<String>, AppError> {
    let invalid = |message: &str| AppError::invalid_field("working_currencies", message);
    let mut codes: Vec<String> = Vec::new();
    for code in raw {
        let code = CurrencyCode::new(code).map_err(|_| invalid("invalid currency code"))?;
        if !codes.iter().any(|known| known == code.as_str()) {
            codes.push(String::from(code));
        }
        if codes.len() > WORKING_CURRENCIES_MAX {
            return Err(invalid("at most 20 currencies"));
        }
    }
    let visible = finance::currency_scales(db, workspace_id, &codes).await?;
    if codes.iter().any(|code| !visible.contains_key(code)) {
        return Err(invalid("unknown currency in this workspace"));
    }
    Ok(codes)
}

/// Cambia el nombre, la zona horaria IANA y/o las divisas de trabajo de un
/// workspace; un campo ausente no cambia. El handler exige rol admin o superior.
pub async fn update_workspace(
    db: &PgPool,
    workspace_id: Uuid,
    role: Role,
    name_raw: Option<&str>,
    timezone_raw: Option<&str>,
    working_currencies_raw: Option<&[String]>,
) -> Result<WorkspaceView, AppError> {
    let name = name_raw.map(validate_workspace_name).transpose()?;
    let timezone = timezone_raw.map(validate_timezone).transpose()?;
    let working_currencies = match working_currencies_raw {
        Some(raw) => Some(validate_working_currencies(db, workspace_id, raw).await?),
        None => None,
    };
    let row = repo::update_workspace(
        db,
        workspace_id,
        name.as_deref(),
        timezone.as_deref(),
        working_currencies.as_deref(),
    )
    .await?
    .ok_or(AppError::NotFound)?;
    Ok(workspace_view(row, role))
}

/// Fachada: zona horaria del workspace, con la que otros módulos cortan los días
/// de sus informes (ADR 0012). `NotFound` si el workspace no existe.
pub async fn workspace_timezone(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
) -> Result<Tz, AppError> {
    let raw = repo::workspace_timezone(exec, workspace_id)
        .await?
        .ok_or(AppError::NotFound)?;
    parse_timezone(&raw).ok_or_else(|| {
        AppError::internal(std::io::Error::other(format!(
            "workspace {workspace_id} has an unknown time zone: {raw}"
        )))
    })
}

// -------------------------------------------------------------- preferencias

/// Horas de capacidad diaria que admite una preferencia.
pub const DAILY_CAPACITY_HOURS: std::ops::RangeInclusive<u8> = 1..=16;

/// Pasos de la guía de inicio que un miembro puede dar por hechos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OnboardingStep {
    /// Confirmó la zona horaria del workspace.
    Timezone,
    /// Eligió las divisas de trabajo.
    Currencies,
    /// Creó su primer proyecto.
    Project,
    /// Arrancó el temporizador.
    Timer,
    /// Abrió una cuenta o decidió no hacerlo todavía.
    Account,
}

impl OnboardingStep {
    fn as_str(self) -> &'static str {
        match self {
            Self::Timezone => "timezone",
            Self::Currencies => "currencies",
            Self::Project => "project",
            Self::Timer => "timer",
            Self::Account => "account",
        }
    }

    fn parse(raw: &str) -> Option<Self> {
        [
            Self::Timezone,
            Self::Currencies,
            Self::Project,
            Self::Timer,
            Self::Account,
        ]
        .into_iter()
        .find(|step| step.as_str() == raw)
    }
}

/// Progreso de la guía de inicio de un miembro.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct OnboardingPreferences {
    /// `true` si cerró o terminó la guía.
    pub dismissed: bool,
    /// Pasos que dio por hechos, sin repetidos.
    pub completed_steps: Vec<OnboardingStep>,
}

/// Preferencias de un miembro en un workspace. `PUT` las reemplaza enteras.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct MemberPreferences {
    /// Horas disponibles al día (1 a 16); `null` si no las ha elegido, y
    /// entonces el cliente usa 8.
    #[serde(deserialize_with = "Option::deserialize")]
    #[schema(required, minimum = 1, maximum = 16)]
    pub daily_capacity_hours: Option<u8>,
    /// Guía de inicio.
    pub onboarding: OnboardingPreferences,
}

fn preferences_view(row: repo::PreferencesRow) -> Result<MemberPreferences, AppError> {
    let completed_steps = row
        .onboarding_completed_steps
        .iter()
        .map(|raw| {
            OnboardingStep::parse(raw).ok_or_else(|| {
                AppError::internal(std::io::Error::other(format!(
                    "unknown onboarding step: {raw}"
                )))
            })
        })
        .collect::<Result<_, _>>()?;
    Ok(MemberPreferences {
        daily_capacity_hours: row
            .daily_capacity_hours
            .map(|hours| u8::try_from(hours).map_err(AppError::internal))
            .transpose()?,
        onboarding: OnboardingPreferences {
            dismissed: row.onboarding_dismissed,
            completed_steps,
        },
    })
}

/// Preferencias del miembro; las vacías si nunca guardó ninguna.
pub async fn get_preferences(
    db: &PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<MemberPreferences, AppError> {
    repo::find_preferences(db, workspace_id, user_id)
        .await?
        .map(preferences_view)
        .unwrap_or_else(|| Ok(MemberPreferences::default()))
}

/// Reemplaza las preferencias del miembro. Cada miembro solo toca las suyas,
/// sea cual sea su rol.
pub async fn save_preferences(
    db: &PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
    input: MemberPreferences,
) -> Result<MemberPreferences, AppError> {
    if let Some(hours) = input.daily_capacity_hours
        && !DAILY_CAPACITY_HOURS.contains(&hours)
    {
        return Err(AppError::invalid_field(
            "daily_capacity_hours",
            "must be between 1 and 16",
        ));
    }
    let mut steps = input.onboarding.completed_steps;
    steps.sort_unstable();
    steps.dedup();
    let steps: Vec<&str> = steps.into_iter().map(OnboardingStep::as_str).collect();
    let row = repo::upsert_preferences(
        db,
        workspace_id,
        user_id,
        input.daily_capacity_hours.map(i16::from),
        input.onboarding.dismissed,
        &steps,
    )
    .await
    .map_err(
        |err| match err.as_database_error().and_then(|db| db.code()) {
            // Dejó de ser miembro entre la autorización y la escritura.
            Some(code) if code == "23503" => AppError::NotFound,
            _ => AppError::from(err),
        },
    )?;
    preferences_view(row)
}

// ------------------------------------------------------------------ miembros

/// Página de miembros de un workspace.
pub async fn list_members(
    db: &PgPool,
    workspace_id: Uuid,
    page: &PageRequest,
) -> Result<Page<MemberView>, AppError> {
    let rows = repo::list_members(db, workspace_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.joined_at,
        id: row.user_id,
    });
    let data = rows
        .into_iter()
        .map(|row| {
            Ok(MemberView {
                user_id: row.user_id,
                email: row.email,
                display_name: row.display_name,
                role: parse_role(&row.role)?,
                joined_at: row.joined_at,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(Page { data, next_cursor })
}

/// `true` si `user_id` es miembro de `workspace_id`, con cualquier rol. Fachada de
/// solo lectura para otros módulos (por ejemplo, validar el responsable de una tarea).
pub async fn is_member(db: &PgPool, workspace_id: Uuid, user_id: Uuid) -> Result<bool, AppError> {
    Ok(repo::membership_role(db, workspace_id, user_id)
        .await?
        .is_some())
}

/// Fachada: rol de `user_id` en el workspace, o `None` si no es miembro.
pub async fn member_role(
    db: &PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<Option<Role>, AppError> {
    repo::membership_role(db, workspace_id, user_id)
        .await?
        .map(|raw| parse_role(&raw))
        .transpose()
}

/// Rol actual de un miembro objetivo. Un objetivo que no es miembro es `NotFound`.
async fn target_role(db: &PgPool, workspace_id: Uuid, target: Uuid) -> Result<Role, AppError> {
    let raw = repo::membership_role(db, workspace_id, target)
        .await?
        .ok_or(AppError::NotFound)?;
    parse_role(&raw)
}

/// Reglas de jerarquía: nadie modifica a un owner, nadie toca a alguien por encima
/// de su propio rol y nadie concede un rol superior al suyo.
pub async fn change_member_role(
    db: &PgPool,
    actor_role: Role,
    workspace_id: Uuid,
    target: Uuid,
    new_role: Role,
) -> Result<(), AppError> {
    let new_role = assignable(new_role)?;
    let current = target_role(db, workspace_id, target).await?;
    if current == Role::Owner || current > actor_role || new_role > actor_role {
        return Err(AppError::Forbidden);
    }
    if repo::update_member_role(db, workspace_id, target, new_role.as_str()).await? == 0 {
        // Entre la comprobación y la escritura salió o pasó a ser owner.
        target_role(db, workspace_id, target).await?;
        return Err(AppError::Forbidden);
    }
    Ok(())
}

/// Traspasa la propiedad de un workspace compartido: `new_owner` pasa a `owner`
/// y quien lo era, a `admin` (y ya puede salir si quiere).
///
/// - Solo el owner (403).
/// - Un workspace personal no se traspasa (409).
/// - `new_owner` debe ser otro miembro (422 en `user_id`).
pub async fn transfer_ownership(
    db: &PgPool,
    workspace_id: Uuid,
    owner: Uuid,
    new_owner: Uuid,
) -> Result<WorkspaceView, AppError> {
    let invalid = |message: &str| AppError::invalid_field("user_id", message);
    let mut tx = db.begin().await?;
    let workspace = repo::find_workspace(&mut *tx, workspace_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if workspace.kind == "personal" {
        return Err(AppError::Conflict {
            message: "a personal workspace cannot be transferred".to_owned(),
        });
    }
    // Con las filas bloqueadas se vuelve a comprobar quién es el owner: otro
    // traspaso simultáneo puede haberlo cambiado.
    let roles = repo::lock_member_roles(&mut *tx, workspace_id, &[owner, new_owner]).await?;
    let role_of = |user: Uuid| {
        roles
            .iter()
            .find(|(id, _)| *id == user)
            .map(|(_, role)| role.as_str())
    };
    if role_of(owner) != Some(Role::Owner.as_str()) {
        return Err(AppError::Forbidden);
    }
    if new_owner == owner {
        return Err(invalid("is already the owner"));
    }
    if role_of(new_owner).is_none() {
        return Err(invalid("must be a member of the workspace"));
    }
    // En este orden: nunca hay dos owners (índice único parcial).
    repo::set_transferred_role(&mut *tx, workspace_id, owner, Role::Admin.as_str()).await?;
    repo::set_transferred_role(&mut *tx, workspace_id, new_owner, Role::Owner.as_str()).await?;
    tx.commit().await?;
    Ok(workspace_view(workspace, Role::Admin))
}

/// Quita a un miembro, o saca del workspace a quien lo pide si `target` es él mismo
/// (`actor_user`). Salir no exige rol; quitar a otro exige admin. Nadie quita a un
/// owner (tampoco sale: el workspace se quedaría sin dueño) ni a alguien con un rol
/// superior al suyo.
pub async fn remove_member(
    db: &PgPool,
    actor_role: Role,
    actor_user: Option<Uuid>,
    workspace_id: Uuid,
    target: Uuid,
) -> Result<(), AppError> {
    let leaving = actor_user == Some(target);
    if !leaving && !actor_role.satisfies(Role::Admin) {
        return Err(AppError::Forbidden);
    }
    let current = target_role(db, workspace_id, target).await?;
    if current == Role::Owner || current > actor_role {
        return Err(AppError::Forbidden);
    }
    if repo::delete_member(db, workspace_id, target).await? == 0 {
        target_role(db, workspace_id, target).await?;
        return Err(AppError::Forbidden);
    }
    Ok(())
}

// --------------------------------------------------------------- invitaciones

fn invitation_status(row: &repo::InvitationRow, now: DateTime<Utc>) -> &'static str {
    if row.accepted_at.is_some() {
        "accepted"
    } else if row.revoked_at.is_some() {
        "revoked"
    } else if row.expires_at <= now {
        "expired"
    } else {
        "pending"
    }
}

fn invitation_view(
    row: &repo::InvitationRow,
    now: DateTime<Utc>,
) -> Result<InvitationView, AppError> {
    Ok(InvitationView {
        id: row.id,
        email: row.email.clone(),
        role: parse_role(&row.role)?,
        status: invitation_status(row, now),
        expires_at: row.expires_at,
        created_at: row.created_at,
    })
}

/// Crea una invitación y encola su correo en la misma transacción (outbox).
pub async fn create_invitation(
    db: &PgPool,
    actor_role: Role,
    workspace_id: Uuid,
    invited_by: Uuid,
    email_raw: &str,
    role: Role,
) -> Result<InvitationView, AppError> {
    let email = normalize_email(email_raw)?;
    let role = assignable(role)?;
    if role > actor_role {
        return Err(AppError::Forbidden);
    }

    let id = new_id();
    let expires_at = Utc::now() + Duration::days(INVITATION_TTL_DAYS);
    // El token real se genera al enviar el correo. Hasta entonces la fila lleva el
    // hash de un token aleatorio que nadie conoce, así que no se puede aceptar.
    let placeholder_hash = hash_token(&new_invitation_token());

    let mut tx = db.begin().await?;
    repo::insert_invitation(
        &mut *tx,
        id,
        workspace_id,
        &email,
        role.as_str(),
        &placeholder_hash,
        invited_by,
        expires_at,
    )
    .await?;
    // Outbox transaccional: el envío solo existe si la invitación se confirmó.
    jobs::enqueue(
        &mut *tx,
        NewJob {
            kind: SEND_INVITATION_JOB,
            payload: serde_json::json!({ "invitation_id": id }),
            run_at: Utc::now(),
            dedupe_key: None,
        },
    )
    .await?;
    let row = repo::find_invitation(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;

    invitation_view(&row, Utc::now())
}

/// Tipo del job que envía el correo de una invitación. Lo procesa
/// `identity::jobs::send_invitation_handler`.
pub const SEND_INVITATION_JOB: &str = "identity.send_invitation";

/// Prepara el correo de una invitación pendiente: genera un token nuevo, guarda
/// solo su hash y devuelve el correo con el enlace. `None` si la invitación ya
/// no está pendiente (aceptada, revocada o vencida) y no hay nada que enviar.
pub async fn prepare_invitation_email(
    db: &PgPool,
    invitation_id: Uuid,
    app_base_url: &str,
    now: DateTime<Utc>,
) -> Result<Option<OutgoingEmail>, AppError> {
    let Some(row) = repo::find_invitation_for_email(db, invitation_id).await? else {
        return Ok(None);
    };
    if row.accepted_at.is_some() || row.revoked_at.is_some() || row.expires_at <= now {
        return Ok(None);
    }

    let token = new_invitation_token();
    if repo::set_invitation_token_hash(db, row.id, &hash_token(&token)).await? == 0 {
        return Ok(None);
    }

    let role = parse_role(&row.role)?;
    Ok(Some(invitation_email(
        &row.email,
        &row.inviter_name,
        &row.workspace_name,
        role,
        &format!("{app_base_url}/invitations/accept?token={token}"),
        row.expires_at,
    )))
}

/// Texto del correo de invitación.
pub fn invitation_email(
    to: &str,
    inviter_name: &str,
    workspace_name: &str,
    role: Role,
    accept_url: &str,
    expires_at: DateTime<Utc>,
) -> OutgoingEmail {
    OutgoingEmail {
        to: to.to_owned(),
        subject: format!("{inviter_name} te invitó a «{workspace_name}» en Speed-Breaker"),
        text_body: format!(
            "Hola:\n\n\
             {inviter_name} te invitó al workspace «{workspace_name}» en Speed-Breaker con el rol {role}.\n\n\
             Para aceptar, inicia sesión con esta dirección de correo y abre este enlace:\n\
             {accept_url}\n\n\
             La invitación caduca el {expires} (UTC). Si no esperabas este correo, puedes ignorarlo.\n",
            role = role.as_str(),
            expires = expires_at.format("%Y-%m-%d %H:%M"),
        ),
    }
}

/// Página de invitaciones de un workspace, con su estado.
pub async fn list_invitations(
    db: &PgPool,
    workspace_id: Uuid,
    page: &PageRequest,
) -> Result<Page<InvitationView>, AppError> {
    let now = Utc::now();
    let rows = repo::list_invitations(db, workspace_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .iter()
        .map(|row| invitation_view(row, now))
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(Page { data, next_cursor })
}

/// Revoca una invitación pendiente.
pub async fn revoke_invitation(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    match repo::revoke_invitation(db, workspace_id, id).await? {
        0 => Err(AppError::NotFound),
        _ => Ok(()),
    }
}

/// Acepta una invitación. Solo la acepta el usuario cuyo email coincide con el invitado.
pub async fn accept_invitation(
    db: &PgPool,
    user_id: Uuid,
    token: &str,
) -> Result<WorkspaceView, AppError> {
    let user = repo::find_user(db, user_id)
        .await?
        .ok_or(AppError::Unauthenticated)?;
    let invitation = repo::find_invitation_by_hash(db, &hash_token(token))
        .await?
        .ok_or(AppError::NotFound)?;

    if invitation.email != user.email {
        return Err(AppError::Forbidden);
    }
    let role = parse_role(&invitation.role)?;

    let mut tx = db.begin().await?;
    // Marcar primero: si dos aceptaciones compiten, solo una afecta una fila.
    if repo::mark_invitation_accepted(&mut *tx, invitation.id).await? == 0 {
        return Err(AppError::Conflict {
            message: "invitation is no longer valid".to_owned(),
        });
    }
    repo::insert_member(&mut *tx, invitation.workspace_id, user_id, role.as_str())
        .await
        .map_err(|err| unique_conflict(err, "you are already a member of this workspace"))?;
    let row = repo::find_workspace(&mut *tx, invitation.workspace_id)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;

    Ok(workspace_view(row, role))
}

// ------------------------------------------------------------------ API keys

fn api_key_view(row: repo::ApiKeyRow) -> Result<ApiKeyView, AppError> {
    Ok(ApiKeyView {
        id: row.id,
        name: row.name,
        role: parse_role(&row.role)?,
        prefix: row.lookup_prefix,
        created_at: row.created_at,
        last_used_at: row.last_used_at,
        revoked_at: row.revoked_at,
    })
}

/// Crea una API key. Su rol nunca supera el de quien la crea.
pub async fn create_api_key(
    db: &PgPool,
    actor_role: Role,
    workspace_id: Uuid,
    created_by: Uuid,
    name_raw: &str,
    role: Role,
) -> Result<CreatedApiKey, AppError> {
    let name = validate_api_key_name(name_raw)?;
    let role = assignable(role)?;
    // Una clave nunca puede tener más privilegio que quien la crea.
    if role > actor_role {
        return Err(AppError::Forbidden);
    }

    let key = new_api_key();
    let id = new_id();
    repo::insert_api_key(
        db,
        id,
        workspace_id,
        &name,
        role.as_str(),
        &key.lookup_prefix,
        &key.secret_hash,
        created_by,
    )
    .await?;

    let row = repo::find_api_key_by_prefix(db, &key.lookup_prefix)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(CreatedApiKey {
        key: api_key_view(row)?,
        token: key.token,
    })
}

/// Página de API keys de un workspace.
pub async fn list_api_keys(
    db: &PgPool,
    workspace_id: Uuid,
    page: &PageRequest,
) -> Result<Page<ApiKeyView>, AppError> {
    let rows = repo::list_api_keys(db, workspace_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .into_iter()
        .map(api_key_view)
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(Page { data, next_cursor })
}

/// Revoca una API key; deja de valer en la siguiente petición.
pub async fn revoke_api_key(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    match repo::revoke_api_key(db, workspace_id, id).await? {
        0 => Err(AppError::NotFound),
        _ => Ok(()),
    }
}

// ------------------------------------------------------------------- purga

/// Filas borradas por una pasada de purga.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PurgeReport {
    /// Estados OAuth vencidos.
    pub oauth_states: u64,
    /// Sesiones con el refresh token vencido hace más de
    /// [`EXPIRED_SESSION_RETENTION_DAYS`] días.
    pub sessions: u64,
    /// Enlaces de verificación de email vencidos.
    pub email_verifications: u64,
}

/// Borra datos de autenticación que ya no sirven. `now` es explícito para que
/// las pruebas controlen el tiempo.
pub async fn purge_expired(db: &PgPool, now: DateTime<Utc>) -> Result<PurgeReport, AppError> {
    let oauth_states = repo::purge_expired_oauth_states(db, now).await?;
    let sessions =
        repo::purge_expired_sessions(db, now - Duration::days(EXPIRED_SESSION_RETENTION_DAYS))
            .await?;
    let email_verifications = repo::purge_expired_verifications(db, now).await?;
    Ok(PurgeReport {
        oauth_states,
        sessions,
        email_verifications,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn verification_email_carries_the_link_and_expiry() {
        let expires = Utc.with_ymd_and_hms(2026, 12, 11, 10, 30, 0).unwrap();
        let url = "https://app.example.com/verificar?token=sbv_abc";
        let email = verification_email("bea@example.com", url, expires);
        assert_eq!(email.to, "bea@example.com");
        assert!(email.text_body.contains(url));
        assert!(email.text_body.contains("2026-12-11 10:30"));
    }

    #[test]
    fn registration_notice_points_to_login_without_a_token() {
        let email = registration_notice_email("bea@example.com", "https://app.example.com/entrar");
        assert!(email.text_body.contains("https://app.example.com/entrar"));
        assert!(!email.text_body.contains("token="));
    }

    #[test]
    fn invitation_email_names_the_workspace_role_and_link() {
        let expires = Utc.with_ymd_and_hms(2026, 12, 9, 10, 30, 0).unwrap();
        let email = invitation_email(
            "bea@example.com",
            "Ana",
            "Finanzas casa",
            Role::Editor,
            "https://app.example.com/invitations/accept?token=sbi_abc",
            expires,
        );
        assert_eq!(email.to, "bea@example.com");
        assert!(email.subject.contains("Ana"));
        assert!(email.subject.contains("Finanzas casa"));
        assert!(email.text_body.contains("editor"));
        assert!(
            email
                .text_body
                .contains("https://app.example.com/invitations/accept?token=sbi_abc")
        );
        assert!(email.text_body.contains("2026-12-09 10:30"));
    }
}
