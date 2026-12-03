//! Adaptadores del puerto `LinkTarget` de pages para las entidades de otros
//! módulos: `project`, `task`, `finance_transaction` y `finance_account`.
//!
//! Cada adaptador envuelve la fachada del módulo dueño y resuelve un lote de
//! ids con **una** consulta por tipo, sobre la conexión (o la transacción) del
//! caso de uso que pregunta. Solo busca dentro del workspace indicado: una
//! entidad de otro workspace no existe para el puerto.
//!
//! Qué cuenta como archivado (los backlinks ocultan los orígenes archivados):
//! - `project`: un proyecto en estado `archived`;
//! - `task`: nunca (las tareas no se archivan);
//! - `finance_transaction`: nunca; una transacción revertida sigue visible;
//! - `finance_account`: una cuenta archivada.

use std::collections::HashMap;

use sqlx::PgConnection;
use uuid::Uuid;

use crate::modules::finance::application as finance;
use crate::modules::pages::application::{BoxFuture, LinkTarget, LinkTargets, ResolvedTarget};
use crate::modules::projects::application::{self as projects, ProjectStatus};
use crate::shared::errors::AppError;

/// Tipo de entidad de los proyectos.
pub const PROJECT: &str = "project";
/// Tipo de entidad de las tareas.
pub const TASK: &str = "task";
/// Tipo de entidad de las transacciones del ledger.
pub const FINANCE_TRANSACTION: &str = "finance_transaction";
/// Tipo de entidad de las cuentas del usuario en Finance.
pub const FINANCE_ACCOUNT: &str = "finance_account";

/// Registro completo de entidades enlazables: `page` más los tipos de projects
/// y finance. Lo usan `bootstrap` (API y job de limpieza) y las pruebas.
pub fn link_targets() -> LinkTargets {
    LinkTargets::default()
        .with(ProjectLinkTarget)
        .with(TaskLinkTarget)
        .with(FinanceTransactionLinkTarget)
        .with(FinanceAccountLinkTarget)
}

/// Resuelve un solo id con la implementación en lote.
fn resolve_one<'a, T: LinkTarget>(
    target: &'a T,
    conn: &'a mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
    Box::pin(async move {
        let mut found = target.resolve_many(conn, workspace_id, &[id]).await?;
        Ok(found.remove(&id))
    })
}

/// [`LinkTarget`] de los proyectos (`project`).
#[derive(Debug, Clone, Copy, Default)]
pub struct ProjectLinkTarget;

impl LinkTarget for ProjectLinkTarget {
    fn entity_type(&self) -> &'static str {
        PROJECT
    }

    fn resolve<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
        resolve_one(self, conn, workspace_id, id)
    }

    fn resolve_many<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        ids: &'a [Uuid],
    ) -> BoxFuture<'a, Result<HashMap<Uuid, ResolvedTarget>, AppError>> {
        Box::pin(async move {
            Ok(projects::find_project_refs(&mut *conn, workspace_id, ids)
                .await?
                .into_iter()
                .map(|project| {
                    (
                        project.id,
                        ResolvedTarget {
                            title: project.name,
                            archived: project.status == ProjectStatus::Archived,
                        },
                    )
                })
                .collect())
        })
    }
}

/// [`LinkTarget`] de las tareas (`task`).
#[derive(Debug, Clone, Copy, Default)]
pub struct TaskLinkTarget;

impl LinkTarget for TaskLinkTarget {
    fn entity_type(&self) -> &'static str {
        TASK
    }

    fn resolve<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
        resolve_one(self, conn, workspace_id, id)
    }

    fn resolve_many<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        ids: &'a [Uuid],
    ) -> BoxFuture<'a, Result<HashMap<Uuid, ResolvedTarget>, AppError>> {
        Box::pin(async move {
            Ok(projects::find_task_refs(&mut *conn, workspace_id, ids)
                .await?
                .into_iter()
                .map(|task| {
                    (
                        task.id,
                        ResolvedTarget {
                            title: task.title,
                            archived: false,
                        },
                    )
                })
                .collect())
        })
    }
}

/// [`LinkTarget`] de las transacciones del ledger (`finance_transaction`).
#[derive(Debug, Clone, Copy, Default)]
pub struct FinanceTransactionLinkTarget;

impl LinkTarget for FinanceTransactionLinkTarget {
    fn entity_type(&self) -> &'static str {
        FINANCE_TRANSACTION
    }

    fn resolve<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
        resolve_one(self, conn, workspace_id, id)
    }

    fn resolve_many<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        ids: &'a [Uuid],
    ) -> BoxFuture<'a, Result<HashMap<Uuid, ResolvedTarget>, AppError>> {
        Box::pin(async move {
            Ok(finance::transaction_refs(&mut *conn, workspace_id, ids)
                .await?
                .into_iter()
                .map(|transaction| {
                    (
                        transaction.id,
                        ResolvedTarget {
                            title: transaction.title,
                            archived: false,
                        },
                    )
                })
                .collect())
        })
    }
}

/// [`LinkTarget`] de las cuentas de Finance (`finance_account`).
#[derive(Debug, Clone, Copy, Default)]
pub struct FinanceAccountLinkTarget;

impl LinkTarget for FinanceAccountLinkTarget {
    fn entity_type(&self) -> &'static str {
        FINANCE_ACCOUNT
    }

    fn resolve<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
        resolve_one(self, conn, workspace_id, id)
    }

    fn resolve_many<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        ids: &'a [Uuid],
    ) -> BoxFuture<'a, Result<HashMap<Uuid, ResolvedTarget>, AppError>> {
        Box::pin(async move {
            Ok(finance::account_summaries(&mut *conn, workspace_id, ids)
                .await?
                .into_iter()
                .map(|account| {
                    (
                        account.id,
                        ResolvedTarget {
                            title: account.name,
                            archived: account.archived,
                        },
                    )
                })
                .collect())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_full_registry_knows_every_linkable_type() {
        assert_eq!(
            link_targets().entity_types(),
            vec![FINANCE_ACCOUNT, FINANCE_TRANSACTION, "page", PROJECT, TASK]
        );
    }
}
