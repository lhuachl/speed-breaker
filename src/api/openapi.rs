//! Contrato OpenAPI. Se genera desde el código con `utoipa` y se sirve como
//! JSON en `/api/v1/openapi.json` y como documentación interactiva en `/docs` (Scalar).

use axum::Json;
use utoipa::{
    Modify, OpenApi,
    openapi::{
        Components,
        security::{HttpAuthScheme, HttpBuilder, SecurityScheme},
    },
};

use crate::modules::analytics::application::{
    CurrencyEconomicsView, EconomicsHoursView, LaborValueView, ProjectEconomicsView,
};
use crate::modules::analytics::http as analytics;
use crate::modules::finance::application::{
    AccountChanges, AccountKind, AccountView, BalanceLine, BudgetChanges, BudgetPeriod,
    BudgetStatusView, BudgetView, CashflowLine, CashflowMonth, CashflowMonthlyView, CashflowView,
    CategoryChanges, CategoryKind, CategoryView, CurrencyKind, CurrencyView, EntryView,
    ExchangeRateView, LedgerKind, NetWorthConversion, NetWorthView, NewAccount, NewBudget,
    NewCategory, NewCurrency, NewExchange, NewExchangeRate, NewTransaction, NewTransfer, RateUsed,
    ReverseTransaction, Side, TransactionChanges, TransactionKind, TransactionStatus,
    TransactionSummary, TransactionView,
};
use crate::modules::finance::http as finance;
use crate::modules::identity::application::{
    ApiKeyView, AuthOutcome, CreatedApiKey, InvitationView, MemberPreferences, MemberView,
    OnboardingPreferences, OnboardingStep, TokenPair, UserView, VerificationSent, WorkspaceView,
};
use crate::modules::identity::domain::Role;
use crate::modules::identity::http as identity;
use crate::modules::pages::application::{
    BacklinkView, BlockBatchInput, BlockOperation, BlockTreeView, BlockView, CreateLinkInput,
    CreatePageInput, EntityRef, LinkView, PageView, SearchHit, SearchResults, UpdatePageInput,
};
use crate::modules::pages::domain::blocks::BlockType;
use crate::modules::pages::http as pages;
use crate::modules::projects::application::{
    CreateProject, CreateTask, HourlyRate, LinkTransaction, LinkedTransactionView,
    LookupProjectTransactions, ProjectView, TaskView, TransactionProject, UpdateProject,
    UpdateTask,
};
use crate::modules::projects::domain::{ProjectStatus, TaskPriority, TaskStatus};
use crate::modules::projects::http as projects;
use crate::modules::time_tracking::application::{
    CreateEntry, DayTotalView, ProjectTotalView, StartTimer, TimeEntryView, TimeSummary,
    TimerState, UpdateEntry,
};
use crate::modules::time_tracking::http as time;

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Speed-Breaker API",
        version = "1.0.0",
        description = "API REST de Speed-Breaker. Las rutas de negocio viven bajo /api/v1/workspaces/{workspace_id}. Errores: {\"error\": {code, message, details, request_id}}."
    ),
    paths(
        identity::register,
        identity::verify_email,
        identity::resend_verification,
        identity::login,
        identity::refresh,
        identity::logout,
        identity::google_start,
        identity::google_callback,
        identity::get_me,
        identity::update_me,
        identity::list_workspaces,
        identity::create_workspace,
        identity::get_workspace,
        identity::update_workspace,
        identity::transfer_ownership,
        identity::get_preferences,
        identity::put_preferences,
        identity::list_members,
        identity::change_member_role,
        identity::remove_member,
        identity::create_invitation,
        identity::list_invitations,
        identity::revoke_invitation,
        identity::accept_invitation,
        identity::list_api_keys,
        identity::create_api_key,
        identity::revoke_api_key,
        projects::list_projects,
        projects::create_project,
        projects::get_project,
        projects::update_project,
        projects::delete_project,
        projects::list_tasks,
        projects::list_workspace_tasks,
        projects::lookup_project_transactions,
        projects::create_task,
        projects::get_task,
        projects::update_task,
        projects::delete_task,
        projects::list_subtasks,
        projects::list_project_transactions,
        projects::link_transaction,
        projects::unlink_transaction,
        time::get_timer,
        time::start_timer,
        time::stop_timer,
        time::list_entries,
        time::create_entry,
        time::get_entry,
        time::update_entry,
        time::delete_entry,
        time::get_summary,
        pages::list_pages,
        pages::create_page,
        pages::get_page,
        pages::update_page,
        pages::delete_page,
        pages::restore_page,
        pages::list_children,
        pages::get_blocks,
        pages::patch_blocks,
        pages::list_backlinks,
        pages::list_entity_backlinks,
        pages::create_link,
        pages::delete_link,
        pages::search,
        finance::list_currencies,
        finance::create_currency,
        finance::list_exchange_rates,
        finance::create_exchange_rate,
        finance::list_accounts,
        finance::create_account,
        finance::get_account,
        finance::update_account,
        finance::delete_account,
        finance::list_categories,
        finance::create_category,
        finance::get_category,
        finance::rename_category,
        finance::delete_category,
        finance::list_transactions,
        finance::create_transaction,
        finance::get_transaction,
        finance::update_transaction,
        finance::reverse_transaction,
        finance::create_transfer,
        finance::create_exchange,
        finance::list_budgets,
        finance::create_budget,
        finance::get_budget,
        finance::update_budget,
        finance::delete_budget,
        finance::budget_status,
        finance::cashflow,
        finance::cashflow_monthly,
        finance::net_worth,
        analytics::project_economics,
    ),
    components(schemas(
        identity::RegisterRequest,
        identity::VerifyEmailRequest,
        identity::ResendVerificationRequest,
        VerificationSent,
        identity::LoginRequest,
        identity::RefreshRequest,
        identity::UpdateMeRequest,
        identity::NameRequest,
        identity::UpdateWorkspaceRequest,
        identity::ChangeRoleRequest,
        identity::TransferOwnershipRequest,
        MemberPreferences,
        OnboardingPreferences,
        OnboardingStep,
        identity::CreateInvitationRequest,
        identity::AcceptInvitationRequest,
        identity::CreateApiKeyRequest,
        AuthOutcome,
        TokenPair,
        UserView,
        WorkspaceView,
        MemberView,
        InvitationView,
        ApiKeyView,
        CreatedApiKey,
        Role,
        CreateProject,
        UpdateProject,
        CreateTask,
        UpdateTask,
        HourlyRate,
        ProjectView,
        TaskView,
        ProjectStatus,
        TaskStatus,
        TaskPriority,
        LinkTransaction,
        LinkedTransactionView,
        LookupProjectTransactions,
        TransactionProject,
        TransactionSummary,
        StartTimer,
        CreateEntry,
        UpdateEntry,
        TimeEntryView,
        TimerState,
        TimeSummary,
        ProjectTotalView,
        DayTotalView,
        PageView,
        CreatePageInput,
        UpdatePageInput,
        EntityRef,
        BlockType,
        BlockView,
        BlockTreeView,
        BlockOperation,
        BlockBatchInput,
        LinkView,
        CreateLinkInput,
        BacklinkView,
        SearchHit,
        SearchResults,
        CurrencyKind,
        AccountKind,
        LedgerKind,
        Side,
        TransactionKind,
        TransactionStatus,
        CategoryKind,
        BudgetPeriod,
        CurrencyView,
        ExchangeRateView,
        AccountView,
        CategoryView,
        EntryView,
        TransactionView,
        BudgetView,
        BudgetStatusView,
        CashflowLine,
        CashflowView,
        CashflowMonth,
        CashflowMonthlyView,
        BalanceLine,
        RateUsed,
        NetWorthConversion,
        NetWorthView,
        NewCurrency,
        NewExchangeRate,
        NewAccount,
        AccountChanges,
        NewCategory,
        CategoryChanges,
        NewTransaction,
        NewTransfer,
        NewExchange,
        ReverseTransaction,
        TransactionChanges,
        NewBudget,
        BudgetChanges,
        ProjectEconomicsView,
        CurrencyEconomicsView,
        EconomicsHoursView,
        LaborValueView,
    )),
    modifiers(&BearerAuth),
    tags(
        (name = "identity", description = "Cuentas, sesiones y Google OAuth"),
        (name = "workspaces", description = "Workspaces, miembros e invitaciones"),
        (name = "api-keys", description = "Claves de API por workspace"),
        (name = "projects", description = "Proyectos, tareas y subtareas"),
        (name = "time", description = "Temporizador, entradas de tiempo y resumen de horas"),
        (name = "pages", description = "Páginas, bloques, enlaces, backlinks y búsqueda"),
        (name = "finance", description = "Ledger de doble entrada: cuentas, transacciones, presupuestos e informes"),
        (name = "analytics", description = "Informes de solo lectura entre módulos: economía de proyectos")
    )
)]
/// Documento OpenAPI de la API, generado con `utoipa`.
pub struct ApiDoc;

/// Declara el esquema de seguridad `bearer`: JWT de sesión o API key `sbk_...`.
struct BearerAuth;

impl Modify for BearerAuth {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Components::new);
        components.add_security_scheme(
            "bearer",
            SecurityScheme::Http(
                HttpBuilder::new()
                    .scheme(HttpAuthScheme::Bearer)
                    .bearer_format("JWT de sesión o API key (sbk_...)")
                    .build(),
            ),
        );
    }
}

/// Sirve el contrato OpenAPI en JSON.
pub async fn openapi_json() -> Json<utoipa::openapi::OpenApi> {
    Json(ApiDoc::openapi())
}

/// Contrato OpenAPI en JSON legible.
///
/// Es exactamente lo que imprime `speed-breaker openapi` y lo que se versiona en
/// `web/src/lib/api/openapi.json`; una prueba comprueba que no se desfasan.
pub fn pretty_json() -> String {
    ApiDoc::openapi()
        .to_pretty_json()
        .expect("el documento OpenAPI siempre se serializa")
}
