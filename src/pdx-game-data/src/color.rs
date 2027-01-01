use pdx_map::Rgb;

/// A color that a tag always has, for a country that neither the save nor the
/// game files give one. It tells the country from its neighbors.
pub fn color_of_tag(tag: &str) -> Rgb {
    let hash = (tag.bytes()).fold(0x811c_9dc5_u32, |x, byte| {
        (x ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    });
    // The low bits of the hash differ most between tags such as D01 and D02.
    let channel = |shift: u32| 70 + ((hash >> shift) & 0x7f) as u8;
    Rgb::new(channel(0), channel(9), channel(18))
}
