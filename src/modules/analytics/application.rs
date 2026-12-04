//! Casos de uso de Analytics y su fachada pública.
//!
//! Analytics **no tiene tablas**: lee los datos de los demás módulos solo a
//! través de sus fachadas (`projects`, `finance`, `time_tracking`) y los
//! combina con las reglas puras de [`crate::modules::analytics::domain`]. Nunca
//! guarda copias de datos ajenos (ADR 0011).

use std::collections::BTreeSet;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::PgPool;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::analytics::domain::{
    self, EconomicsWindow, HoursFacts, Rate, TransactionFacts, round_to_scale,
};
use crate::modules::finance::application::{self as finance, TransactionStatus};
use crate::modules::identity::application as identity;
use crate::modules::projects::application as projects;
use crate::modules::time_tracking::application as time_tracking;
use crate::shared::errors::AppError;
use crate::shared::time::local_date;

/// Decimales de una divisa que Finance no conoce (por ejemplo, la tarifa de un
/// proyecto en una divisa que no está en el catálogo).
const FALLBACK_SCALE: u32 = 2;

// ------------------------------------------------------------------ vistas

/// Resultado de una divisa. Los importes son cadenas decimales con los
/// decimales de la divisa.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CurrencyEconomicsView {
    /// Código de divisa.
    pub currency: String,
    /// Ingresos de las transacciones vigentes vinculadas.
    #[schema(value_type = String, example = "1200.00")]
    pub income: Decimal,
    /// Gastos de las transacciones vigentes vinculadas.
    #[schema(value_type = String, example = "300.00")]
    pub expense: Decimal,
    /// `income - expense`.
    #[schema(value_type = String, example = "900.00")]
    pub net: Decimal,
    /// `net / horas`; `null` si no hay horas en la ventana.
    #[schema(value_type = Option<String>, example = "45.00")]
    pub net_per_hour: Option<Decimal>,
}

/// Horas registradas en el proyecto dentro de la ventana de horas.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct EconomicsHoursView {
    /// Segundos exactos.
    pub total_seconds: i64,
    /// Segundos facturables.
    pub billable_seconds: i64,
    /// Horas con dos decimales.
    #[schema(value_type = String, example = "20.00")]
    pub total_hours: Decimal,
    /// Horas facturables con dos decimales.
    #[schema(value_type = String, example = "15.50")]
    pub billable_hours: Decimal,
}

/// Valor de las horas a la tarifa del proyecto.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LaborValueView {
    /// Divisa de la tarifa.
    pub currency: String,
    /// Tarifa por hora.
    #[schema(value_type = String, example = "45.00")]
    pub hourly_rate: Decimal,
    /// Todas las horas × tarifa.
    #[schema(value_type = String, example = "900.00")]
    pub total: Decimal,
    /// Horas facturables × tarifa.
    #[schema(value_type = String, example = "697.50")]
    pub billable: Decimal,
}

/// Economía de un proyecto: dinero de las transacciones vinculadas y horas
/// registradas. Ver ADR 0011 para las fórmulas y la semántica de fechas.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProjectEconomicsView {
    /// Proyecto.
    pub project_id: Uuid,
    /// Nombre del proyecto.
    pub project_name: String,
    /// Primer día (local) de las transacciones; `null` sin límite.
    pub from: Option<NaiveDate>,
    /// Último día (local) de las transacciones; `null` sin límite.
    pub to: Option<NaiveDate>,
    /// Primer día (local) de las horas.
    pub hours_from: NaiveDate,
    /// Último día (local) de las horas.
    pub hours_to: NaiveDate,
    /// Zona horaria IANA del workspace con la que se cortaron los días.
    #[schema(example = "America/La_Paz")]
    pub timezone: String,
    /// Transacciones vigentes que se sumaron.
    pub transactions_counted: usize,
    /// Transacciones de la ventana excluidas por estar revertidas.
    pub transactions_reversed: usize,
    /// Una línea por divisa; nunca se suman divisas distintas.
    pub currencies: Vec<CurrencyEconomicsView>,
    /// Horas registradas.
    pub hours: EconomicsHoursView,
    /// Valor de las horas; `null` si el proyecto no tiene tarifa.
    pub labor_value: Option<LaborValueView>,
}

