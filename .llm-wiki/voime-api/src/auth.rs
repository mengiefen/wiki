//! RFC 6750 Bearer Token authentication middleware.
//!
//! Applied via `axum::middleware::from_fn_with_state` to all routes except
//! `GET /health`.
//!
//! # Behaviour
//! - `VOIME_API_TOKEN` **not set** → no-auth mode; all requests pass through.
//!   A warning is logged at startup.
//! - `VOIME_API_TOKEN` **set** → every protected request must include:
//!   ```text
//!   Authorization: Bearer <token>
//!   ```
//!   Comparison is **constant-time** to prevent timing-oracle attacks.
//!
//! # Error responses (RFC 6750 §3.1)
//! | Scenario         | Status | `WWW-Authenticate` value                              |
//! |------------------|--------|-------------------------------------------------------|
//! | Header absent    | 401    | `Bearer realm="voime-api"`                            |
//! | Token wrong      | 401    | `Bearer realm="voime-api", error="invalid_token"`     |
//! | Header malformed | 400    | `Bearer realm="voime-api", error="invalid_request"`   |

use std::sync::Arc;

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderValue, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use subtle::ConstantTimeEq;

use crate::state::AppState;

/// Axum middleware function — registered with `from_fn_with_state`.
pub async fn bearer_auth(
    State(state): State<Arc<AppState>>,
    req: Request<Body>,
    next: Next,
) -> Response {
    // No-auth mode: token not configured → pass every request through.
    let Some(expected) = &state.api_token else {
        return next.run(req).await;
    };

    match extract_bearer(req.headers()) {
        Ok(provided) => {
            // Constant-time comparison — prevents timing-based token oracle.
            if bool::from(provided.as_bytes().ct_eq(expected.as_bytes())) {
                next.run(req).await
            } else {
                err_401(
                    r#"Bearer realm="voime-api", error="invalid_token""#,
                    "invalid_token",
                    "The provided token is invalid.",
                )
            }
        }
        Err(AuthError::Missing) => err_401(
            r#"Bearer realm="voime-api""#,
            "missing_token",
            "Authorization header is required.",
        ),
        Err(AuthError::Malformed) => err_400(),
    }
}

// ── Internals ─────────────────────────────────────────────────────────────────

#[derive(Debug)]
enum AuthError {
    Missing,
    Malformed,
}

/// Extract the raw token from `Authorization: Bearer <token>`.
fn extract_bearer(headers: &axum::http::HeaderMap) -> Result<&str, AuthError> {
    let value = headers
        .get(header::AUTHORIZATION)
        .ok_or(AuthError::Missing)?
        .to_str()
        .map_err(|_| AuthError::Malformed)?;

    value
        .strip_prefix("Bearer ")
        .filter(|t| !t.is_empty())
        .ok_or(AuthError::Malformed)
}

fn err_401(www_auth: &'static str, code: &str, message: &str) -> Response {
    let body = Json(json!({
        "error": { "code": code, "message": message }
    }));
    let mut resp = (StatusCode::UNAUTHORIZED, body).into_response();
    resp.headers_mut().insert(
        header::WWW_AUTHENTICATE,
        HeaderValue::from_static(www_auth),
    );
    resp
}

fn err_400() -> Response {
    let body = Json(json!({
        "error": {
            "code":    "invalid_request",
            "message": "Authorization header is malformed. Expected: Bearer <token>"
        }
    }));
    let mut resp = (StatusCode::BAD_REQUEST, body).into_response();
    resp.headers_mut().insert(
        header::WWW_AUTHENTICATE,
        HeaderValue::from_static(r#"Bearer realm="voime-api", error="invalid_request""#),
    );
    resp
}

#[cfg(test)]
mod tests {
    use super::{extract_bearer, AuthError};
    use axum::http::{header, HeaderMap, HeaderValue};

    fn map_with_auth(value: &str) -> HeaderMap {
        let mut m = HeaderMap::new();
        m.insert(
            header::AUTHORIZATION,
            HeaderValue::from_str(value).unwrap(),
        );
        m
    }

    #[test]
    fn no_header_is_missing() {
        assert!(matches!(extract_bearer(&HeaderMap::new()), Err(AuthError::Missing)));
    }

    #[test]
    fn valid_bearer_returns_token() {
        let m = map_with_auth("Bearer secret123");
        assert_eq!(extract_bearer(&m).unwrap(), "secret123");
    }

    #[test]
    fn wrong_scheme_is_malformed() {
        let m = map_with_auth("Basic abc");
        assert!(matches!(extract_bearer(&m), Err(AuthError::Malformed)));
    }

    #[test]
    fn bearer_with_empty_token_is_malformed() {
        let m = map_with_auth("Bearer ");
        assert!(matches!(extract_bearer(&m), Err(AuthError::Malformed)));
    }

    #[test]
    fn bare_bearer_keyword_is_malformed() {
        // "Bearer" without a space or token — strip_prefix("Bearer ") fails.
        let m = map_with_auth("Bearer");
        assert!(matches!(extract_bearer(&m), Err(AuthError::Malformed)));
    }
}
