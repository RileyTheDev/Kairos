//! Kairos Locker: locks Kairos into Chrome, Edge, Brave and Firefox through
//! browser policy, and undoes it. See notes in docs/architecture/desktop.md.
//!
//! The library holds everything but the window, so the CLI and the tests build
//! without a web view (`cargo test --no-default-features`).

pub mod apply_linux;
pub mod apply_windows;
pub mod cli;
pub mod detect;
pub mod dns;
pub mod elevate;
pub mod changelog;
pub mod fsutil;
pub mod guard;
#[cfg(target_os = "linux")]
pub mod guard_linux;
pub mod guard_loop;
#[cfg(windows)]
pub mod guard_windows;
#[cfg(feature = "gui")]
pub mod gui;
pub mod lockin;
pub mod managed;
pub mod ops;
pub mod open;
pub mod plan;
pub mod registry;
pub mod state;
pub mod update;
#[cfg(windows)]
pub mod winsys;

use serde::Serialize;

pub type Result<T> = std::result::Result<T, String>;

/// What an apply or undo did, value by value.
#[derive(Debug, Default, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Values written (or, on undo, restored or removed).
    pub changed: Vec<String>,
    /// Values that were already as wanted, and so left as they are.
    pub already: Vec<String>,
    /// Values someone changed since Kairos Locker wrote them: not touched.
    pub left_alone: Vec<String>,
    /// What the person still has to do, in plain words.
    pub warnings: Vec<String>,
    /// After undo: browsers where something else still locks Kairos in.
    pub still_locked: Vec<String>,
}
