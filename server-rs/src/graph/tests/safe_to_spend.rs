use anyhow::Result;
use serde_json::{Value, json};

use super::{all_scopes, code, seed};
use crate::auth::{ALL_SCOPES, Scope};

const READ: &str = "{ safeToSpendSettings }";
const WRITE: &str = "mutation($settings: String!) { setSafeToSpendSettings(settings: $settings) }";

#[tokio::test]
async fn safe_to_spend_settings_round_trip() -> Result<()> {
    let fixture = seed().await?;
    let (data, errors) = fixture.execute(READ, all_scopes()).await?;
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(data["safeToSpendSettings"], Value::Null);

    let settings = r#"{"savingsPerPaycheck":100}"#;
    let (data, errors) = fixture
        .execute_with(WRITE, all_scopes(), json!({"settings": settings}))
        .await?;
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(data["setSafeToSpendSettings"], settings);
    let (data, _) = fixture.execute(READ, all_scopes()).await?;
    assert_eq!(data["safeToSpendSettings"], settings);

    let (_, errors) = fixture
        .execute_with(WRITE, all_scopes(), json!({"settings": "[]"}))
        .await?;
    assert_eq!(code(&errors[0]), "BAD_USER_INPUT");
    Ok(())
}

#[tokio::test]
async fn safe_to_spend_settings_need_wealth_scopes() -> Result<()> {
    let fixture = seed().await?;
    let without = |denied: Scope| {
        ALL_SCOPES
            .iter()
            .copied()
            .filter(|scope| *scope != denied)
            .collect::<Vec<_>>()
    };
    let (_, errors) = fixture.execute(READ, without("read:wealth".parse()?)).await?;
    assert_eq!(errors[0].message, "forbidden: read:wealth access required");
    let (_, errors) = fixture
        .execute_with(WRITE, without("write:wealth".parse()?), json!({"settings": "{}"}))
        .await?;
    assert_eq!(errors[0].message, "forbidden: write:wealth access required");
    let (data, _) = fixture.execute(READ, all_scopes()).await?;
    assert_eq!(data["safeToSpendSettings"], Value::Null);
    Ok(())
}
