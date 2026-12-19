//! Consolidated integration test binary for `openscale-app`.
//!
//! Keeping all integration suites under a single Cargo integration test target
//! avoids compiling and linking 5 separate test binaries on every rebuild and
//! every `cargo-mutants` mutation.

mod app_service_coverage;
mod app_sync_e2e;
mod common;
mod department_review;
mod move_delivery;
mod rbac_and_audit;
