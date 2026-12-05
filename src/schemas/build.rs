use std::{path::Path, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=src/eu4.fbs");

    // If the modification time of the schema is newer than the generated code, regenerate it
    let schema = Path::new("src/eu4.fbs");
    let generated = Path::new("src/eu4_generated.rs");
    if !generated.exists()
        || schema.metadata().unwrap().modified().unwrap()
            > generated.metadata().unwrap().modified().unwrap()
    {
        let status = Command::new("flatc")
            .args(["-o", "src", "--rust", "src/eu4.fbs"])
            .status()
            .expect("flatc to generate a new schema");

        if !status.success() {
            panic!("flatc failed to generate schema");
        }
    }
}
