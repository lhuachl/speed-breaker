//! Importes monetarios. Un importe siempre lleva su divisa; sumar divisas
//! distintas es un error de dominio, nunca una conversión implícita.

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::shared::errors::AppError;

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
/// Código de divisa validado: ISO 4217 o una divisa propia del workspace.
pub struct CurrencyCode(String);

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
/// Errores de importes y divisas.
pub enum MoneyError {
    #[error("invalid currency code: {0}")]
    /// El código de divisa no tiene un formato válido.
    InvalidCurrencyCode(String),
    #[error("currency mismatch: {left} vs {right}")]
    /// Se intentó operar con divisas distintas.
    CurrencyMismatch {
        /// Divisa del primer operando.
        left: String,
        /// Divisa del segundo operando.
        right: String,
    },
}

impl From<MoneyError> for AppError {
    fn from(err: MoneyError) -> Self {
        let field = match &err {
            MoneyError::InvalidCurrencyCode(_) => "currency",
            MoneyError::CurrencyMismatch { .. } => "currency",
        };
        AppError::invalid_field(field, &err.to_string())
    }
}

impl CurrencyCode {
    /// Códigos ISO 4217 (3 letras) o divisas personalizadas de 3 a 16
    /// caracteres en mayúsculas, dígitos o guion bajo, que empiezan por letra.
    pub fn new(raw: &str) -> Result<Self, MoneyError> {
        let len = raw.chars().count();
        let well_formed = (3..=16).contains(&len)
            && raw.chars().next().is_some_and(|c| c.is_ascii_uppercase())
            && raw
                .chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
        if well_formed {
            Ok(Self(raw.to_owned()))
        } else {
            Err(MoneyError::InvalidCurrencyCode(raw.to_owned()))
        }
    }

    /// Código como texto.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for CurrencyCode {
    type Error = MoneyError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(&value)
    }
}

impl From<CurrencyCode> for String {
    fn from(code: CurrencyCode) -> Self {
        code.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Importe con su divisa. Las operaciones fallan si las divisas no coinciden.
pub struct Money {
    /// Serializado como cadena decimal para no perder precisión en JSON.
    #[serde(with = "rust_decimal::serde::str")]
    amount: Decimal,
    currency: CurrencyCode,
}

impl Money {
    /// Crea un importe.
    pub fn new(amount: Decimal, currency: CurrencyCode) -> Self {
        Self { amount, currency }
    }

    /// Cantidad decimal.
    pub fn amount(&self) -> Decimal {
        self.amount
    }

    /// Divisa del importe.
    pub fn currency(&self) -> &CurrencyCode {
        &self.currency
    }

    /// Suma dos importes de la misma divisa.
    pub fn checked_add(&self, other: &Money) -> Result<Money, MoneyError> {
        self.ensure_same_currency(other)?;
        Ok(Money::new(
            self.amount + other.amount,
            self.currency.clone(),
        ))
    }

    /// Resta dos importes de la misma divisa.
    pub fn checked_sub(&self, other: &Money) -> Result<Money, MoneyError> {
        self.ensure_same_currency(other)?;
        Ok(Money::new(
            self.amount - other.amount,
            self.currency.clone(),
        ))
    }

    fn ensure_same_currency(&self, other: &Money) -> Result<(), MoneyError> {
        if self.currency == other.currency {
            Ok(())
        } else {
            Err(MoneyError::CurrencyMismatch {
                left: self.currency.0.clone(),
                right: other.currency.0.clone(),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    fn usd(amount: &str) -> Money {
        Money::new(
            Decimal::from_str(amount).unwrap(),
            CurrencyCode::new("USD").unwrap(),
        )
    }

    #[test]
    fn accepts_iso_and_custom_codes() {
        assert!(CurrencyCode::new("USD").is_ok());
        assert!(CurrencyCode::new("HORAS").is_ok());
        assert!(CurrencyCode::new("PUNTO_XP").is_ok());
    }

    #[test]
    fn rejects_malformed_codes() {
        for bad in [
            "us",
            "usd",
            "1USD",
            "US D",
            "",
            "ÑANDÚ",
            "ABCDEFGHIJKLMNOPQ",
        ] {
            assert!(CurrencyCode::new(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn adds_same_currency_exactly() {
        let total = usd("0.10").checked_add(&usd("0.20")).unwrap();
        assert_eq!(total.amount(), Decimal::from_str("0.30").unwrap());
    }

    #[test]
    fn refuses_to_mix_currencies() {
        let eur = Money::new(
            Decimal::from_str("1").unwrap(),
            CurrencyCode::new("EUR").unwrap(),
        );
        assert!(matches!(
            usd("1").checked_add(&eur),
            Err(MoneyError::CurrencyMismatch { .. })
        ));
    }

    #[test]
    fn serializes_amount_as_string() {
        let json = serde_json::to_string(&usd("12.50")).unwrap();
        assert_eq!(json, r#"{"amount":"12.50","currency":"USD"}"#);
    }
}
