//! Handlers HTTP de identidad. Solo interpretan la petición, invocan un caso de
//! uso y devuelven la respuesta. Ninguna regla de negocio vive aquí.

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    response::Redirect,
    routing::{delete, get, patch, post},
};
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::api::extractors::{ApiJson, ApiPath, ApiQuery, CurrentUser, WorkspaceCtx};
use crate::api::rate_limit::AuthRateLimit;
use crate::api::state::AppState;
use crate::modules::identity::application::{
    self as identity, ApiKeyView, AuthOutcome, CreatedApiKey, InvitationView, MemberPreferences,
    MemberView, Registration, TokenPair, UserView, VerificationSent, WorkspaceView,
};
use crate::modules::identity::domain::Role;
use crate::shared::errors::AppError;
use crate::shared::pagination::{Page, PageQuery};

// ------------------------------------------------------------- peticiones

#[derive(Debug, Deserialize, ToSchema)]
pub struct RegisterRequest {
    pub email: String,
    /// Entre 12 y 128 caracteres.
    pub password: String,
    pub display_name: String,
    /// Zona horaria IANA del usuario y de su workspace personal; `UTC` por defecto.
    pub timezone: Option<String>,
    /// Ruta relativa de la web a la que volver tras confirmar el correo (máximo
    /// 512 caracteres); viaja en el enlace de verificación como `next`.
    pub next: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct VerifyEmailRequest {
    /// Valor del parámetro `token` del enlace de verificación.
    pub token: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ResendVerificationRequest {
    pub email: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct RefreshRequest {
    pub refresh_token: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct GoogleCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    /// Google devuelve `error` si el usuario cancela o la autorización falla.
    pub error: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateMeRequest {
    pub display_name: Option<String>,
    /// Zona horaria IANA, por ejemplo `Europe/Madrid`.
    pub timezone: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct NameRequest {
    pub name: String,
}

/// Cambios de un workspace; un campo ausente no cambia.
#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateWorkspaceRequest {
    /// Nombre nuevo, de 1 a 120 caracteres.
    pub name: Option<String>,
    /// Zona horaria IANA (`America/La_Paz`) con la que se cortan los días de los
    /// informes del workspace.
    pub timezone: Option<String>,
    /// Divisas de trabajo, en orden de preferencia (hasta 20); reemplaza la
    /// lista. Deben ser globales o propias de este workspace.
    pub working_currencies: Option<Vec<String>>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ChangeRoleRequest {
    /// `admin`, `editor` o `viewer`. `owner` no es asignable.
    pub role: Role,
}

/// Traspaso de la propiedad de un workspace.
#[derive(Debug, Deserialize, ToSchema)]
pub struct TransferOwnershipRequest {
    /// Miembro del workspace que pasará a ser owner.
    pub user_id: Uuid,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateInvitationRequest {
    pub email: String,
    pub role: Role,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AcceptInvitationRequest {
    pub token: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateApiKeyRequest {
    pub name: String,
    pub role: Role,
}

#[derive(Debug, Deserialize)]
pub struct MemberPath {
    user_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct IdPath {
    id: Uuid,
}

// --------------------------------------------------------------- auth

/// Crea una cuenta con email y contraseña, pendiente de confirmar el correo.
///
/// Responde siempre lo mismo, exista o no el email: no permite averiguar qué
/// cuentas hay. La sesión se obtiene con `POST /auth/verify-email`.
#[utoipa::path(
    post, path = "/api/v1/auth/register", tag = "identity",
    request_body = RegisterRequest,
    responses(
        (status = 202, description = "Check the email inbox to continue", body = VerificationSent),
        (status = 422, description = "Invalid input"),
        (status = 429, description = "Too many requests; see the Retry-After header"),
        (status = 503, description = "Outgoing mail is not configured")
    )
)]
pub async fn register(
    State(state): State<AppState>,
    _limit: AuthRateLimit,
    ApiJson(body): ApiJson<RegisterRequest>,
) -> Result<(StatusCode, Json<VerificationSent>), AppError> {
    require_mail(&state)?;
    state.rate_limits.check_mail_email(&body.email)?;
    identity::register(
        &state.db,
        Registration {
            email: &body.email,
            password: &body.password,
            display_name: &body.display_name,
            timezone: body.timezone.as_deref(),
            next: body.next.as_deref(),
        },
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(VerificationSent::default())))
}

/// Confirma el email con el token del enlace e inicia sesión. El token es de un
/// solo uso y caduca a las 24 horas.
#[utoipa::path(
    post, path = "/api/v1/auth/verify-email", tag = "identity",
    request_body = VerifyEmailRequest,
    responses(
        (status = 200, description = "Email verified and signed in", body = AuthOutcome),
        (status = 422, description = "VERIFICATION_TOKEN_INVALID: unknown, expired or already used"),
        (status = 429, description = "Too many requests; see the Retry-After header")
    )
)]
pub async fn verify_email(
    State(state): State<AppState>,
    _limit: AuthRateLimit,
    ApiJson(body): ApiJson<VerifyEmailRequest>,
) -> Result<Json<AuthOutcome>, AppError> {
    Ok(Json(
        identity::verify_email(&state.db, &state.auth, &body.token).await?,
    ))
}

/// Envía otro enlace de verificación si la cuenta existe y sigue sin confirmar.
/// La respuesta es siempre la misma.
#[utoipa::path(
    post, path = "/api/v1/auth/resend-verification", tag = "identity",
    request_body = ResendVerificationRequest,
    responses(
        (status = 202, description = "A new link is sent if the account is pending", body = VerificationSent),
        (status = 422, description = "Invalid input"),
        (status = 429, description = "Too many requests; see the Retry-After header"),
        (status = 503, description = "Outgoing mail is not configured")
    )
)]
pub async fn resend_verification(
    State(state): State<AppState>,
    _limit: AuthRateLimit,
    ApiJson(body): ApiJson<ResendVerificationRequest>,
) -> Result<(StatusCode, Json<VerificationSent>), AppError> {
    require_mail(&state)?;
    state.rate_limits.check_mail_email(&body.email)?;
    identity::resend_verification(&state.db, &body.email).await?;
    Ok((StatusCode::ACCEPTED, Json(VerificationSent::default())))
}

/// Sin correo no hay forma de verificar: se rechaza antes de crear nada.
fn require_mail(state: &AppState) -> Result<(), AppError> {
    if state.mailer.is_enabled() {
        Ok(())
    } else {
        Err(AppError::Unavailable { dependency: "mail" })
    }
}

/// Inicia sesión con email y contraseña.
#[utoipa::path(
    post, path = "/api/v1/auth/login", tag = "identity",
    request_body = LoginRequest,
    responses(
        (status = 429, description = "Too many requests; see the Retry-After header"),
        (status = 200, description = "Signed in", body = AuthOutcome),
        (status = 401, description = "Invalid credentials"),
        (status = 403, description = "EMAIL_NOT_VERIFIED: right password, email not confirmed yet")
    )
)]
pub async fn login(
    State(state): State<AppState>,
    _limit: AuthRateLimit,
    ApiJson(body): ApiJson<LoginRequest>,
) -> Result<Json<AuthOutcome>, AppError> {
    state.rate_limits.check_login_email(&body.email)?;
    Ok(Json(
        identity::login(&state.db, &state.auth, &body.email, &body.password).await?,
    ))
}

