use anyhow::Result;

use super::Resolver;
use crate::safe_to_spend;

impl Resolver {
    pub async fn safe_to_spend_settings(&self) -> Result<Option<String>> {
        safe_to_spend::load(&self.pool).await
    }

    pub async fn set_safe_to_spend_settings(&self, settings: String) -> Result<String> {
        safe_to_spend::save(&self.pool, &settings).await?;
        Ok(settings)
    }
}
