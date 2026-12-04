//! Criterios de hecho de Pages (Fase 4) contra PostgreSQL real: árbol de páginas
//! sin ciclos, archivado del subárbol, lotes de bloques atómicos con bloqueo
//! optimista, menciones y enlaces con backlinks, búsqueda de texto completo,
//! aislamiento entre workspaces, roles y el job de limpieza de enlaces huérfanos.

mod common;

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::*;
use serde_json::{Value, json};
use speed_breaker::{
    api::{routes::build_router, state::AppState},
    config::RateLimitConfig,
    infrastructure::jobs::{Outcome, Worker},
    modules::pages::application::{BoxFuture, LinkTarget, LinkTargets, ResolvedTarget},
    modules::pages::jobs as pages_jobs,
    shared::errors::AppError,
};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

// ------------------------------------------------------------ utilidades

struct Ws {
    client: Client,
    base: String,
}

async fn personal(db: &PgPool, email: &str) -> (Session, Ws) {
    let session = register(db, email).await;
    let ws = personal_workspace_id(db, &session).await;
    let client = Client::with_token(db, &session.access);
    (
        session,
        Ws {
            client,
            base: format!("/api/v1/workspaces/{ws}"),
        },
    )
}

impl Ws {
    async fn create_page(&self, body: Value) -> Value {
        let (status, page) = self
            .client
            .post(&format!("{}/pages", self.base), body)
            .await;
        assert_eq!(status, StatusCode::CREATED, "create page failed: {page}");
        page
    }

    async fn page(&self, title: &str, parent: Option<&str>) -> String {
        let page = self
            .create_page(json!({ "title": title, "parent_id": parent }))
            .await;
        page["id"].as_str().unwrap().to_owned()
    }

    async fn blocks(&self, page: &str, operations: Value) -> (StatusCode, Value) {
        self.client
            .patch(
                &format!("{}/pages/{page}/blocks", self.base),
                json!({ "operations": operations }),
            )
            .await
    }

    async fn tree(&self, page: &str) -> Value {
        let (status, tree) = self
            .client
            .get(&format!("{}/pages/{page}/blocks", self.base))
            .await;
        assert_eq!(status, StatusCode::OK, "{tree}");
        tree
    }

    async fn ids(&self, uri: &str) -> Vec<String> {
        let (status, body) = self.client.get(&format!("{}{uri}", self.base)).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {body}");
        body["data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| {
                item.get("id")
                    .or_else(|| item.get("page_id"))
                    .or_else(|| item["source"].get("id"))
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect()
    }

    async fn backlink_sources(&self, page: &str) -> Vec<String> {
        self.ids(&format!("/pages/{page}/backlinks")).await
    }
}

/// Textos de los bloques del árbol en recorrido en profundidad.
fn texts(blocks: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for block in blocks.as_array().unwrap() {
        out.push(
            block["content"]["text"]
                .as_str()
                .unwrap_or(block["type"].as_str().unwrap())
                .to_owned(),
        );
        out.extend(texts(&block["children"]));
    }
    out
}

fn find_block<'a>(blocks: &'a Value, id: &str) -> Option<&'a Value> {
    blocks.as_array()?.iter().find_map(|block| {
        if block["id"] == id {
            Some(block)
        } else {
            find_block(&block["children"], id)
        }
    })
}

fn paragraph(id: &Uuid, text: &str) -> Value {
    json!({ "op": "insert", "id": id, "type": "paragraph", "content": { "text": text } })
}

// ------------------------------------------------------------------ árbol