/// Rota el refresh token. Reutilizar un token ya rotado revoca toda la sesión.
#[utoipa::path(
    post, path = "/api/v1/auth/refresh", tag = "identity",
    request_body = RefreshRequest,
    responses(
        (status = 429, description = "Too many requests; see the Retry-After header"),
        (status = 200, description = "New token pair", body = TokenPair),
        (status = 401, description = "Refresh token invalid, expired or reused")
    )
)]
pub async fn refresh(
    State(state): State<AppState>,
    _limit: AuthRateLimit,
    ApiJson(body): ApiJson<RefreshRequest>,
) -> Result<Json<TokenPair>, AppError> {
    Ok(Json(
        identity::refresh(&state.db, &state.auth, &body.refresh_token).await?,
    ))
}

/// Cierra la sesión asociada al refresh token. Los access tokens de esa sesión dejan de valer.
#[utoipa::path(
    post, path = "/api/v1/auth/logout", tag = "identity",
    request_body = RefreshRequest,
    responses((status = 204, description = "Session closed"))
)]
pub async fn logout(
    State(state): State<AppState>,
    ApiJson(body): ApiJson<RefreshRequest>,
) -> Result<StatusCode, AppError> {
    identity::logout(&state.db, &body.refresh_token).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Redirige a Google para iniciar sesión (OpenID Connect con PKCE).
#[utoipa::path(
    get, path = "/api/v1/auth/google/start", tag = "identity",
    responses(
        (status = 303, description = "Redirect to Google"),
        (status = 503, description = "Google sign-in is not configured or unreachable")
    )
)]
pub async fn google_start(State(state): State<AppState>) -> Result<Redirect, AppError> {
    let google = state.google.as_ref().ok_or(AppError::Unavailable {
        dependency: "google_oauth",
    })?;
    let url = google.start(&state.db).await?;
    Ok(Redirect::to(&url))
}

