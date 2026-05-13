//! Unified error type that maps to HTTP responses.
//!
//! Every handler returns `Result<impl IntoResponse, AppError>`.
//! `AppError` implements `IntoResponse` so axum converts it automatically.

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use thiserror::Error;

#[derive(Debug, Error)]
#[allow(dead_code)]
pub enum AppError {
    /// 400 Bad Request — caller sent malformed input.
    #[error("bad request: {0}")]
    BadRequest(String),

    /// 404 Not Found — resource does not exist.
    #[error("not found: {0}")]
    NotFound(String),

    /// 409 Conflict — e.g. model already downloading.
    #[error("conflict: {0}")]
    Conflict(String),

    /// 422 Unprocessable Entity — valid format, invalid semantics.
    #[error("unprocessable: {0}")]
    Unprocessable(String),

    /// 500 Internal Server Error — unexpected failures.
    #[error("internal error: {0}")]
    Internal(#[from] anyhow::Error),

    /// 503 Service Unavailable — optional subsystem not configured.
    #[error("service unavailable: {0}")]
    ServiceUnavailable(String),
}

impl AppError {
    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self::BadRequest(msg.into())
    }
    pub fn not_found(msg: impl Into<String>) -> Self {
        Self::NotFound(msg.into())
    }
    pub fn internal(msg: impl Into<String>) -> Self {
        Self::Internal(anyhow::anyhow!(msg.into()))
    }
    pub fn service_unavailable(msg: impl Into<String>) -> Self {
        Self::ServiceUnavailable(msg.into())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, "BAD_REQUEST"),
            Self::NotFound(_) => (StatusCode::NOT_FOUND, "NOT_FOUND"),
            Self::Conflict(_) => (StatusCode::CONFLICT, "CONFLICT"),
            Self::Unprocessable(_) => (StatusCode::UNPROCESSABLE_ENTITY, "UNPROCESSABLE_ENTITY"),
            Self::Internal(_) => (StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_SERVER_ERROR"),
            Self::ServiceUnavailable(_) => (StatusCode::SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE"),
        };
        let body = Json(json!({
            "error": {
                "code":    code,
                "message": self.to_string(),
            }
        }));
        (status, body).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(err: AppError) -> StatusCode {
        err.into_response().status()
    }

    #[test]
    fn bad_request_is_400() {
        assert_eq!(
            status(AppError::bad_request("oops")),
            StatusCode::BAD_REQUEST
        );
    }

    #[test]
    fn not_found_is_404() {
        assert_eq!(status(AppError::not_found("gone")), StatusCode::NOT_FOUND);
    }

    #[test]
    fn conflict_is_409() {
        assert_eq!(
            status(AppError::Conflict("clash".into())),
            StatusCode::CONFLICT
        );
    }

    #[test]
    fn unprocessable_is_422() {
        assert_eq!(
            status(AppError::Unprocessable("bad".into())),
            StatusCode::UNPROCESSABLE_ENTITY,
        );
    }

    #[test]
    fn internal_is_500() {
        assert_eq!(
            status(AppError::internal("boom")),
            StatusCode::INTERNAL_SERVER_ERROR
        );
    }
}
