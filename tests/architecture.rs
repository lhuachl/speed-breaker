//! Límites del monolito modular, comprobados sobre el código fuente:
//!
//! 1. Un módulo solo usa otro a través de su fachada (`modules::<otro>::application`).
//! 2. `shared` e `infrastructure` no dependen de ningún módulo de negocio.
//! 3. Un módulo no escribe SQL contra tablas de otro. El dueño de una tabla es el
//!    módulo cuyo nombre lleva la migración que la crea
//!    (`<timestamp>_<dueño>[_<detalle>].sql`), salvo los traspasos de
//!    [`OWNERSHIP_OVERRIDES`].
//!
//! Si una regla falla, la salida es colaborar por la fachada del otro módulo, no
//! relajar la prueba.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// Tablas creadas en la migración de un dueño pero que pertenecen a otro.
const OWNERSHIP_OVERRIDES: &[(&str, &str)] = &[
    // El catálogo de divisas se sembró con identity (Fase 2), pero es de Finance.
    ("currencies", "finance"),
];

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn rust_files(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return files;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            files.extend(rust_files(&path));
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            files.push(path);
        }
    }
    files.sort();
    files
}

fn modules() -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(root().join("src/modules"))
        .expect("src/modules")
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// Quita comentarios de línea para no tropezar con documentación.
fn code_lines(source: &str) -> impl Iterator<Item = (usize, &str)> {
    source
        .lines()
        .enumerate()
        .map(|(index, line)| (index + 1, line.split("//").next().unwrap_or("")))
}

fn relative(path: &Path) -> String {
    path.strip_prefix(root())
        .unwrap_or(path)
        .display()
        .to_string()
}

#[test]
fn modules_only_use_each_other_through_the_application_facade() {
    let names = modules();
    let mut violations = Vec::new();

    for own in &names {
        for file in rust_files(&root().join("src/modules").join(own)) {
            let source = fs::read_to_string(&file).unwrap();
            for (line_no, line) in code_lines(&source) {
                for other in names.iter().filter(|name| *name != own) {
                    let needle = format!("modules::{other}::");
                    for (start, _) in line.match_indices(&needle) {
                        let rest = &line[start + needle.len()..];
                        if !rest.starts_with("application") {
                            violations.push(format!(
                                "{}:{line_no}: {} -> {}",
                                relative(&file),
                                own,
                                line.trim()
                            ));
                        }
                    }
                    let grouped = format!("modules::{other}::{{");
                    if line.contains(&grouped) {
                        violations.push(format!(
                            "{}:{line_no}: grouped import of {other}: {}",
                            relative(&file),
                            line.trim()
                        ));
                    }
                }
            }
        }
    }

    assert!(
        violations.is_empty(),
        "cross-module access must go through `application`:\n{}",
        violations.join("\n")
    );
}

#[test]
fn shared_and_infrastructure_do_not_depend_on_business_modules() {
    let mut violations = Vec::new();
    for dir in ["src/shared", "src/infrastructure"] {
        for file in rust_files(&root().join(dir)) {
            let source = fs::read_to_string(&file).unwrap();
            for (line_no, line) in code_lines(&source) {
                if line.contains("crate::modules") || line.contains("speed_breaker::modules") {
                    violations.push(format!("{}:{line_no}: {}", relative(&file), line.trim()));
                }
            }
        }
    }
    assert!(
        violations.is_empty(),
        "lower layers must not import business modules:\n{}",
        violations.join("\n")
    );
}

/// Dueño de cada tabla según la migración que la crea.
fn table_owners() -> BTreeMap<String, String> {
    let modules = modules();
    let mut owners = BTreeMap::new();
    let mut migrations: Vec<PathBuf> = fs::read_dir(root().join("migrations"))
        .expect("migrations")
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "sql"))
        .collect();
    migrations.sort();

    for path in migrations {
        let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
        let owner = migration_owner(&stem, &modules);
        let sql = fs::read_to_string(&path).unwrap().to_lowercase();
        for chunk in sql.split("create table").skip(1) {
            let name = chunk
                .trim_start()
                .trim_start_matches("if not exists")
                .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .find(|part| !part.is_empty())
                .unwrap()
                .to_owned();
            owners.entry(name).or_insert_with(|| owner.clone());
        }
    }
    for (table, owner) in OWNERSHIP_OVERRIDES {
        owners.insert((*table).to_owned(), (*owner).to_owned());
    }
    owners
}

/// `<timestamp>_<dueño>[_<detalle>]`: el dueño es el módulo más largo que encaja
/// (así `time_tracking_entries` es de `time_tracking`) o, si no es un módulo, el
/// primer segmento (`jobs`, `idempotency`).
fn migration_owner(stem: &str, modules: &[String]) -> String {
    let rest = stem.split_once('_').map_or(stem, |(_, rest)| rest);
    modules
        .iter()
        .filter(|module| rest == module.as_str() || rest.starts_with(&format!("{module}_")))
        .max_by_key(|module| module.len())
        .cloned()
        .unwrap_or_else(|| rest.split('_').next().unwrap_or(rest).to_owned())
}

fn references_table(sql_line: &str, table: &str) -> bool {
    let lower = sql_line.to_lowercase();
    ["from", "join", "into", "update", "table"]
        .iter()
        .any(|keyword| {
            let mut words = lower
                .split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .filter(|word| !word.is_empty())
                .peekable();
            while let Some(word) = words.next() {
                if word == *keyword && words.peek() == Some(&table) {
                    return true;
                }
            }
            false
        })
}

#[test]
fn modules_do_not_query_tables_owned_by_others() {
    let owners = table_owners();
    let mut violations = Vec::new();

    for own in modules() {
        for file in rust_files(&root().join("src/modules").join(&own)) {
            let source = fs::read_to_string(&file).unwrap();
            for (line_no, line) in code_lines(&source) {
                for (table, owner) in &owners {
                    if owner != &own && references_table(line, table) {
                        violations.push(format!(
                            "{}:{line_no}: {own} touches `{table}` (owned by {owner})",
                            relative(&file)
                        ));
                    }
                }
            }
        }
    }

    assert!(
        violations.is_empty(),
        "modules must not query tables they do not own:\n{}",
        violations.join("\n")
    );
}

#[test]
fn the_ownership_map_matches_the_migrations() {
    let owners = table_owners();
    assert_eq!(owners.get("users").map(String::as_str), Some("identity"));
    assert_eq!(owners.get("jobs").map(String::as_str), Some("jobs"));
    assert_eq!(
        owners.get("currencies").map(String::as_str),
        Some("finance")
    );
    let modules = vec!["identity".to_owned(), "time_tracking".to_owned()];
    assert_eq!(
        migration_owner("20261203000100_time_tracking_timers", &modules),
        "time_tracking"
    );
    assert_eq!(
        migration_owner("20261123000100_identity", &modules),
        "identity"
    );
    assert_eq!(migration_owner("20261202000100_jobs", &modules), "jobs");
    assert!(references_table("SELECT 1 FROM users u", "users"));
    assert!(references_table("  JOIN workspaces w ON", "workspaces"));
    assert!(!references_table("SELECT users_count FROM stats", "users"));
}
