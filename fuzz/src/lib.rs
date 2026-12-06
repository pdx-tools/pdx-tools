//! Fuzz targets for the code in pdx-tools that consumes uploaded saves.
//!
//! The low-level save parsers live in jomini, which has fuzz targets of its
//! own. The targets here cover what pdx-tools builds on top of them:
//!
//! - `save_codec`: the upload and download re-encoding of saves
//!   (`pdx-save-codec`), with a round trip check.
//! - `eu4_upload`: the EU4 parse that the API server runs on an upload
//!   (`applib::parser::parse_save_data`).
//! - `eu4_analysis`: the EU4 analysis that the browser runs on a parsed save
//!   (`eu4app::Eu4Workspace`). A text-aware mutator keeps
//!   plaintext saves well formed so that mutations reach the analysis.
//! - `eu5_upload`: the EU5 metadata parse that the API server runs on an
//!   upload, and the metadata read that the browser runs.
//! - `rawbmp`: the BMP parser for game map files.
//!
//! The EU4 and EU5 targets need the compiled game data and tokens under
//! `assets/` (see `mise run admin:assets:sync` and `mise run tokenize`).
//!
//! Run a target with a nightly toolchain and cargo-fuzz. The arguments after
//! the target go to libFuzzer:
//!
//! ```sh
//! mise run fuzz:run eu4_analysis -dict=eu4.dict -max_len=1000000
//! ```
//!
//! `mise run fuzz:check` lints the targets on the stable toolchain, as CI
//! does. This crate is a workspace of its own, with a `Cargo.lock` that the
//! check keeps in sync.
//!
//! Small plaintext seeds make for fast iterations. The `eu4_seed` example
//! melts and shrinks a real save into one:
//!
//! ```sh
//! cargo run --release --example eu4_seed -- in.eu4 corpus/eu4_analysis/seed.eu4
//! ```

pub mod text;
