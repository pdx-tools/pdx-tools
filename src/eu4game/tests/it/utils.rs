pub fn request(name: &str) -> Vec<u8> {
    std::fs::read(pdx_fixtures::request("eu4", name)).unwrap()
}
