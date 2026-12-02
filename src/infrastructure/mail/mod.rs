//! Envío de correo saliente.
//!
//! - Desarrollo: SMTP sin TLS hacia Mailpit (`docker compose up -d mailpit`,
//!   interfaz en http://localhost:8025).
//! - Producción: SMTP con STARTTLS hacia OCI Email Delivery
//!   (`smtp.email.<región>.oci.oraclecloud.com:587`) con credenciales SMTP.
//! - Pruebas: buzón en memoria que puede simular fallos.
//!
//! El contenido de los correos nunca se registra en logs: puede llevar tokens.

use std::fmt;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, header::ContentType},
    transport::smtp::authentication::Credentials,
};

use crate::config::{MailConfig, SmtpSecurity};

/// Correo de texto plano listo para enviar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutgoingEmail {
    /// Dirección del destinatario.
    pub to: String,
    /// Asunto.
    pub subject: String,
    /// Cuerpo en texto plano.
    pub text_body: String,
}

/// Fallos al enviar correo.
#[derive(Debug, thiserror::Error)]
pub enum MailError {
    /// No hay SMTP configurado.
    #[error("mail is not configured")]
    Disabled,
    /// Dirección de remitente o destinatario mal formada.
    #[error("invalid email address: {0}")]
    Address(String),
    /// El mensaje no se pudo construir.
    #[error("could not build the message: {0}")]
    Build(String),
    /// El servidor SMTP rechazó o no aceptó el envío.
    #[error("SMTP delivery failed: {0}")]
    Transport(String),
}

/// Canal de envío configurado para la aplicación.
#[derive(Clone)]
pub enum Mailer {
    /// Sin SMTP: las funciones que necesitan correo responden 503.
    Disabled,
    /// Envío real por SMTP.
    Smtp(Arc<SmtpMailer>),
    /// Buzón en memoria para pruebas.
    Memory(Arc<MemoryMailer>),
}

impl fmt::Debug for Mailer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Disabled => f.write_str("Mailer::Disabled"),
            Self::Smtp(_) => f.write_str("Mailer::Smtp"),
            Self::Memory(_) => f.write_str("Mailer::Memory"),
        }
    }
}

impl Mailer {
    /// Construye el mailer a partir de la configuración. `None` lo deja desactivado.
    pub fn from_config(config: Option<&MailConfig>) -> Result<Self, MailError> {
        match config {
            None => Ok(Self::Disabled),
            Some(config) => Ok(Self::Smtp(Arc::new(SmtpMailer::new(config)?))),
        }
    }

    /// Mailer en memoria y su buzón, para inspeccionar lo enviado en pruebas.
    pub fn memory() -> (Self, Arc<MemoryMailer>) {
        let outbox = Arc::new(MemoryMailer::default());
        (Self::Memory(outbox.clone()), outbox)
    }

    /// `true` si se puede enviar correo.
    pub fn is_enabled(&self) -> bool {
        !matches!(self, Self::Disabled)
    }

    /// Envía un correo.
    pub async fn send(&self, email: &OutgoingEmail) -> Result<(), MailError> {
        match self {
            Self::Disabled => Err(MailError::Disabled),
            Self::Smtp(smtp) => smtp.send(email).await,
            Self::Memory(memory) => memory.send(email),
        }
    }
}

/// Transporte SMTP asíncrono.
pub struct SmtpMailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
}

impl SmtpMailer {
    /// Prepara el transporte. No abre conexión hasta el primer envío.
    pub fn new(config: &MailConfig) -> Result<Self, MailError> {
        let from = config
            .from
            .parse::<Mailbox>()
            .map_err(|err| MailError::Address(format!("MAIL_FROM: {err}")))?;

        let builder = match config.security {
            SmtpSecurity::None => {
                AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&config.host)
            }
            SmtpSecurity::StartTls => {
                AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&config.host)
                    .map_err(|err| MailError::Transport(err.to_string()))?
            }
            SmtpSecurity::Tls => AsyncSmtpTransport::<Tokio1Executor>::relay(&config.host)
                .map_err(|err| MailError::Transport(err.to_string()))?,
        }
        .port(config.port)
        .timeout(Some(Duration::from_secs(15)));

        let builder = match (&config.username, &config.password) {
            (Some(user), Some(password)) => {
                builder.credentials(Credentials::new(user.clone(), password.clone()))
            }
            _ => builder,
        };

        Ok(Self {
            transport: builder.build(),
            from,
        })
    }

    async fn send(&self, email: &OutgoingEmail) -> Result<(), MailError> {
        let to = email
            .to
            .parse::<Mailbox>()
            .map_err(|err| MailError::Address(err.to_string()))?;
        let message = Message::builder()
            .from(self.from.clone())
            .to(to)
            .subject(email.subject.clone())
            .header(ContentType::TEXT_PLAIN)
            .body(email.text_body.clone())
            .map_err(|err| MailError::Build(err.to_string()))?;
        self.transport
            .send(message)
            .await
            .map(|_| ())
            .map_err(|err| MailError::Transport(err.to_string()))
    }
}

/// Buzón en memoria. Con [`MemoryMailer::set_failing`] simula un SMTP caído.
#[derive(Debug, Default)]
pub struct MemoryMailer {
    sent: Mutex<Vec<OutgoingEmail>>,
    failing: AtomicBool,
}

impl MemoryMailer {
    /// Correos enviados hasta ahora, en orden.
    pub fn sent(&self) -> Vec<OutgoingEmail> {
        self.sent
            .lock()
            .map(|sent| sent.clone())
            .unwrap_or_default()
    }

    /// Hace que los envíos siguientes fallen (`true`) o vuelvan a funcionar.
    pub fn set_failing(&self, failing: bool) {
        self.failing.store(failing, Ordering::SeqCst);
    }

    fn send(&self, email: &OutgoingEmail) -> Result<(), MailError> {
        if self.failing.load(Ordering::SeqCst) {
            return Err(MailError::Transport("simulated SMTP outage".to_owned()));
        }
        self.sent
            .lock()
            .map_err(|_| MailError::Transport("outbox lock poisoned".to_owned()))?
            .push(email.clone());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn email() -> OutgoingEmail {
        OutgoingEmail {
            to: "ana@example.com".to_owned(),
            subject: "Hola".to_owned(),
            text_body: "Cuerpo".to_owned(),
        }
    }

    #[tokio::test]
    async fn memory_mailer_records_and_can_simulate_outages() {
        let (mailer, outbox) = Mailer::memory();
        mailer.send(&email()).await.unwrap();
        assert_eq!(outbox.sent(), vec![email()]);

        outbox.set_failing(true);
        assert!(matches!(
            mailer.send(&email()).await,
            Err(MailError::Transport(_))
        ));
        assert_eq!(outbox.sent().len(), 1);
    }

    #[tokio::test]
    async fn a_disabled_mailer_refuses_to_send() {
        assert!(!Mailer::Disabled.is_enabled());
        assert!(matches!(
            Mailer::Disabled.send(&email()).await,
            Err(MailError::Disabled)
        ));
    }

    #[test]
    fn smtp_mailer_rejects_a_malformed_sender() {
        let config = MailConfig {
            host: "localhost".to_owned(),
            port: 1025,
            username: None,
            password: None,
            security: SmtpSecurity::None,
            from: "not an address".to_owned(),
        };
        assert!(matches!(
            SmtpMailer::new(&config),
            Err(MailError::Address(_))
        ));
    }
}
