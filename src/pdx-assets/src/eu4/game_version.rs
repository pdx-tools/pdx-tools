use anyhow::{Result, bail};

/// The minor of an EU4 1.x version, like 37 of `1.37` or `v1.37.2`
pub fn parse_minor(version: &str) -> Result<u16> {
    let mut parts = version.trim_start_matches('v').split('.');
    match (parts.next(), parts.next().map(str::parse)) {
        (Some("1"), Some(Ok(minor))) => Ok(minor),
        _ => bail!("{version} is not an EU4 1.x version"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_minor_is_the_second_component_of_a_1x_version() {
        assert_eq!(parse_minor("1.37").unwrap(), 37);
        assert_eq!(parse_minor("v1.29.4").unwrap(), 29);
        parse_minor("2.0").unwrap_err();
        parse_minor("1").unwrap_err();
    }
}