/// Callback de Google: canjea el código, verifica el id token y abre sesión.
#[utoipa::path(
    get, path = "/api/v1/auth/google/callback", tag = "identity",
    params(
        ("code" = Option<String>, Query, description = "Authorization code from Google"),
        ("state" = Option<String>, Query, description = "State issued by /auth/google/start"),
        ("error" = Option<String>, Query, description = "Error reported by Google")
    ),
    responses(
        (status = 200, description = "Signed in", body = AuthOutcome),
        (status = 401, description = "Invalid, expired or reused state, or failed verification"),
        (status = 403, description = "Google email is not verified"),
        (status = 503, description = "Google sign-in is not configured or unreachable")
    )
)]
pub async fn google_callback(
    State(state): State<AppState>,
    Query(query): Query<GoogleCallbackQuery>,
) -> Result<Json<AuthOutcome>, AppError> {
    if query.error.is_some() {
        return Err(AppError::Unauthenticated);
    }
    let google = state.google.as_ref().ok_or(AppError::Unavailable {
        dependency: "google_oauth",
    })?;
    let (Some(code), Some(oauth_state)) = (query.code, query.state) else {
        return Err(AppError::Unauthenticated);
    };
    let identity_claims = google.finish(&state.db, &code, &oauth_state).await?;
    Ok(Json(
        identity::sign_in_with_google(&state.db, &state.auth, identity_claims).await?,
    ))
}

// -------------------------------------------------------------- usuario

/// Perfil del usuario autenticado.
#[utoipa::path(
    get, path = "/api/v1/users/me", tag = "identity",
    security(("bearer" = [])),
    responses((status = 200, description = "Current user", body = UserView), (status = 401))
)]
pub async fn get_me(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<UserView>, AppError> {
    Ok(Json(identity::get_me(&state.db, user.user_id).await?))
}

/// Actualiza nombre visible y zona horaria.
#[utoipa::path(
    patch, path = "/api/v1/users/me", tag = "identity",
    security(("bearer" = [])),
    request_body = UpdateMeRequest,
    responses((status = 200, body = UserView), (status = 401), (status = 422))
)]
pub async fn update_me(
    State(state): State<AppState>,
    user: CurrentUser,
    ApiJson(body): ApiJson<UpdateMeRequest>,
) -> Result<Json<UserView>, AppError> {
    let view = identity::update_me(
        &state.db,
        user.user_id,
        body.display_name.as_deref(),
        body.timezone.as_deref(),
    )
    .await?;
    Ok(Json(view))
}

// ------------------------------------------------------------ workspaces

/// Workspaces del usuario autenticado, con su rol en cada uno.
#[utoipa::path(
    get, path = "/api/v1/workspaces", tag = "workspaces",
    security(("bearer" = [])),
    params(PageQuery),
    responses((status = 200, body = Page<WorkspaceView>), (status = 401), (status = 422))
)]
pub async fn list_workspaces(
    State(state): State<AppState>,
    user: CurrentUser,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<WorkspaceView>>, AppError> {
    let page = query.parse()?;
    Ok(Json(
        identity::list_workspaces(&state.db, user.user_id, &page).await?,
    ))
}

/// Crea un workspace compartido en el que el usuario es owner. Toma la zona
/// horaria del usuario.
#[utoipa::path(
    post, path = "/api/v1/workspaces", tag = "workspaces",
    security(("bearer" = [])),
    request_body = NameRequest,
    responses((status = 201, body = WorkspaceView), (status = 401), (status = 422))
)]
pub async fn create_workspace(
    State(state): State<AppState>,
    user: CurrentUser,
    ApiJson(body): ApiJson<NameRequest>,
) -> Result<(StatusCode, Json<WorkspaceView>), AppError> {
    let view = identity::create_shared_workspace(&state.db, user.user_id, &body.name).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

/// Detalle de un workspace. Cualquier miembro puede leerlo.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    responses((status = 200, body = WorkspaceView), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn get_workspace(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
) -> Result<Json<WorkspaceView>, AppError> {
    Ok(Json(
        identity::get_workspace(&state.db, ctx.workspace_id, ctx.role).await?,
    ))
}

