//! Homelab fork: the Safe to Spend page's settings, shared by every device.

use anyhow::Result;
use serde_json::{Map, Value};
use sqlx::SqlitePool;

use crate::apierror::ApiError;

const MAX_LENGTH: usize = 64 * 1024;
const NOT_AN_OBJECT: &str = "safe to spend settings must be a JSON object";
const TOO_LONG: &str = "safe to spend settings are too long";

pub async fn load(pool: &SqlitePool) -> Result<Option<String>> {
    ensure_table(pool).await?;
    let settings = sqlx::query_scalar::<_, String>("SELECT settings FROM safe_to_spend_settings WHERE id = 1")
        .fetch_optional(pool)
        .await?;
    Ok(settings)
}

pub async fn save(pool: &SqlitePool, settings: &str) -> Result<()> {
    anyhow::ensure!(settings.len() <= MAX_LENGTH, ApiError::bad_input(TOO_LONG));
    anyhow::ensure!(
        serde_json::from_str::<Map<String, Value>>(settings).is_ok(),
        ApiError::bad_input(NOT_AN_OBJECT)
    );
    ensure_table(pool).await?;
    sqlx::query(
        "INSERT INTO safe_to_spend_settings (id, settings) VALUES (1, ?) \
         ON CONFLICT (id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at",
    )
    .bind(settings)
    .execute(pool)
    .await?;
    Ok(())
}

// Not a migration: builds without this table's migration, including upstream's, would then refuse
// to open the database. They ignore a table they do not know.
async fn ensure_table(pool: &SqlitePool) -> Result<()> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS safe_to_spend_settings (\
         id INTEGER PRIMARY KEY CHECK (id = 1), \
         settings TEXT NOT NULL, \
         updated_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')))",
    )
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use tempfile::TempDir;

    use super::{MAX_LENGTH, NOT_AN_OBJECT, TOO_LONG, load, save};
    use crate::database::{dbtest, open_database};

    #[tokio::test]
    async fn starts_empty_and_keeps_only_the_latest_settings() -> Result<()> {
        let pool = dbtest::open().await?;
        assert_eq!(load(&pool).await?, None);
        save(&pool, r#"{"savingsPerPaycheck":100}"#).await?;
        save(&pool, r#"{"savingsPerPaycheck":50}"#).await?;
        assert_eq!(load(&pool).await?.as_deref(), Some(r#"{"savingsPerPaycheck":50}"#));
        Ok(())
    }

    #[tokio::test]
    async fn rejects_anything_but_a_reasonable_json_object() -> Result<()> {
        let pool = dbtest::open().await?;
        for settings in ["", "[]", "null", "{\"a\":"] {
            assert_eq!(
                save(&pool, settings).await.unwrap_err().to_string(),
                NOT_AN_OBJECT,
                "{settings}"
            );
        }
        let long = format!(r#"{{"a":"{}"}}"#, "x".repeat(MAX_LENGTH));
        assert_eq!(save(&pool, &long).await.unwrap_err().to_string(), TOO_LONG);
        assert_eq!(load(&pool).await?, None);
        Ok(())
    }

    #[tokio::test]
    async fn survives_a_restart_without_recording_a_migration() -> Result<()> {
        let directory = TempDir::new()?;
        let path = directory.path().join("tallyo.db");
        let pool = open_database(&path, None).await?;
        let migrations = "SELECT COUNT(*) FROM _sqlx_migrations";
        let before: i64 = sqlx::query_scalar(migrations).fetch_one(&pool).await?;
        save(&pool, r#"{"savingsPerPaycheck":100}"#).await?;
        pool.close().await;

        let pool = open_database(&path, None).await?;
        assert_eq!(load(&pool).await?.as_deref(), Some(r#"{"savingsPerPaycheck":100}"#));
        let after: i64 = sqlx::query_scalar(migrations).fetch_one(&pool).await?;
        assert_eq!(after, before);
        Ok(())
    }
}
