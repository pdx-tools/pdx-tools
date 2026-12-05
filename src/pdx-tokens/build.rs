use std::{
    env,
    fs::File,
    io::{BufWriter, Write},
    path::Path,
};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let inline = env::var_os("CARGO_FEATURE_INLINE").is_some();

    let out_path = Path::new(&env::var("OUT_DIR").unwrap()).join("gen_tokens.rs");
    let mut writer = BufWriter::new(File::create(out_path).unwrap());

    if !Path::new("../../assets/tokens").exists() {
        std::fs::create_dir_all("../../assets/tokens").expect("to create assets/tokens directory");
    }

    for game in &["eu4", "eu5", "ck3", "hoi4", "imperator", "vic3"] {
        let mut pascal = String::from(*game);
        pascal.get_mut(0..1).unwrap().make_ascii_uppercase();
        let path = format!("../../assets/tokens/{game}-raw.bin");
        let tokens = Path::new(&path);
        if !tokens.exists() {
            // Create an empty file so that cargo has something to watch
            std::fs::File::create(&path).expect("to create empty token file");
        }
        let has_data = std::fs::metadata(tokens)
            .map(|m| m.len() > 0)
            .unwrap_or(false);

        if inline {
            println!("cargo:rerun-if-changed=../../assets/tokens/{game}-raw.bin");
        }
        let token_path = if has_data {
            tokens
                .canonicalize()
                .unwrap()
                .display()
                .to_string()
                .replace('\\', "/")
        } else {
            String::from("")
        };

        writeln!(
            writer,
            r#"
#[cfg(feature = "inline")]
#[derive(Debug)]
pub struct {pascal}FlatTokens {{
    resolver: FlatResolver<'static>,
}}

#[cfg(feature = "inline")]
impl {pascal}FlatTokens {{
    #[cfg({game}_tokens)]
    pub fn new() -> Self {{
        let data = include_bytes!("{token_path}");
        Self {{
            resolver: FlatResolver::from_slice(data),
        }}
    }}

    #[cfg(not({game}_tokens))]
    pub fn new() -> Self {{
        Self {{
            resolver: FlatResolver::empty(),
        }}
    }}

    pub fn resolver(&self) -> &FlatResolver<'static> {{
        &self.resolver
    }}
}}

#[cfg(feature = "inline")]
impl Default for {pascal}FlatTokens {{
    fn default() -> Self {{
        Self::new()
    }}
}}

#[cfg(feature = "inline")]
impl jomini::binary::TokenResolver for {pascal}FlatTokens {{
    fn resolve(&self, token: u16) -> Option<&str> {{
        self.resolver.resolve(token)
    }}
}}
"#
        )
        .unwrap();

        println!("cargo::rustc-check-cfg=cfg({game}_tokens)");
        if has_data {
            println!("cargo:rustc-cfg={game}_tokens");
        }
    }
}
