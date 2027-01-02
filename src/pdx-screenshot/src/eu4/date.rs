use pdx_map::PhysicalSize;

const GLYPH_WIDTH: u32 = 5;
const GLYPH_HEIGHT: u32 = 7;
const LETTER_SPACING: u32 = 1;
const PADDING_X: u32 = 14;
const PADDING_Y: u32 = 10;
const BACKGROUND_ALPHA: u32 = 220;

/// Write a date, white on a black box, over the bottom left corner of an RGBA
/// image. `scale` is the width of a glyph's pixel in the image.
pub(super) fn write_date(date: &str, scale: u32, image: &mut [u8], size: PhysicalSize<u32>) {
    let advance = GLYPH_WIDTH + LETTER_SPACING;
    let text_width = date.len() as u32 * advance - LETTER_SPACING;
    let width = (text_width + PADDING_X * 2) * scale;
    let height = (GLYPH_HEIGHT + PADDING_Y * 2) * scale;
    let top = size.height - height;
    let glyphs: Vec<_> = date.chars().map(glyph_pattern).collect();

    let is_text = |x: u32, y: u32| {
        let (Some(x), Some(y)) = (x.checked_sub(PADDING_X), y.checked_sub(PADDING_Y)) else {
            return false;
        };
        let column = x % advance;
        y < GLYPH_HEIGHT
            && column < GLYPH_WIDTH
            && glyphs
                .get((x / advance) as usize)
                .is_some_and(|rows| rows[y as usize] & (1 << (GLYPH_WIDTH - 1 - column)) != 0)
    };

    let stride = size.width as usize * 4;
    for (y, row) in (0..height).zip(image.chunks_exact_mut(stride).skip(top as usize)) {
        for (x, pixel) in (0..width).zip(row.as_chunks_mut::<4>().0) {
            for channel in &mut pixel[..3] {
                *channel = if is_text(x / scale, y / scale) {
                    255
                } else {
                    ((u32::from(*channel) * (255 - BACKGROUND_ALPHA) + 127) / 255) as u8
                };
            }
            pixel[3] = 255;
        }
    }
}

/// Returns the 5×7 bitmap for `ch`, encoded as one byte per row where the
/// high-order bits describe pixels from left to right. `1` bits become text
/// pixels, `0` bits stay background. The shapes match the classic "Tom Thumb"
/// 5×7 pixel font used in early LCD/LED displays.
fn glyph_pattern(ch: char) -> [u8; GLYPH_HEIGHT as usize] {
    match ch {
        '0' => [
            0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110,
        ],
        '1' => [
            0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
        ],
        '2' => [
            0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111,
        ],
        '3' => [
            0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110,
        ],
        '4' => [
            0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
        ],
        '5' => [
            0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
        ],
        '6' => [
            0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
        ],
        '7' => [
            0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
        ],
        '8' => [
            0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
        ],
        '9' => [
            0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
        ],
        '-' => [
            0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000,
        ],
        _ => [0; GLYPH_HEIGHT as usize],
    }
}
