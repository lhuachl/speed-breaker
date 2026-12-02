//! Extractores comunes. Todos devuelven `AppError`, así que cualquier fallo de
//! entrada (JSON mal formado, ruta inválida, token ausente) usa el esquema de error único.

use axum::{
    Json,
    extract::{FromRequest, FromRequestParts, Path, Query, Request},
    http::{header::AUTHORIZATION, request::Parts},
};
use serde::{Deserialize, de::DeserializeOwned};
use uuid::Uuid;

use crate::api::state::AppState;
use crate::modules::identity::application as identity;
use crate::modules::identity::domain::Role;
use crate::modules::identity::repository as repo;
use crate::modules::identity::tokens::{hash_token, parse_api_key, verify_access_token};
use crate::shared::errors::AppError;

// ------------------------------------------------------------ JSON y rutas

/// `Json` cuyo rechazo se convierte en `AppError::Validation`.
pub struct ApiJson<T>(pub T);

impl<T, S> FromRequest<S> for ApiJson<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        Json::<T>::from_request(req, state)
            .await
            .map(|Json(value)| ApiJson(value))
            .map_err(|err| AppError::invalid_field("body", &err.body_text()))
    }
}

/// `Path` cuyo rechazo se convierte en `AppError::Validation`.
pub struct ApiPath<T>(pub T);

impl<T, S> FromRequestParts<S> for ApiPath<T>
where
    T: DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        Path::<T>::from_request_parts(parts, state)
            .await
            .map(|Path(value)| ApiPath(value))
            .map_err(|err| AppError::invalid_field("path", &err.body_text()))
    }
}

/// `Query` cuyo rechazo se convierte en `AppError::Validation`.
pub struct ApiQuery<T>(pub T);

impl<T, S> FromRequestParts<S> for ApiQuery<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        Query::<T>::from_request_parts(parts, state)
            .await
            .map(|Query(value)| ApiQuery(value))
            .map_err(|err| AppError::invalid_field("query", &err.body_text()))
    }
}

// ----------------------------------------------------------- autenticación

/// Quién hace la petición: un usuario con sesión o una API key de un workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Actor {
    /// Usuario autenticado con un access token de sesión.
    User {
        /// Usuario autenticado.
        user_id: Uuid,
        /// Sesión del access token; se comprueba en cada petición.
        session_id: Uuid,
    },
    /// API key de un workspace.
    ApiKey {
        /// Identificador de la API key.
        key_id: Uuid,
        /// Único workspace en el que la clave es válida.
        workspace_id: Uuid,
        /// Rol con el que actúa la clave.
        role: Role,
    },
}

fn bearer_token(parts: &Parts) -> Result<&str, AppError> {
    parts
        .headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .ok_or(AppError::Unauthenticated)
}

impl FromRequestParts<AppState> for Actor {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = bearer_token(parts)?;

        if token.starts_with("sbk_") {
            let (prefix, secret) = parse_api_key(token).ok_or(AppError::Unauthenticated)?;
            let row = repo::find_api_key_by_prefix(&state.db, &prefix)
                .await?
                .ok_or(AppError::Unauthenticated)?;
            if row.revoked_at.is_some() || hash_token(&secret) != row.secret_hash {
                return Err(AppError::Unauthenticated);
            }
            let role = Role::parse(&row.role).ok_or(AppError::Unauthenticated)?;
            // Registro de uso best-effort: un fallo aquí no debe rechazar la petición.
            if let Err(err) = repo::touch_api_key(&state.db, row.id).await {
                tracing::warn!(error = %err, "could not record api key usage");
            }
            return Ok(Actor::ApiKey {
                key_id: row.id,
                workspace_id: row.workspace_id,
                role,
            });
        }

        let claims = verify_access_token(&state.auth.jwt_secret, token)?;
        if !identity::session_is_active(&state.db, claims.sub, claims.sid).await? {
            return Err(AppError::Unauthenticated);
        }
        Ok(Actor::User {
            user_id: claims.sub,
            session_id: claims.sid,
        })
    }
}

/// Usuario con sesión. Rechaza API keys: esas no gestionan cuentas ni invitaciones.
#[derive(Debug, Clone, Copy)]
pub struct CurrentUser {
    /// Usuario autenticado.
    pub user_id: Uuid,
    /// Sesión a la que pertenece el access token.
    pub session_id: Uuid,
}

impl FromRequestParts<AppState> for CurrentUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        match Actor::from_request_parts(parts, state).await? {
            Actor::User {
                user_id,
                session_id,
            } => Ok(CurrentUser {
                user_id,
                session_id,
            }),
            Actor::ApiKey { .. } => Err(AppError::Forbidden),
        }
    }
}

// --------------------------------------------------------------- workspace

#[derive(Debug, Deserialize)]
struct WorkspacePath {
    workspace_id: Uuid,
}

/// Contexto de workspace de una petición: el workspace del path, quién actúa y
/// su rol efectivo. Es el único punto por el que un handler obtiene el `workspace_id`.
///
/// Un no miembro recibe 404 (no revela que el workspace existe). Una API key de
/// otro workspace recibe 403.
#[derive(Debug, Clone, Copy)]
pub struct WorkspaceCtx {
    /// Workspace del path, ya autorizado.
    pub workspace_id: Uuid,
    /// Quién hace la petición.
    pub actor: Actor,
    /// Rol efectivo del actor en este workspace.
    pub role: Role,
}

impl WorkspaceCtx {
    /// Exige un rol mínimo.
    pub fn require(&self, min: Role) -> Result<(), AppError> {
        if self.role.satisfies(min) {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }

    /// Id del usuario que actúa. Las API keys no tienen usuario.
    pub fn require_user(&self) -> Result<Uuid, AppError> {
        match self.actor {
            Actor::User { user_id, .. } => Ok(user_id),
            Actor::ApiKey { .. } => Err(AppError::Forbidden),
        }
    }
}

impl FromRequestParts<AppState> for WorkspaceCtx {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let ApiPath(WorkspacePath { workspace_id }) =
            ApiPath::<WorkspacePath>::from_request_parts(parts, state).await?;
        let actor = Actor::from_request_parts(parts, state).await?;

        let role = match actor {
            Actor::User { user_id, .. } => {
                let raw = repo::membership_role(&state.db, workspace_id, user_id)
                    .await?
                    .ok_or(AppError::NotFound)?;
                Role::parse(&raw)
                    .ok_or_else(|| AppError::internal(std::io::Error::other("unknown role")))?
            }
            Actor::ApiKey {
                workspace_id: key_workspace,
                role,
                ..
            } => {
                if key_workspace != workspace_id {
                    return Err(AppError::Forbidden);
                }
                role
            }
        };

        Ok(WorkspaceCtx {
            workspace_id,
            actor,
            role,
        })
    }
}