#[sqlx::test]
async fn pages_form_a_tree_listed_by_level(db: PgPool) {
    let (_, ws) = personal(&db, "tree@example.com").await;
    let root = ws
        .create_page(json!({ "title": "  Proyectos  ", "icon": "📁" }))
        .await;
    assert_eq!(root["title"], "Proyectos");
    assert_eq!(root["icon"], "📁");
    assert!(root["archived_at"].is_null());
    let root_id = root["id"].as_str().unwrap();
    let child = ws.page("Speed-Breaker", Some(root_id)).await;

    assert_eq!(ws.ids("/pages").await, vec![root_id.to_owned()]);
    assert_eq!(
        ws.ids(&format!("/pages/{root_id}/children")).await,
        vec![child.clone()]
    );
    assert_eq!(
        ws.ids(&format!("/pages?parent_id={root_id}")).await,
        vec![child.clone()]
    );

    let (status, updated) = ws
        .client
        .patch(
            &format!("{}/pages/{child}", ws.base),
            json!({ "title": "Renombrada", "icon": null }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["title"], "Renombrada");
    assert!(updated["icon"].is_null());
    assert_eq!(
        updated["parent_id"], root_id,
        "absent fields stay unchanged"
    );

    let (status, body) = ws
        .client
        .post(
            &format!("{}/pages", ws.base),
            json!({ "title": "x".repeat(201) }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, _) = ws
        .client
        .post(
            &format!("{}/pages", ws.base),
            json!({ "parent_id": Uuid::now_v7() }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn moving_a_page_never_creates_a_cycle(db: PgPool) {
    let (_, ws) = personal(&db, "cycle@example.com").await;
    let a = ws.page("A", None).await;
    let b = ws.page("B", Some(&a)).await;
    let c = ws.page("C", Some(&b)).await;
    let page = |id: &str| format!("{}/pages/{id}", ws.base);

    for (moved, parent) in [(&a, &c), (&a, &b), (&a, &a), (&b, &c)] {
        let (status, body) = ws
            .client
            .patch(&page(moved), json!({ "parent_id": parent }))
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    }

    // Mover C a la raíz y luego A bajo C sí es válido.
    let (status, _) = ws
        .client
        .patch(&page(&c), json!({ "parent_id": null }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, moved) = ws.client.patch(&page(&a), json!({ "parent_id": c })).await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["parent_id"], c.as_str());
    assert_eq!(ws.ids("/pages").await, vec![c.clone()]);
}

#[sqlx::test]
async fn archiving_hides_the_subtree_and_restore_brings_it_back(db: PgPool) {
    let (_, ws) = personal(&db, "archive@example.com").await;
    let root = ws.page("Root", None).await;
    let a = ws.page("A", Some(&root)).await;
    let a1 = ws.page("A1", Some(&a)).await;
    let a2 = ws.page("A2", Some(&a)).await;
    let page = |id: &str| format!("{}/pages/{id}", ws.base);

    // A2 se archiva antes y por separado: restaurar A no debe restaurarla.
    assert_eq!(ws.client.delete(&page(&a2)).await.0, StatusCode::NO_CONTENT);
    assert_eq!(ws.client.delete(&page(&a)).await.0, StatusCode::NO_CONTENT);
    // Idempotente.
    assert_eq!(ws.client.delete(&page(&a)).await.0, StatusCode::NO_CONTENT);

    assert!(ws.ids(&format!("/pages/{root}/children")).await.is_empty());
    assert!(ws.ids(&format!("/pages/{a}/children")).await.is_empty());
    let (_, a1_view) = ws.client.get(&page(&a1)).await;
    assert!(
        !a1_view["archived_at"].is_null(),
        "descendants are archived"
    );

    // Papelera: solo la raíz de cada subárbol archivado.
    assert_eq!(ws.ids("/pages?archived=true").await, vec![a.clone()]);
    assert_eq!(
        ws.ids(&format!("/pages?archived=true&parent_id={root}"))
            .await,
        vec![a.clone()]
    );

    // Una página archivada no se edita.
    let (status, _) = ws.client.patch(&page(&a), json!({ "title": "x" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = ws
        .blocks(&a, json!([paragraph(&Uuid::now_v7(), "x")]))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    // Ni se crea nada debajo.
    let (status, _) = ws
        .client
        .post(&format!("{}/pages", ws.base), json!({ "parent_id": a }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Restaurar una hija con el padre archivado es un conflicto.
    let (status, _) = ws
        .client
        .post(&format!("{}/restore", page(&a1)), json!({}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (status, restored) = ws
        .client
        .post(&format!("{}/restore", page(&a)), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert!(restored["archived_at"].is_null());
    assert_eq!(
        ws.ids(&format!("/pages/{root}/children")).await,
        vec![a.clone()]
    );
    assert_eq!(
        ws.ids(&format!("/pages/{a}/children")).await,
        vec![a1.clone()]
    );
    assert_eq!(
        ws.ids(&format!("/pages/{a}/children?archived=true")).await,
        vec![a2.clone()]
    );
    // Restaurar una página activa no cambia nada.
    let (status, _) = ws
        .client
        .post(&format!("{}/restore", page(&a)), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK);
}

#[sqlx::test]
async fn permanent_delete_is_admin_only_and_removes_the_subtree(db: PgPool) {
    let owner = register(&db, "perm-owner@example.com").await;
    let editor = register(&db, "perm-editor@example.com").await;
    let ws_id = create_shared(&db, &owner, "Shared").await;
    invite_and_accept(
        &db,
        &owner,
        &ws_id,
        &editor,
        "perm-editor@example.com",
        "editor",
    )
    .await;
    let base = format!("/api/v1/workspaces/{ws_id}");
    let ws = Ws {
        client: Client::with_token(&db, &owner.access),
        base: base.clone(),
    };
    let editor_client = Client::with_token(&db, &editor.access);

    let a = ws.page("A", None).await;
    let child = ws.page("Child", Some(&a)).await;
    let other = ws.page("Other", None).await;
    ws.blocks(
        &child,
        json!([{ "op": "insert", "type": "mention",
                 "content": { "target_type": "page", "target_id": other } }]),
    )
    .await;
    assert_eq!(ws.backlink_sources(&other).await, vec![child.clone()]);

    let uri = format!("{base}/pages/{a}?permanent=true");
    assert_eq!(editor_client.delete(&uri).await.0, StatusCode::FORBIDDEN);
    assert_eq!(ws.client.delete(&uri).await.0, StatusCode::NO_CONTENT);
    for gone in [&a, &child] {
        assert_eq!(
            ws.client.get(&format!("{base}/pages/{gone}")).await.0,
            StatusCode::NOT_FOUND
        );
    }
    assert!(ws.backlink_sources(&other).await.is_empty());
    let links: i64 = sqlx::query_scalar("SELECT count(*) FROM entity_links")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(links, 0, "links of deleted pages are removed with them");
    assert_eq!(ws.client.delete(&uri).await.0, StatusCode::NOT_FOUND);
}

// ------------------------------------------------------------------ bloques

#[sqlx::test]
async fn block_batches_build_an_ordered_nested_tree(db: PgPool) {
    let (_, ws) = personal(&db, "blocks@example.com").await;
    let page = ws.page("Notas", None).await;
    let (h, p1, p2, item, check) = (
        Uuid::now_v7(),
        Uuid::now_v7(),
        Uuid::now_v7(),
        Uuid::now_v7(),
        Uuid::now_v7(),
    );

    let (status, tree) = ws
        .blocks(
            &page,
            json!([
                paragraph(&p2, "segundo"),
                { "op": "insert", "id": h, "type": "heading_1", "content": { "text": "Título" },
                  "before_block_id": p2 },
                { "op": "insert", "id": p1, "type": "paragraph", "content": { "text": "primero" },
                  "after_block_id": h },
                { "op": "insert", "id": item, "type": "bulleted_list",
                  "content": { "text": "punto" }, "parent_block_id": p1 },
                { "op": "insert", "id": check, "type": "checklist",
                  "content": { "text": "tarea", "checked": true }, "parent_block_id": item },
                { "op": "insert", "type": "divider" },
                { "op": "insert", "type": "code", "content": { "text": "fn main() {}", "language": "rust" } }
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{tree}");
    let expected = vec![
        "Título",
        "primero",
        "punto",
        "tarea",
        "segundo",
        "divider",
        "fn main() {}",
    ];
    assert_eq!(texts(&tree["blocks"]), expected);
    assert_eq!(texts(&ws.tree(&page).await["blocks"]), expected);
    let nested = find_block(&tree["blocks"], &check.to_string()).unwrap();
    assert_eq!(nested["parent_block_id"], item.to_string());
    assert_eq!(nested["content"]["checked"], true);
    assert_eq!(nested["version"], 1);

    // Mover, editar y borrar en un lote: cada bloque tocado sube una versión.
    let (status, tree) = ws
        .blocks(
            &page,
            json!([
                { "op": "move", "id": p2, "version": 1, "after_block_id": h },
                { "op": "update", "id": h, "version": 1, "type": "heading_2",
                  "content": { "text": "Subtítulo" } },
                { "op": "move", "id": check, "version": 1, "parent_block_id": null,
                  "before_block_id": h },
                { "op": "delete", "id": p1, "version": 1 }
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{tree}");
    assert_eq!(
        texts(&tree["blocks"]),
        vec!["tarea", "Subtítulo", "segundo", "divider", "fn main() {}"]
    );
    let heading = find_block(&tree["blocks"], &h.to_string()).unwrap();
    assert_eq!(heading["type"], "heading_2");
    assert_eq!(heading["version"], 2);
    assert!(
        find_block(&tree["blocks"], &item.to_string()).is_none(),
        "deleting a block deletes its children"
    );
    assert_eq!(
        texts(&ws.tree(&page).await["blocks"]),
        texts(&tree["blocks"])
    );
}

#[sqlx::test]
async fn a_batch_with_one_bad_operation_applies_nothing(db: PgPool) {
    let (_, ws) = personal(&db, "atomic@example.com").await;
    let page = ws.page("Atómica", None).await;
    let (a, b) = (Uuid::now_v7(), Uuid::now_v7());
    let (status, _) = ws.blocks(&page, json!([paragraph(&a, "a")])).await;
    assert_eq!(status, StatusCode::OK);
    let before = ws.tree(&page).await;

    let invalid_batches = [
        // Contenido inválido para el tipo.
        json!([paragraph(&b, "b"),
               { "op": "update", "id": a, "version": 1, "content": { "text": 42 } }]),
        // Tipo desconocido.
        json!([paragraph(&b, "b"), { "op": "insert", "type": "table" }]),
        // Ancla que no es hermana.
        json!([paragraph(&b, "b"),
               { "op": "insert", "type": "paragraph", "after_block_id": Uuid::now_v7() }]),
        // Mover un bloque dentro de sí mismo.
        json!([paragraph(&b, "b"),
               { "op": "move", "id": a, "version": 1, "parent_block_id": a }]),
        // Lote vacío.
        json!([]),
    ];
    for batch in invalid_batches {
        let (status, body) = ws.blocks(&page, batch.clone()).await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{batch} -> {body}"
        );
    }

    let (status, body) = ws
        .blocks(
            &page,
            json!([paragraph(&b, "b"),
                   { "op": "update", "id": a, "version": 7, "content": { "text": "x" } }]),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "CONFLICT");

    let (status, _) = ws
        .blocks(
            &page,
            json!([paragraph(&b, "b"), { "op": "delete", "id": Uuid::now_v7(), "version": 1 }]),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    assert_eq!(ws.tree(&page).await, before, "nothing was applied");
}

#[sqlx::test]
async fn stale_versions_are_rejected_and_concurrent_edits_have_one_winner(db: PgPool) {
    let (session, ws) = personal(&db, "race@example.com").await;
    let page = ws.page("Carrera", None).await;
    let block = Uuid::now_v7();
    ws.blocks(&page, json!([paragraph(&block, "v1")])).await;

    let edit = |text: &str| json!([{ "op": "update", "id": block, "version": 1, "content": { "text": text } }]);
    let other = Ws {
        client: Client::with_token(&db, &session.access),
        base: ws.base.clone(),
    };
    let (first, second) = tokio::join!(
        ws.blocks(&page, edit("de A")),
        other.blocks(&page, edit("de B"))
    );
    let mut statuses = [first.0, second.0];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CONFLICT]);

    let tree = ws.tree(&page).await;
    let saved = find_block(&tree["blocks"], &block.to_string()).unwrap();
    assert_eq!(saved["version"], 2);
    let winner = if first.0 == StatusCode::OK {
        "de A"
    } else {
        "de B"
    };
    assert_eq!(saved["content"]["text"], winner);

    // Repetir con la versión vieja sigue siendo un conflicto.
    let (status, _) = ws.blocks(&page, edit("tarde")).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

// ---------------------------------------------------- menciones y enlaces

#[sqlx::test]
async fn backlinks_follow_mentions_and_manual_links(db: PgPool) {
    let (_, ws) = personal(&db, "links@example.com").await;
    let target = ws.page("Destino", None).await;
    let source = ws.page("Origen", None).await;
    let third = ws.page("Tercera", None).await;
    let mention = Uuid::now_v7();

    let (status, body) = ws
        .blocks(
            &source,
            json!([{ "op": "insert", "id": mention, "type": "mention",
                     "content": { "target_type": "page", "target_id": target } }]),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, backlinks) = ws
        .client
        .get(&format!("{}/pages/{target}/backlinks", ws.base))
        .await;
    assert_eq!(backlinks["data"].as_array().unwrap().len(), 1);
    assert_eq!(backlinks["data"][0]["source"]["id"], source.as_str());
    assert_eq!(backlinks["data"][0]["source"]["type"], "page");
    assert_eq!(backlinks["data"][0]["source_title"], "Origen");
    assert_eq!(backlinks["data"][0]["origin"], "mention");

    // Un enlace de mención no se borra por /links: se quita editando la página.
    let link_id = backlinks["data"][0]["link_id"].as_str().unwrap().to_owned();
    let (status, _) = ws
        .client
        .delete(&format!("{}/links/{link_id}", ws.base))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Cambiar el destino de la mención mueve el backlink.
    let (status, _) = ws
        .blocks(
            &source,
            json!([{ "op": "update", "id": mention, "version": 1,
                     "content": { "target_type": "page", "target_id": third } }]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(ws.backlink_sources(&target).await.is_empty());
    assert_eq!(ws.backlink_sources(&third).await, vec![source.clone()]);

    let (status, _) = ws
        .blocks(
            &source,
            json!([{ "op": "delete", "id": mention, "version": 2 }]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(ws.backlink_sources(&third).await.is_empty());

    // Enlaces manuales.
    let link_body = json!({ "source": { "type": "page", "id": source },
                            "target": { "type": "page", "id": target } });
    let (status, link) = ws
        .client
        .post(&format!("{}/links", ws.base), link_body.clone())
        .await;
    assert_eq!(status, StatusCode::CREATED, "{link}");
    assert_eq!(link["origin"], "manual");
    assert_eq!(ws.backlink_sources(&target).await, vec![source.clone()]);
    let (status, _) = ws
        .client
        .post(&format!("{}/links", ws.base), link_body)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Un enlace manual sobrevive a que se añada y se quite una mención del mismo par.
    let again = Uuid::now_v7();
    ws.blocks(
        &source,
        json!([{ "op": "insert", "id": again, "type": "mention",
                 "content": { "target_type": "page", "target_id": target } }]),
    )
    .await;
    ws.blocks(
        &source,
        json!([{ "op": "delete", "id": again, "version": 1 }]),
    )
    .await;
    assert_eq!(ws.backlink_sources(&target).await, vec![source.clone()]);

    let (status, _) = ws
        .client
        .delete(&format!(
            "{}/links/{}",
            ws.base,
            link["id"].as_str().unwrap()
        ))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(ws.backlink_sources(&target).await.is_empty());

    // Validaciones del puerto LinkTarget.
    let cases = [
        (
            json!({ "type": "spaceship", "id": target }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
        (
            json!({ "type": "page", "id": Uuid::now_v7() }),
            StatusCode::NOT_FOUND,
        ),
        (
            json!({ "type": "page", "id": source }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
    ];
    for (bad_target, expected) in cases {
        let (status, body) = ws
            .client
            .post(
                &format!("{}/links", ws.base),
                json!({ "source": { "type": "page", "id": source }, "target": bad_target }),
            )
            .await;
        assert_eq!(status, expected, "{body}");
    }
    let (status, _) = ws
        .blocks(
            &source,
            json!([{ "op": "insert", "type": "mention",
                     "content": { "target_type": "page", "target_id": Uuid::now_v7() } }]),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = ws
        .blocks(
            &source,
            json!([{ "op": "insert", "type": "mention",
                     "content": { "target_type": "spaceship", "target_id": target } }]),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn archived_sources_disappear_from_backlinks(db: PgPool) {
    let (_, ws) = personal(&db, "archived-links@example.com").await;
    let target = ws.page("Destino", None).await;
    let source = ws.page("Origen", None).await;
    ws.blocks(
        &source,
        json!([{ "op": "insert", "type": "mention",
                 "content": { "target_type": "page", "target_id": target } }]),
    )
    .await;
    assert_eq!(ws.backlink_sources(&target).await, vec![source.clone()]);

    ws.client
        .delete(&format!("{}/pages/{source}", ws.base))
        .await;
    assert!(ws.backlink_sources(&target).await.is_empty());
    ws.client
        .post(&format!("{}/pages/{source}/restore", ws.base), json!({}))
        .await;
    assert_eq!(ws.backlink_sources(&target).await, vec![source]);
}

// ------------------------------------------------------------------ búsqueda

#[sqlx::test]
async fn search_finds_titles_and_block_text_within_the_workspace(db: PgPool) {
    let (_, ws) = personal(&db, "search@example.com").await;
    let (_, other) = personal(&db, "search-other@example.com").await;

    let budget = ws.page("Presupuesto anual", None).await;
    let notes = ws.page("Notas de reunión", None).await;
    let archived = ws.page("Presupuesto viejo", None).await;
    ws.blocks(
        &notes,
        json!([paragraph(
            &Uuid::now_v7(),
            "Revisar el presupuesto con el banco"
        )]),
    )
    .await;
    other.page("Presupuesto ajeno", None).await;
    ws.client
        .delete(&format!("{}/pages/{archived}", ws.base))
        .await;

    let hits = ws.ids("/search?q=presupuesto").await;
    assert_eq!(
        hits,
        vec![budget.clone(), notes.clone()],
        "title ranks first"
    );
    let (_, body) = ws.client.get(&format!("{}/search?q=banco", ws.base)).await;
    assert_eq!(body["data"].as_array().unwrap().len(), 1);
    assert_eq!(body["data"][0]["page_id"], notes.as_str());
    assert!(
        body["data"][0]["snippet"]
            .as_str()
            .unwrap()
            .contains("<b>banco</b>")
    );

    assert!(ws.ids("/search?q=ajeno").await.is_empty());
    assert!(ws.ids("/search?q=viejo").await.is_empty());
    assert_eq!(ws.ids("/search?q=presupuesto&limit=1").await, vec![budget]);

    for bad in ["/search?q=%20", "/search", "/search?q=x&limit=0"] {
        let (status, _) = ws.client.get(&format!("{}{bad}", ws.base)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}");
    }
}

/// URI de búsqueda con `q` codificado: todo lo que no es alfanumérico ASCII va
/// como `%XX`, así los signos llegan tal cual al servidor.
fn search_uri(q: &str) -> String {
    let encoded: String = q
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    format!("/search?q={encoded}")
}

/// Ids de las páginas encontradas, sin depender del orden por relevancia.
async fn found(ws: &Ws, q: &str) -> HashSet<String> {
    ws.ids(&search_uri(q)).await.into_iter().collect()
}

fn set(ids: &[&String]) -> HashSet<String> {
    ids.iter().map(|id| (*id).clone()).collect()
}

#[sqlx::test]
async fn search_ignores_accents_and_case_in_both_directions(db: PgPool) {
    let (_, ws) = personal(&db, "search-accents@example.com").await;
    let (_, other) = personal(&db, "search-accents-other@example.com").await;

    let accented = ws.page("Línea de Crédito", None).await;
    let plain = ws.page("Notas", None).await;
    ws.blocks(
        &plain,
        json!([paragraph(&Uuid::now_v7(), "pedir el credito al banco")]),
    )
    .await;
    let archived = ws.page("Crédito viejo", None).await;
    ws.client
        .delete(&format!("{}/pages/{archived}", ws.base))
        .await;
    other.page("Crédito ajeno", None).await;

    // Sin acento encuentra con acento y al revés, en mayúsculas o minúsculas.
    for q in ["credito", "CREDITO", "Crédito", "CRÉDITO", "crédito"] {
        assert_eq!(found(&ws, q).await, set(&[&accented, &plain]), "{q}");
    }
    assert_eq!(found(&ws, "LINEA").await, set(&[&accented]));
    // Las páginas archivadas y las de otro workspace siguen fuera.
    assert!(found(&ws, "viejo").await.is_empty());
    assert!(found(&ws, "ajeno").await.is_empty());
    assert_eq!(found(&other, "credito").await.len(), 1, "only its own page");

    // El fragmento conserva el texto original y marca la palabra acentuada.
    let note = ws.page("Otra", None).await;
    ws.blocks(
        &note,
        json!([paragraph(&Uuid::now_v7(), "Solicitud de préstamo aprobada")]),
    )
    .await;
    let (_, body) = ws
        .client
        .get(&format!("{}{}", ws.base, search_uri("PRESTAMO")))
        .await;
    let hits = body["data"].as_array().unwrap();
    assert_eq!(hits.len(), 1, "{body}");
    assert_eq!(hits[0]["page_id"], note.as_str());
    assert!(
        hits[0]["snippet"]
            .as_str()
            .unwrap()
            .contains("<b>préstamo</b>"),
        "{body}"
    );
}

#[sqlx::test]
async fn search_matches_prefixes_and_requires_every_term(db: PgPool) {
    let (_, ws) = personal(&db, "search-prefix@example.com").await;
    let travel = ws.page("Gastos de viaje", None).await;
    let food = ws.page("Comida", None).await;
    ws.blocks(
        &food,
        json!([paragraph(&Uuid::now_v7(), "Gastó demasiado en el mercado")]),
    )
    .await;
    let trip = ws.page("Viaje a Lima", None).await;
    let credit = ws.page("Crédito", None).await;

    assert_eq!(found(&ws, "gasto").await, set(&[&travel, &food]));
    assert_eq!(found(&ws, "cred").await, set(&[&credit]));
    // Varios términos: todos deben aparecer, cada uno como prefijo.
    assert_eq!(found(&ws, "gasto viaje").await, set(&[&travel]));
    assert_eq!(found(&ws, "viaj gast").await, set(&[&travel]));
    assert_eq!(found(&ws, "viaje").await, set(&[&travel, &trip]));
    assert!(found(&ws, "gasto lima").await.is_empty());
    // La sintaxis de buscador web sigue funcionando sobre los prefijos.
    assert_eq!(found(&ws, "viaje -gasto").await, set(&[&trip]));
    assert_eq!(found(&ws, "lima or cred").await, set(&[&trip, &credit]));
    assert_eq!(found(&ws, "\"gastos de\"").await, set(&[&travel]));
    // Un acierto en el título sigue pesando más que uno en un bloque.
    assert_eq!(ws.ids(&search_uri("gast")).await, vec![travel, food]);
}

#[sqlx::test]
async fn search_treats_tsquery_syntax_as_plain_text(db: PgPool) {
    let (_, ws) = personal(&db, "search-syntax@example.com").await;
    let page = ws.page("Plan de ahorro", None).await;
    let (_, other) = personal(&db, "search-syntax-other@example.com").await;
    other.page("Plan ajeno", None).await;

    // Ningún metacarácter de tsquery provoca un error: se ignoran.
    for q in [
        "plan:*",
        "plan & ahorro",
        "plan | x:A",
        "!plan",
        "(plan",
        "plan)",
        "'plan'",
        "plan\\",
        "plan''",
        "pl'an",
        "plan <-> ahorro",
        "plan:* & !(ahorro | 'x') \\",
    ] {
        let (status, body) = ws
            .client
            .get(&format!("{}{}", ws.base, search_uri(q)))
            .await;
        assert_eq!(status, StatusCode::OK, "{q}: {body}");
        for hit in body["data"].as_array().unwrap() {
            assert_eq!(hit["page_id"], page.as_str(), "{q}: only this workspace");
        }
    }
    assert_eq!(found(&ws, "plan:* & ahorro").await, set(&[&page]));
    assert_eq!(found(&ws, "'plan'").await, set(&[&page]));

    // Una consulta sin palabras no encuentra nada, como antes.
    for q in ["&|!:*()'\\", "'", "-", "\\\\", "<->", "&&& |||"] {
        let (status, body) = ws
            .client
            .get(&format!("{}{}", ws.base, search_uri(q)))
            .await;
        assert_eq!(status, StatusCode::OK, "{q}: {body}");
        assert!(body["data"].as_array().unwrap().is_empty(), "{q}: {body}");
    }
}

// ------------------------------------------------ aislamiento y roles

#[sqlx::test]
async fn workspaces_are_isolated(db: PgPool) {
    let (_, alice) = personal(&db, "iso-alice@example.com").await;
    let (_, mallory) = personal(&db, "iso-mallory@example.com").await;
    let secret = alice.page("Secreto", None).await;
    let block = Uuid::now_v7();
    alice
        .blocks(&secret, json!([paragraph(&block, "confidencial")]))
        .await;
    let (_, link) = alice
        .client
        .post(
            &format!("{}/links", alice.base),
            json!({ "source": { "type": "page", "id": alice.page("Otra", None).await },
                    "target": { "type": "page", "id": secret } }),
        )
        .await;
    let link_id = link["id"].as_str().unwrap();

    // Mallory usando el workspace de Alice: 404 en todo.
    let intruder = &mallory.client;
    let a = &alice.base;
    for uri in [
        format!("{a}/pages"),
        format!("{a}/pages/{secret}"),
        format!("{a}/pages/{secret}/blocks"),
        format!("{a}/pages/{secret}/children"),
        format!("{a}/pages/{secret}/backlinks"),
        format!("{a}/search?q=confidencial"),
    ] {
        assert_eq!(intruder.get(&uri).await.0, StatusCode::NOT_FOUND, "{uri}");
    }
    assert_eq!(
        intruder
            .patch(&format!("{a}/pages/{secret}"), json!({ "title": "x" }))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        intruder
            .patch(
                &format!("{a}/pages/{secret}/blocks"),
                json!({ "operations": [{ "op": "delete", "id": block, "version": 1 }] })
            )
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        intruder.delete(&format!("{a}/pages/{secret}")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        intruder.delete(&format!("{a}/links/{link_id}")).await.0,
        StatusCode::NOT_FOUND
    );

    // Mallory en su propio workspace, con ids de Alice: tampoco existen.
    let m = &mallory.base;
    for uri in [
        format!("{m}/pages/{secret}"),
        format!("{m}/pages/{secret}/blocks"),
        format!("{m}/pages/{secret}/backlinks"),
    ] {
        assert_eq!(intruder.get(&uri).await.0, StatusCode::NOT_FOUND, "{uri}");
    }
    assert_eq!(
        intruder.delete(&format!("{m}/links/{link_id}")).await.0,
        StatusCode::NOT_FOUND
    );
    assert!(mallory.ids("/search?q=confidencial").await.is_empty());
    let own = mallory.page("Mía", None).await;
    let refs = [
        (
            format!("{m}/links"),
            json!({ "source": { "type": "page", "id": own },
                    "target": { "type": "page", "id": secret } }),
        ),
        (format!("{m}/pages"), json!({ "parent_id": secret })),
        (
            format!("{m}/pages"),
            json!({ "attached_to": { "type": "page", "id": secret } }),
        ),
    ];
    for (uri, body) in refs {
        let (status, response) = intruder.post(&uri, body.clone()).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body} -> {response}");
    }
    let (status, _) = mallory
        .blocks(
            &own,
            json!([{ "op": "insert", "type": "mention",
                     "content": { "target_type": "page", "target_id": secret } }]),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = intruder
        .patch(&format!("{m}/pages/{own}"), json!({ "parent_id": secret }))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Lo de Alice sigue intacto.
    assert_eq!(
        texts(&alice.tree(&secret).await["blocks"]),
        vec!["confidencial"]
    );
}

#[sqlx::test]
async fn viewers_read_but_cannot_write(db: PgPool) {
    let owner = register(&db, "role-owner@example.com").await;
    let viewer = register(&db, "role-viewer@example.com").await;
    let ws_id = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(
        &db,
        &owner,
        &ws_id,
        &viewer,
        "role-viewer@example.com",
        "viewer",
    )
    .await;
    let base = format!("/api/v1/workspaces/{ws_id}");
    let ws = Ws {
        client: Client::with_token(&db, &owner.access),
        base: base.clone(),
    };
    let page = ws.page("Compartida", None).await;
    let other = ws.page("Otra", None).await;
    let block = Uuid::now_v7();
    ws.blocks(&page, json!([paragraph(&block, "hola")])).await;

    let reader = Client::with_token(&db, &viewer.access);
    for uri in [
        format!("{base}/pages"),
        format!("{base}/pages/{page}"),
        format!("{base}/pages/{page}/blocks"),
        format!("{base}/pages/{page}/children"),
        format!("{base}/pages/{page}/backlinks"),
        format!("{base}/search?q=hola"),
    ] {
        assert_eq!(reader.get(&uri).await.0, StatusCode::OK, "{uri}");
    }

    let forbidden = [
        reader
            .post(&format!("{base}/pages"), json!({ "title": "x" }))
            .await,
        reader
            .patch(&format!("{base}/pages/{page}"), json!({ "title": "x" }))
            .await,
        reader
            .patch(
                &format!("{base}/pages/{page}/blocks"),
                json!({ "operations": [{ "op": "delete", "id": block, "version": 1 }] }),
            )
            .await,
        reader.delete(&format!("{base}/pages/{page}")).await,
        reader
            .delete(&format!("{base}/pages/{page}?permanent=true"))
            .await,
        reader
            .post(&format!("{base}/pages/{page}/restore"), json!({}))
            .await,
        reader
            .post(
                &format!("{base}/links"),
                json!({ "source": { "type": "page", "id": page },
                        "target": { "type": "page", "id": other } }),
            )
            .await,
    ];
    for (status, body) in forbidden {
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    assert_eq!(texts(&ws.tree(&page).await["blocks"]), vec!["hola"]);
}

#[sqlx::test]
async fn api_keys_only_work_in_their_own_workspace(db: PgPool) {
    let (session, ws) = personal(&db, "keys@example.com").await;
    let other_ws = create_shared(&db, &session, "Otro").await;
    let (status, created) = ws
        .client
        .post(
            &format!("{}/api-keys", ws.base),
            json!({ "name": "bot", "role": "editor" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let bot = Client::with_token(&db, created["token"].as_str().unwrap());

    let (status, page) = bot
        .post(&format!("{}/pages", ws.base), json!({ "title": "Del bot" }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{page}");
    assert!(page["created_by"].is_null(), "api keys have no user");

    let foreign = format!("/api/v1/workspaces/{other_ws}");
    assert_eq!(
        bot.get(&format!("{foreign}/pages")).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        bot.post(&format!("{foreign}/pages"), json!({ "title": "x" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        bot.get(&format!("{foreign}/search?q=x")).await.0,
        StatusCode::FORBIDDEN
    );
}

// ------------------------------------------- puerto LinkTarget y limpieza

/// Entidad de prueba registrada como otro módulo lo haría en `bootstrap`.
struct FakeProjects {
    existing: Arc<Mutex<HashSet<(Uuid, Uuid)>>>,
}

impl LinkTarget for FakeProjects {
    fn entity_type(&self) -> &'static str {
        "project"
    }

    fn resolve<'a>(
        &'a self,
        _conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
        let found = self.existing.lock().unwrap().contains(&(workspace_id, id));
        Box::pin(async move {
            Ok(found.then(|| ResolvedTarget {
                title: format!("Project {id}"),
                archived: false,
            }))
        })
    }
}

/// Ejecuta una pasada del job de limpieza. Cada pasada reprograma la siguiente
/// una hora después, así que `round` adelanta el reloj para alcanzarla.
async fn run_cleanup(db: &PgPool, targets: LinkTargets, round: i64) {
    let worker = Worker::new(db.clone()).register(
        pages_jobs::CLEANUP_LINKS,
        pages_jobs::cleanup_links_handler(targets),
    );
    let now = Utc::now() + Duration::hours(2 * round);
    speed_breaker::infrastructure::jobs::schedule_once(db, pages_jobs::CLEANUP_LINKS, now)
        .await
        .unwrap();
    let outcome = worker.run_once(now).await.unwrap();
    assert!(matches!(outcome, Outcome::Succeeded(_)), "{outcome:?}");
}

#[sqlx::test]
async fn other_modules_register_link_targets_and_orphans_are_cleaned(db: PgPool) {
    let session = register(&db, "port@example.com").await;
    let ws_id = personal_workspace_id(&db, &session).await;
    let workspace = Uuid::parse_str(&ws_id).unwrap();
    let existing = Arc::new(Mutex::new(HashSet::new()));
    let project = Uuid::now_v7();
    existing.lock().unwrap().insert((workspace, project));
    let targets = LinkTargets::default().with(FakeProjects {
        existing: existing.clone(),
    });
    assert_eq!(targets.entity_types(), vec!["page", "project"]);

    let app = build_router(
        AppState::new(db.clone(), test_auth(), &RateLimitConfig::default())
            .with_link_targets(targets.clone()),
    );
    let ws = Ws {
        client: Client::from_app(app, Some(&session.access)),
        base: format!("/api/v1/workspaces/{ws_id}"),
    };

    // Página de proyecto: adjunta a una entidad de otro módulo.
    let attached = ws
        .create_page(
            json!({ "title": "Plan", "attached_to": { "type": "project", "id": project } }),
        )
        .await;
    assert_eq!(attached["attached_to"]["type"], "project");
    let attached_id = attached["id"].as_str().unwrap().to_owned();
    assert_eq!(
        ws.ids(&format!(
            "/pages?attached_to_type=project&attached_to_id={project}"
        ))
        .await,
        vec![attached_id.clone()]
    );
    let (status, _) = ws
        .client
        .post(
            &format!("{}/pages", ws.base),
            json!({ "attached_to": { "type": "project", "id": Uuid::now_v7() } }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // El proyecto enlaza una página; la página menciona al proyecto.
    let page = ws.page("Notas", None).await;
    let (status, link) = ws
        .client
        .post(
            &format!("{}/links", ws.base),
            json!({ "source": { "type": "project", "id": project },
                    "target": { "type": "page", "id": page } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{link}");
    let (_, backlinks) = ws
        .client
        .get(&format!("{}/pages/{page}/backlinks", ws.base))
        .await;
    assert_eq!(
        backlinks["data"][0]["source_title"],
        format!("Project {project}")
    );
    let (status, _) = ws
        .blocks(
            &page,
            json!([{ "op": "insert", "type": "mention",
                     "content": { "target_type": "project", "target_id": project } }]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // Otra página desaparece sin pasar por la API (como haría una entidad ajena).
    let doomed = ws.page("Efímera", None).await;
    ws.client
        .post(
            &format!("{}/links", ws.base),
            json!({ "source": { "type": "page", "id": page },
                    "target": { "type": "page", "id": doomed } }),
        )
        .await;
    sqlx::query("DELETE FROM pages WHERE id = $1")
        .bind(Uuid::parse_str(&doomed).unwrap())
        .execute(&db)
        .await
        .unwrap();

    let count = || async {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM entity_links")
            .fetch_one(&db)
            .await
            .unwrap()
    };
    assert_eq!(count().await, 3);

    // Mientras el proyecto exista, la limpieza solo quita el enlace a la página borrada.
    run_cleanup(&db, targets.clone(), 0).await;
    assert_eq!(count().await, 2);

    // El proyecto desaparece: sus enlaces y la adjunción se limpian.
    existing.lock().unwrap().clear();
    let (_, before) = ws
        .client
        .get(&format!("{}/pages/{page}/backlinks", ws.base))
        .await;
    assert!(
        before["data"].as_array().unwrap().is_empty(),
        "unresolvable sources are hidden before the job runs"
    );
    run_cleanup(&db, targets.clone(), 1).await;
    assert_eq!(count().await, 0);
    let (_, page_view) = ws
        .client
        .get(&format!("{}/pages/{attached_id}", ws.base))
        .await;
    assert!(page_view["attached_to"].is_null());

    // Con un registro que no conoce `project`, sus enlaces se conservan.
    existing.lock().unwrap().insert((workspace, project));
    ws.client
        .post(
            &format!("{}/links", ws.base),
            json!({ "source": { "type": "project", "id": project },
                    "target": { "type": "page", "id": page } }),
        )
        .await;
    run_cleanup(&db, LinkTargets::default(), 2).await;
    assert_eq!(count().await, 1);
}

#[sqlx::test]
async fn openapi_documents_the_pages_routes(db: PgPool) {
    let (status, doc) = Client::new(&db).get("/api/v1/openapi.json").await;
    assert_eq!(status, StatusCode::OK);
    for path in [
        "/api/v1/workspaces/{workspace_id}/pages",
        "/api/v1/workspaces/{workspace_id}/pages/{id}",
        "/api/v1/workspaces/{workspace_id}/pages/{id}/restore",
        "/api/v1/workspaces/{workspace_id}/pages/{id}/children",
        "/api/v1/workspaces/{workspace_id}/pages/{id}/blocks",
        "/api/v1/workspaces/{workspace_id}/pages/{id}/backlinks",
        "/api/v1/workspaces/{workspace_id}/links",
        "/api/v1/workspaces/{workspace_id}/links/{id}",
        "/api/v1/workspaces/{workspace_id}/search",
    ] {
        assert!(doc["paths"].get(path).is_some(), "{path} missing");
    }
    assert!(doc["components"]["schemas"].get("BlockOperation").is_some());
}

#[sqlx::test]
async fn search_snippets_escape_block_html(db: PgPool) {
    let (_, ws) = personal(&db, "search-xss@example.com").await;
    let page = ws.page("Notas", None).await;
    let (status, _) = ws
        .blocks(
            &page,
            json!([paragraph(
                &Uuid::now_v7(),
                "<img src=x onerror=alert(1)> \"banco\" & más"
            )]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (_, body) = ws.client.get(&format!("{}/search?q=banco", ws.base)).await;
    let snippet = body["data"][0]["snippet"].as_str().unwrap();
    // Las únicas etiquetas que quedan son las de resaltado.
    let without_marks = snippet.replace("<b>", "").replace("</b>", "");
    assert!(
        !without_marks.contains('<') && !without_marks.contains('>'),
        "{snippet}"
    );
    assert!(snippet.contains("&gt;"), "{snippet}");
    assert!(snippet.contains("&quot;<b>banco</b>&quot;"), "{snippet}");
    assert!(snippet.contains("&amp;"), "{snippet}");
}

#[sqlx::test]
async fn a_block_id_used_in_another_workspace_reveals_nothing(db: PgPool) {
    let (_, mine) = personal(&db, "block-id-a@example.com").await;
    let (_, theirs) = personal(&db, "block-id-b@example.com").await;
    let shared_id = Uuid::now_v7();
    let their_page = theirs.page("Suya", None).await;
    let (status, _) = theirs
        .blocks(&their_page, json!([paragraph(&shared_id, "secreto")]))
        .await;
    assert_eq!(status, StatusCode::OK);

    // El mismo id en otro workspace se acepta: no hay forma de saber que existe.
    let my_page = mine.page("Mía", None).await;
    let (status, body) = mine
        .blocks(&my_page, json!([paragraph(&shared_id, "mío")]))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Dentro del mismo workspace sigue siendo único.
    let other_page = mine.page("Otra", None).await;
    let (status, _) = mine
        .blocks(&other_page, json!([paragraph(&shared_id, "repetido")]))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
}