/// Cambia el nombre, la zona horaria y/o las divisas de trabajo de un
/// workspace. Requiere rol admin o superior. La zona horaria decide cómo se
/// cortan los días de los informes.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = UpdateWorkspaceRequest,
    responses(
        (status = 200, body = WorkspaceView), (status = 401),
        (status = 403, description = "Below admin"), (status = 404),
        (status = 422, description = "Invalid name, unknown IANA time zone or unknown currency")
    )
)]
pub async fn update_workspace(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<UpdateWorkspaceRequest>,
) -> Result<Json<WorkspaceView>, AppError> {
    ctx.require(Role::Admin)?;
    Ok(Json(
        identity::update_workspace(
            &state.db,
            ctx.workspace_id,
            ctx.role,
            body.name.as_deref(),
            body.timezone.as_deref(),
            body.working_currencies.as_deref(),
        )
        .await?,
    ))
}

/// Traspasa la propiedad: `user_id` pasa a `owner` y quien llama, a `admin`.
/// Solo el owner, con su sesión. Los workspaces personales no se traspasan.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/transfer-ownership", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = TransferOwnershipRequest,
    responses(
        (status = 200, body = WorkspaceView, description = "The workspace as seen by the former owner"),
        (status = 401), (status = 403, description = "Not the owner, or an API key"), (status = 404),
        (status = 409, description = "Personal workspaces cannot be transferred"),
        (status = 422, description = "The target is not another member of the workspace")
    )
)]
pub async fn transfer_ownership(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<TransferOwnershipRequest>,
) -> Result<Json<WorkspaceView>, AppError> {
    ctx.require(Role::Owner)?;
    let owner = ctx.require_user()?;
    Ok(Json(
        identity::transfer_ownership(&state.db, ctx.workspace_id, owner, body.user_id).await?,
    ))
}

// --------------------------------------------------------------- miembros

/// Miembros del workspace.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/members", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), PageQuery),
    responses((status = 200, body = Page<MemberView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_members(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<MemberView>>, AppError> {
    let page = query.parse()?;
    Ok(Json(
        identity::list_members(&state.db, ctx.workspace_id, &page).await?,
    ))
}

/// Cambia el rol de un miembro. Admin o superior, sin escalar por encima de su propio rol.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/members/{user_id}", tag = "workspaces",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("user_id" = Uuid, Path, description = "Member user identifier")
    ),
    request_body = ChangeRoleRequest,
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn change_member_role(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<MemberPath>,
    ApiJson(body): ApiJson<ChangeRoleRequest>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Admin)?;
    identity::change_member_role(
        &state.db,
        ctx.role,
        ctx.workspace_id,
        path.user_id,
        body.role,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Quita a un miembro del workspace (admin o superior), o sale de él si `user_id` es
/// el propio usuario (cualquier rol). Los owners no se pueden quitar ni salir.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/members/{user_id}", tag = "workspaces",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("user_id" = Uuid, Path, description = "Member user identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn remove_member(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<MemberPath>,
) -> Result<StatusCode, AppError> {
    let actor_user = ctx.require_user().ok();
    identity::remove_member(
        &state.db,
        ctx.role,
        actor_user,
        ctx.workspace_id,
        path.user_id,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

// ------------------------------------------------------------ preferencias

/// Preferencias propias en este workspace (capacidad diaria y guía de inicio).
/// Cualquier rol; las API keys no tienen preferencias (403).
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/me/preferences", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    responses((status = 200, body = MemberPreferences), (status = 401), (status = 403), (status = 404))
)]
pub async fn get_preferences(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
) -> Result<Json<MemberPreferences>, AppError> {
    ctx.require(Role::Viewer)?;
    let user_id = ctx.require_user()?;
    Ok(Json(
        identity::get_preferences(&state.db, ctx.workspace_id, user_id).await?,
    ))
}

/// Reemplaza las preferencias propias en este workspace. Cualquier rol.
#[utoipa::path(
    put, path = "/api/v1/workspaces/{workspace_id}/me/preferences", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = MemberPreferences,
    responses(
        (status = 200, body = MemberPreferences), (status = 401), (status = 403), (status = 404),
        (status = 422)
    )
)]
pub async fn put_preferences(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<MemberPreferences>,
) -> Result<Json<MemberPreferences>, AppError> {
    ctx.require(Role::Viewer)?;
    let user_id = ctx.require_user()?;
    Ok(Json(
        identity::save_preferences(&state.db, ctx.workspace_id, user_id, body).await?,
    ))
}

// ------------------------------------------------------------ invitaciones

