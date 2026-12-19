//! # Structured Command Errors
//!
//! Most commands still return `Result<T, String>`, so the frontend can only
//! show the text. [`AppError`] adds a machine-readable `kind` next to the
//! message and serializes as `{ "kind": "AdminRequired", "message": "..." }`.
//! Commands migrate one at a time (ADR 0015); `From<String>` keeps `?` working
//! on the existing `String`-returning helpers in between.

use serde::ser::{Serialize, SerializeStruct, Serializer};

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum AppError {
    /// The request is incomplete or malformed; retrying will not help.
    #[error("{0}")]
    InvalidInput(String),
    /// The addressed object (adapter, saved state, file) does not exist.
    #[error("{0}")]
    NotFound(String),
    /// A system change failed while the process runs without elevation.
    #[error(
        "Administratorrechte erforderlich – bitte über „Admin-Neustart“ neu starten. Details: {0}"
    )]
    AdminRequired(String),
    /// An external command (PowerShell, net.exe, …) failed.
    #[error("{0}")]
    Command(String),
    /// A remote device rejected the user name or password.
    #[error("{0}")]
    AuthFailed(String),
    /// A remote device accepts TCP on port 22 but does not speak SSH there
    /// (USW Flex Mini and relatives, which use TLS on that port).
    #[error("{0}")]
    NoSsh(String),
}

impl AppError {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::InvalidInput(_) => "InvalidInput",
            Self::NotFound(_) => "NotFound",
            Self::AdminRequired(_) => "AdminRequired",
            Self::Command(_) => "Command",
            Self::AuthFailed(_) => "AuthFailed",
            Self::NoSsh(_) => "NoSsh",
        }
    }

    /// Classifies a failed system command. Without elevation missing rights are
    /// by far the likeliest cause, so the UI can point at the admin restart;
    /// the command still ran, which keeps delegated accounts (for example
    /// "Network Configuration Operators") working.
    pub fn command_failed(message: String) -> Self {
        if crate::system_info::hardware::is_admin() {
            Self::Command(message)
        } else {
            Self::AdminRequired(message)
        }
    }
}

impl From<String> for AppError {
    fn from(message: String) -> Self {
        Self::Command(message)
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_kind_and_message() {
        let json = serde_json::to_value(AppError::NotFound("Adapter fehlt".to_string())).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "kind": "NotFound", "message": "Adapter fehlt" })
        );
    }

    #[test]
    fn admin_required_explains_the_fix_and_keeps_the_details() {
        let message = AppError::AdminRequired("Zugriff verweigert".to_string()).to_string();
        assert!(message.starts_with("Administratorrechte erforderlich"));
        assert!(message.ends_with("Details: Zugriff verweigert"));
    }

    #[test]
    fn plain_string_errors_become_command_errors() {
        let err: AppError = "PowerShell fehlgeschlagen".to_string().into();
        assert_eq!(err.kind(), "Command");
    }
}
