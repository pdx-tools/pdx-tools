use anyhow::{Context, Result};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbaImage};
use std::io::Cursor;
use std::path::PathBuf;

pub mod error;
pub mod rust;

pub use error::ImageError;
pub use rust::RustImageProcessor;

pub trait ImageProcessor: Sync {
    fn convert(&self, request: ConvertRequest<'_>) -> Result<()>;
    fn montage(&self, request: MontageRequest) -> Result<()>;
}

/// Decode an image file's bytes. A built-in format named by the path's
/// extension wins, as TGA has no signature to sniff; any other file, such as a
/// DDS texture, is identified by its signature.
pub fn decode(data: &[u8], path: &str) -> Result<DynamicImage> {
    image_extras::register();
    let mut reader = ImageReader::new(Cursor::new(data));
    match ImageFormat::from_path(path) {
        Ok(format) if format.reading_enabled() => reader.set_format(format),
        _ => reader = reader.with_guessed_format()?,
    }
    let mut decoder = reader
        .into_decoder()
        .with_context(|| format!("unable to decode image: {path}"))?;
    let orientation = decoder
        .orientation()
        .with_context(|| format!("unable to read image orientation: {path}"))?;
    let mut image = DynamicImage::from_decoder(decoder)
        .with_context(|| format!("unable to read image: {path}"))?;
    image.apply_orientation(orientation);
    Ok(image)
}

#[derive(Debug, Clone)]
pub struct ConvertRequest<'a> {
    pub image: &'a DynamicImage,
    pub output_path: PathBuf,
    pub format: OutputFormat,
    pub operation: Option<ImageOperation>,
}

#[derive(Debug)]
pub struct MontageRequest {
    pub images: Vec<(String, RgbaImage)>,
    pub output_path: PathBuf,
    pub format: OutputFormat,
    pub sizing: MontageSizing,
    pub background: Option<Color>,
    pub additional_args: Vec<String>,
}

/// How a montage maps source images into its cells.
#[derive(Debug, Clone)]
pub enum MontageSizing {
    /// Tile the images at their source size. Nothing is resampled, so no
    /// filter applies, and a single unsuffixed file is written.
    Native,
    /// Scale every image to each of `sizes`, which must not be empty. A lone
    /// size writes an unsuffixed file; several write `{stem}_x{width}.{ext}`
    /// so they can coexist.
    Scaled {
        sizes: Vec<Geometry>,
        filter: ScaleFilter,
    },
    /// Scale every image into each size without enlarging smaller images.
    ScaledDown {
        sizes: Vec<Geometry>,
        filter: ScaleFilter,
    },
}

/// How to resample source images when scaling them into montage cells.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScaleFilter {
    /// Nearest neighbor. Preserves the hard edges of pixel art, but on
    /// continuous-tone art it drops source pixels rather than averaging them,
    /// which mangles fine detail at non-integer ratios.
    Point,
    /// Windowed sinc. The right choice for continuous-tone art such as country
    /// flags, whose emblems are rendered rather than hand-placed pixels.
    Lanczos,
}

#[derive(Debug, Clone)]
pub struct Geometry {
    pub width: u32,
    pub height: u32,
}

impl Geometry {
    pub fn new(width: u32, height: u32) -> Self {
        Self { width, height }
    }
}

#[derive(Debug, Clone)]
pub struct CropGeometry {
    pub width: u32,
    pub height: u32,
    pub x_offset: u32,
    pub y_offset: u32,
}

impl CropGeometry {
    pub fn new(width: u32, height: u32, x_offset: u32, y_offset: u32) -> Self {
        Self {
            width,
            height,
            x_offset,
            y_offset,
        }
    }
}

#[derive(Debug, Clone)]
pub enum Color {
    Rgb(u8, u8, u8),
    Transparent,
    White,
    Black,
}

#[derive(Debug, Clone)]
pub enum OutputFormat {
    Webp { quality: WebpQuality },
    Png,
    Raw,
}

#[derive(Debug, Clone)]
pub enum WebpQuality {
    Lossless,
    Quality(u8),
}

#[derive(Debug, Clone)]
pub struct TileGeometry {
    pub columns: u32,
    pub rows: u32,
}

impl TileGeometry {
    pub fn new(columns: u32, rows: u32) -> Self {
        Self { columns, rows }
    }
}

#[derive(Debug, Clone)]
pub enum ImageOperation {
    Resize(Geometry),
    Crop(CropGeometry),
    Tile(TileGeometry),
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn encode(image: &RgbaImage, format: ImageFormat) -> Vec<u8> {
        let mut data = Cursor::new(Vec::new());
        image.write_to(&mut data, format).unwrap();
        data.into_inner()
    }

    #[test]
    fn decode_picks_the_format_from_the_extension_or_the_signature() {
        let source = RgbaImage::from_pixel(3, 2, Rgba([10, 20, 30, 255]));

        // TGA has no signature, so only the extension identifies it.
        let tga = encode(&source, ImageFormat::Tga);
        assert_eq!(
            decode(&tga, "gfx/flags/FRA.tga").unwrap().into_rgba8(),
            source
        );
        decode(&tga, "gfx/flags/FRA").unwrap_err();

        // A path without a known extension falls back to the signature.
        let png = encode(&source, ImageFormat::Png);
        assert_eq!(decode(&png, "flag").unwrap().into_rgba8(), source);
    }
}
