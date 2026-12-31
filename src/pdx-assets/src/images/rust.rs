use super::{
    Color, Geometry, ImageProcessor, MontageRequest, MontageSizing, OutputFormat, ScaleFilter,
    WebpQuality,
};
use anyhow::{Context, Result, bail, ensure};
use image::{
    DynamicImage, ImageFormat, Rgba, RgbaImage,
    imageops::{self, FilterType},
};
use rayon::prelude::*;
use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Default)]
pub struct RustImageProcessor;

impl RustImageProcessor {
    pub fn create() -> Result<Self> {
        Ok(Self)
    }

    fn save_image(image: &DynamicImage, path: &Path, format: &OutputFormat) -> Result<()> {
        match format {
            OutputFormat::Webp { quality } => {
                let converted;
                let rgba = match image {
                    DynamicImage::ImageRgba8(rgba) => rgba,
                    image => {
                        converted = image.to_rgba8();
                        &converted
                    }
                };
                let encoded = encode_webp(rgba, quality)?;
                fs::write(path, encoded)
                    .with_context(|| format!("unable to write WebP: {}", path.display()))?;
            }
            OutputFormat::Png => image
                .save_with_format(path, ImageFormat::Png)
                .with_context(|| format!("unable to write PNG: {}", path.display()))?,
            OutputFormat::Raw => fs::write(path, image.to_rgba8().into_raw())
                .with_context(|| format!("unable to write raw image: {}", path.display()))?,
        }
        Ok(())
    }

    fn create_montage_index(request: &MontageRequest) -> Result<()> {
        let json_path = request.output_path.with_extension("json");
        let mut data = String::from("{\n");
        for (position, (key, _)) in request.images.iter().enumerate() {
            if position > 0 {
                data.push(',');
            }
            data.push_str(&serde_json::to_string(key)?);
            data.push(':');
            data.push_str(&position.to_string());
        }
        data.push_str("\n}");
        fs::write(&json_path, data)
            .with_context(|| format!("unable to write montage index: {}", json_path.display()))?;
        Ok(())
    }

    fn montage_background(background: Option<&Color>) -> Rgba<u8> {
        match background {
            Some(Color::Rgb(red, green, blue)) => Rgba([*red, *green, *blue, 255]),
            None => Rgba([255, 255, 255, 255]),
            Some(Color::Transparent) => Rgba([0, 0, 0, 0]),
            Some(Color::White) => Rgba([255, 255, 255, 255]),
            Some(Color::Black) => Rgba([0, 0, 0, 255]),
        }
    }

    fn alpha_off(additional_args: &[String]) -> Result<bool> {
        let mut alpha_off = false;
        let mut args = additional_args.iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "-alpha" => match args.next().map(String::as_str) {
                    Some(value) if value.eq_ignore_ascii_case("off") => alpha_off = true,
                    Some(value) => bail!("unsupported alpha setting: {value}"),
                    None => bail!("missing value for -alpha"),
                },
                _ => bail!("unsupported montage argument: {arg}"),
            }
        }
        Ok(alpha_off)
    }

    fn native_montage(images: &[&RgbaImage], background: Rgba<u8>) -> Result<RgbaImage> {
        let columns = (images.len() as f64).sqrt().ceil() as usize;
        ensure!(columns > 0, "montage requires at least one image");

        let rows = images.len().div_ceil(columns);
        let mut row_widths = vec![0u32; rows];
        let mut row_heights = vec![0u32; rows];
        for (position, image) in images.iter().enumerate() {
            let row = position / columns;
            row_widths[row] = row_widths[row]
                .checked_add(image.width())
                .context("montage width overflow")?;
            row_heights[row] = row_heights[row].max(image.height());
        }

        let width = row_widths.into_iter().max().unwrap_or(0);
        let height = row_heights.iter().try_fold(0u32, |total, row_height| {
            total
                .checked_add(*row_height)
                .context("montage height overflow")
        })?;
        let mut output = RgbaImage::from_pixel(width, height, background);

        let mut y = 0u32;
        for (row, row_height) in row_heights.iter().enumerate() {
            let mut x = 0u32;
            for image in images.iter().skip(row * columns).take(columns) {
                imageops::overlay(&mut output, *image, i64::from(x), i64::from(y));
                x = x
                    .checked_add(image.width())
                    .context("montage width overflow")?;
            }
            y = y
                .checked_add(*row_height)
                .context("montage height overflow")?;
        }

        Ok(output)
    }

    fn scaled_montage(
        images: &[&RgbaImage],
        size: &Geometry,
        filter: ScaleFilter,
        background: Rgba<u8>,
        allow_upscale: bool,
    ) -> Result<RgbaImage> {
        ensure!(size.width > 0, "montage width must be greater than zero");
        ensure!(size.height > 0, "montage height must be greater than zero");

        let columns = (images.len() as f64).sqrt().ceil() as u32;
        let rows = (images.len() as u32).div_ceil(columns);
        let width = columns
            .checked_mul(size.width)
            .context("montage width overflow")?;
        let height = rows
            .checked_mul(size.height)
            .context("montage height overflow")?;
        let tiles: Vec<Cow<'_, RgbaImage>> = images
            .par_iter()
            .map(|&image| {
                if !allow_upscale && image.width() <= size.width && image.height() <= size.height {
                    Cow::Borrowed(image)
                } else {
                    Cow::Owned(
                        DynamicImage::ImageRgba8(image.clone())
                            .resize(size.width, size.height, filter.filter_type())
                            .into_rgba8(),
                    )
                }
            })
            .collect();

        let mut output = RgbaImage::from_pixel(width, height, background);
        for (position, tile) in tiles.iter().enumerate() {
            let column = position as u32 % columns;
            let row = position as u32 / columns;
            imageops::overlay(
                &mut output,
                tile.as_ref(),
                i64::from(column * size.width),
                i64::from(row * size.height),
            );
        }

        Ok(output)
    }
}

