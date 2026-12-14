use std::collections::HashMap;

pub fn parse_superregions(data: &[u8]) -> anyhow::Result<HashMap<String, Vec<String>>> {
    let regions: HashMap<String, Vec<String>> = super::deserialize(data)?;
    let regions = regions.into_iter().map(|(key, val)| {
        let regions = val.into_iter().filter(|x| x.contains("_region"));
        (key, regions.collect())
    });
    Ok(regions.collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    pub fn test_parse_superregions() {
        let data = br#"
persia_superregion = {

	restrict_charter		# harder to get TC here.

	khorasan_region
	persia_region
	caucasia_region
}
        "#;

        let superregions = parse_superregions(&data[..]).unwrap();
        let persia = vec![
            String::from("khorasan_region"),
            String::from("persia_region"),
            String::from("caucasia_region"),
        ];

        assert_eq!(superregions.get("persia_superregion").unwrap(), &persia);
    }
}