// -------------------------------------------------------------- casos de uso

/// Economía de un proyecto del workspace en la ventana `from`/`to` (días locales
/// en la zona horaria del workspace). Los valores por defecto cuentan desde hoy.
///
/// `NotFound` si el proyecto no existe en el workspace. Validación (422) si
/// `to < from` o si la ventana de horas supera 366 días.
pub async fn project_economics(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> Result<ProjectEconomicsView, AppError> {
    project_economics_at(db, workspace_id, project_id, from, to, Utc::now()).await
}

/// [`project_economics`] con el reloj explícito: «hoy» es el día local de `now`
/// en la zona del workspace. Permite probar los valores por defecto sin
/// depender de la hora a la que se ejecuta la prueba.
pub async fn project_economics_at(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    now: DateTime<Utc>,
) -> Result<ProjectEconomicsView, AppError> {
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let window = EconomicsWindow::resolve(from, to, local_date(now, tz), tz)?;
    let project = projects::find_project_ref(db, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)?;

    let ids = projects::linked_transaction_ids(db, workspace_id, project_id).await?;
    let transactions: Vec<TransactionFacts> =
        finance::transactions_for_economics(db, workspace_id, &ids)
            .await?
            .into_iter()
            .map(|transaction| TransactionFacts {
                posted: transaction.status == TransactionStatus::Posted,
                occurred_at: transaction.occurred_at,
                income: transaction.income,
                expense: transaction.expense,
            })
            .collect();

    let hours = time_tracking::hours_by_project(
        db,
        workspace_id,
        Some(project_id),
        window.hours_from,
        window.hours_to,
    )
    .await?
    .into_iter()
    .find(|row| row.project_id == Some(project_id))
    .map(|row| HoursFacts {
        seconds: row.seconds,
        billable_seconds: row.billable_seconds,
    })
    .unwrap_or_default();

    let rate = project.hourly_rate.as_ref().map(|money| Rate {
        amount: money.amount(),
        currency: money.currency().as_str().to_owned(),
    });

    let economics = domain::compute(&transactions, &window, hours, rate.as_ref());

    let codes: Vec<String> = economics
        .lines
        .iter()
        .map(|line| line.currency.clone())
        .chain(rate.iter().map(|rate| rate.currency.clone()))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let scales = finance::currency_scales(db, workspace_id, &codes).await?;
    let scale = |code: &str| scales.get(code).copied().unwrap_or(FALLBACK_SCALE);

    Ok(ProjectEconomicsView {
        project_id: project.id,
        project_name: project.name,
        from: window.from,
        to: window.to,
        hours_from: window.hours_from,
        hours_to: window.hours_to,
        timezone: tz.name().to_owned(),
        transactions_counted: economics.counted,
        transactions_reversed: economics.reversed,
        currencies: economics
            .lines
            .into_iter()
            .map(|line| {
                let scale = scale(&line.currency);
                CurrencyEconomicsView {
                    income: round_to_scale(line.income, scale),
                    expense: round_to_scale(line.expense, scale),
                    net: round_to_scale(line.net, scale),
                    net_per_hour: line.net_per_hour.map(|value| round_to_scale(value, scale)),
                    currency: line.currency,
                }
            })
            .collect(),
        hours: EconomicsHoursView {
            total_seconds: hours.seconds,
            billable_seconds: hours.billable_seconds,
            total_hours: domain::hours(hours.seconds),
            billable_hours: domain::hours(hours.billable_seconds),
        },
        labor_value: economics.labor.zip(rate).map(|(labor, rate)| {
            let scale = scale(&labor.currency);
            LaborValueView {
                hourly_rate: rate.amount,
                total: round_to_scale(labor.total, scale),
                billable: round_to_scale(labor.billable, scale),
                currency: labor.currency,
            }
        }),
    })
}