impl ImageProcessor for RustImageProcessor {
    fn montage(&self, mut request: MontageRequest) -> Result<()> {
        ensure!(
            !request.images.is_empty(),
            "montage requires at least one image"
        );
        Self::create_montage_index(&request)?;
        if Self::alpha_off(&request.additional_args)? {
            for (_, image) in &mut request.images {
                for pixel in image.pixels_mut() {
                    pixel[3] = 255;
                }
            }
        }
        let images: Vec<&RgbaImage> = request.images.iter().map(|(_, image)| image).collect();
        let background = Self::montage_background(request.background.as_ref());

        match &request.sizing {
            MontageSizing::Native => {
                let image = Self::native_montage(&images, background)?;
                Self::save_image(
                    &DynamicImage::ImageRgba8(image),
                    &request.output_path,
                    &request.format,
                )
            }
            MontageSizing::Scaled { sizes, filter } => {
                Self::write_scaled_montages(&images, sizes, *filter, background, true, &request)
            }
            MontageSizing::ScaledDown { sizes, filter } => {
                Self::write_scaled_montages(&images, sizes, *filter, background, false, &request)
            }
        }
    }
}

impl RustImageProcessor {
    fn write_scaled_montages(
        images: &[&RgbaImage],
        sizes: &[Geometry],
        filter: ScaleFilter,
        background: Rgba<u8>,
        allow_upscale: bool,
        request: &MontageRequest,
    ) -> Result<()> {
        ensure!(
            !sizes.is_empty(),
            "montage scaling requires at least one size"
        );
        let add_suffix = sizes.len() > 1;
        sizes.par_iter().try_for_each(|size| {
            let image = Self::scaled_montage(images, size, filter, background, allow_upscale)?;
            let output_path = if add_suffix {
                sized_output_path(&request.output_path, size.width)?
            } else {
                request.output_path.clone()
            };
            Self::save_image(
                &DynamicImage::ImageRgba8(image),
                &output_path,
                &request.format,
            )
        })
    }
}

impl ScaleFilter {
    fn filter_type(self) -> FilterType {
        match self {
            ScaleFilter::Point => FilterType::Nearest,
            ScaleFilter::Lanczos => FilterType::Lanczos3,
        }
    }
}

fn sized_output_path(path: &Path, width: u32) -> Result<PathBuf> {
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .context("montage output path has no valid file stem")?;
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .context("montage output path has no valid extension")?;
    Ok(path.with_file_name(format!("{stem}_x{width}.{extension}")))
}

fn encode_webp(image: &RgbaImage, quality: &WebpQuality) -> Result<Vec<u8>> {
    let encoder = webp::Encoder::from_rgba(image.as_raw(), image.width(), image.height());
    let mut config =
        webp::WebPConfig::new().map_err(|_| anyhow::anyhow!("unable to create WebP config"))?;
    // Multithreaded encoding splits the work without changing the output.
    config.thread_level = 1;
    match quality {
        WebpQuality::Lossless => {
            config.lossless = 1;
            config.alpha_compression = 0;
            config.quality = 75.0;
        }
        WebpQuality::Quality(quality) => {
            ensure!(*quality <= 100, "WebP quality must be between 0 and 100");
            config.quality = f32::from(*quality);
            config.filter_strength = 0;
            config.use_sharp_yuv = 1;
        }
    }

    let encoded = encoder
        .encode_advanced(&config)
        .map_err(|error| anyhow::anyhow!("unable to encode WebP: {error:?}"))?;
    Ok(encoded.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scaled_montage_resizes_and_pads_images() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let output = temp.path().join("montage.png");
        RustImageProcessor::create()?.montage(MontageRequest {
            images: vec![
                (
                    String::from("first"),
                    RgbaImage::from_pixel(10, 20, Rgba([255, 0, 0, 255])),
                ),
                (
                    String::from("second"),
                    RgbaImage::from_pixel(20, 10, Rgba([0, 0, 255, 255])),
                ),
            ],
            output_path: output.clone(),
            format: OutputFormat::Png,
            sizing: MontageSizing::Scaled {
                sizes: vec![Geometry::new(8, 8)],
                filter: ScaleFilter::Point,
            },
            background: Some(Color::Rgb(0, 255, 0)),
            additional_args: vec![],
        })?;

        let image = image::open(output)?.to_rgba8();
        assert_eq!((image.width(), image.height()), (16, 8));
        assert_eq!(*image.get_pixel(0, 0), Rgba([255, 0, 0, 255]));
        assert_eq!(*image.get_pixel(4, 0), Rgba([0, 255, 0, 255]));
        assert_eq!(*image.get_pixel(8, 0), Rgba([0, 0, 255, 255]));
        assert_eq!(*image.get_pixel(8, 4), Rgba([0, 255, 0, 255]));
        let index: serde_json::Value =
            serde_json::from_slice(&fs::read(temp.path().join("montage.json"))?)?;
        assert_eq!(index["first"], 0);
        assert_eq!(index["second"], 1);
        Ok(())
    }
}