/// Crea una invitación y encola su correo. El token solo viaja por correo:
/// nunca aparece en la respuesta ni se guarda en claro.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/invitations", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = CreateInvitationRequest,
    responses(
        (status = 201, description = "Invitation created; the token is sent by email only", body = InvitationView),
        (status = 401),
        (status = 403),
        (status = 422),
        (status = 503, description = "Outgoing mail is not configured")
    )
)]
pub async fn create_invitation(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<CreateInvitationRequest>,
) -> Result<(StatusCode, Json<InvitationView>), AppError> {
    require_mail(&state)?;
    ctx.require(Role::Admin)?;
    let inviter = ctx.require_user()?;
    let created = identity::create_invitation(
        &state.db,
        ctx.role,
        ctx.workspace_id,
        inviter,
        &body.email,
        body.role,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

/// Invitaciones del workspace y su estado.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/invitations", tag = "workspaces",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), PageQuery),
    responses((status = 200, body = Page<InvitationView>), (status = 401), (status = 403), (status = 422))
)]
pub async fn list_invitations(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<InvitationView>>, AppError> {
    ctx.require(Role::Admin)?;
    let page = query.parse()?;
    Ok(Json(
        identity::list_invitations(&state.db, ctx.workspace_id, &page).await?,
    ))
}

/// Revoca una invitación pendiente.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/invitations/{id}", tag = "workspaces",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Invitation identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn revoke_invitation(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Admin)?;
    identity::revoke_invitation(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Acepta una invitación. Solo puede aceptarla el usuario con el email invitado.
#[utoipa::path(
    post, path = "/api/v1/invitations/accept", tag = "workspaces",
    security(("bearer" = [])),
    request_body = AcceptInvitationRequest,
    responses(
        (status = 429, description = "Too many requests; see the Retry-After header"),
        (status = 200, body = WorkspaceView),
        (status = 401),
        (status = 403, description = "Invitation was sent to a different email"),
        (status = 404),
        (status = 409, description = "Invitation no longer valid or already a member")
    )
)]
pub async fn accept_invitation(
    State(state): State<AppState>,
    _limit: AuthRateLimit,
    user: CurrentUser,
    ApiJson(body): ApiJson<AcceptInvitationRequest>,
) -> Result<Json<WorkspaceView>, AppError> {
    Ok(Json(
        identity::accept_invitation(&state.db, user.user_id, &body.token).await?,
    ))
}

// ------------------------------------------------------------- API keys

/// API keys del workspace. Solo las gestiona un usuario, no otra API key.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/api-keys", tag = "api-keys",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), PageQuery),
    responses((status = 200, body = Page<ApiKeyView>), (status = 401), (status = 403), (status = 422))
)]
pub async fn list_api_keys(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<ApiKeyView>>, AppError> {
    ctx.require(Role::Admin)?;
    let page = query.parse()?;
    Ok(Json(
        identity::list_api_keys(&state.db, ctx.workspace_id, &page).await?,
    ))
}

/// Crea una API key. El token se muestra una sola vez y nunca supera el rol del creador.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/api-keys", tag = "api-keys",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = CreateApiKeyRequest,
    responses((status = 201, body = CreatedApiKey), (status = 401), (status = 403), (status = 422))
)]
pub async fn create_api_key(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<CreateApiKeyRequest>,
) -> Result<(StatusCode, Json<CreatedApiKey>), AppError> {
    ctx.require(Role::Admin)?;
    let creator = ctx.require_user()?;
    let created = identity::create_api_key(
        &state.db,
        ctx.role,
        ctx.workspace_id,
        creator,
        &body.name,
        body.role,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

/// Revoca una API key. Surte efecto en la siguiente petición.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/api-keys/{id}", tag = "api-keys",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "API key identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn revoke_api_key(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Admin)?;
    ctx.require_user()?;
    identity::revoke_api_key(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------- rutas

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/auth/register", post(register))
        .route("/api/v1/auth/verify-email", post(verify_email))
        .route(
            "/api/v1/auth/resend-verification",
            post(resend_verification),
        )
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/refresh", post(refresh))
        .route("/api/v1/auth/logout", post(logout))
        .route("/api/v1/auth/google/start", get(google_start))
        .route("/api/v1/auth/google/callback", get(google_callback))
        .route("/api/v1/users/me", get(get_me).patch(update_me))
        .route("/api/v1/invitations/accept", post(accept_invitation))
        .route(
            "/api/v1/workspaces",
            get(list_workspaces).post(create_workspace),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}",
            get(get_workspace).patch(update_workspace),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/transfer-ownership",
            post(transfer_ownership),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/me/preferences",
            get(get_preferences).put(put_preferences),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/members",
            get(list_members),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/members/{user_id}",
            patch(change_member_role).delete(remove_member),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/invitations",
            get(list_invitations).post(create_invitation),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/invitations/{id}",
            delete(revoke_invitation),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/api-keys",
            get(list_api_keys).post(create_api_key),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/api-keys/{id}",
            delete(revoke_api_key),
        )
}
