//! `voime-api` library — re-exports all modules so the binary and integration
//! tests can import from the compiled library crate.

pub mod audio;
pub mod auth;
pub mod error;
pub mod routes;
pub mod state;
pub mod types;
