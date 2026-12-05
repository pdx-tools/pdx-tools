// There is a large gap in token values where values jump from 2000 to 10000
// (it's always 10000 for some reason). Instead of storing thousands of empty strings
// to index into, they are instead spliced out
pub const BREAKPOINT: u16 = 10000;

#[derive(Debug)]
pub struct FlatResolver<'a> {
    values: Vec<&'a str>,

    // The index where the data after the gap starts
    breakpoint: u16,
}

impl<'a> FlatResolver<'a> {
    pub const fn empty() -> Self {
        FlatResolver {
            values: Vec::new(),
            breakpoint: 0,
        }
    }

    pub fn from_slice(data: &'a [u8]) -> Self {
        if data.len() < 4 {
            return FlatResolver::empty();
        }

        let breakpoint = u16::from_le_bytes([data[2], data[3]]);
        let data = &data[4..];
        let text = std::str::from_utf8(data).ok();
        let mut values = Vec::new();
        let mut pos = 0;
        while let Some(&len) = data.get(pos) {
            let name = pos + 1..pos + 1 + usize::from(len);
            let Some(bytes) = data.get(name.clone()) else {
                break;
            };
            pos = name.end;
            values.push(match text {
                Some(text) => text.get(name).unwrap_or_default(),
                None => std::str::from_utf8(bytes).unwrap_or_default(),
            });
        }

        Self { values, breakpoint }
    }
}

impl jomini::binary::TokenResolver for FlatResolver<'_> {
    fn resolve(&self, token: u16) -> Option<&str> {
        if token < self.breakpoint {
            self.values
                .get(usize::from(token))
                .and_then(|x| (!x.is_empty()).then_some(*x))
        } else if token >= BREAKPOINT {
            self.values
                .get(usize::from(token - BREAKPOINT) + usize::from(self.breakpoint))
                .and_then(|x| (!x.is_empty()).then_some(*x))
        } else {
            None
        }
    }

    fn is_empty(&self) -> bool {
        self.values.is_empty()
    }
}

include!(concat!(env!("OUT_DIR"), "/gen_tokens.rs"));

#[cfg(test)]
mod tests {
    use super::*;
    use jomini::binary::TokenResolver;

    fn token_data(breakpoint: u16, values: &[&[u8]]) -> Vec<u8> {
        let mut data = vec![0, 0];
        data.extend_from_slice(&breakpoint.to_le_bytes());
        for value in values {
            data.push(value.len() as u8);
            data.extend_from_slice(value);
        }
        data
    }

    #[test]
    fn resolves_tokens_on_both_sides_of_the_gap() {
        let data = token_data(2, &[b"a", b"b", b"c", b"d"]);
        let resolver = FlatResolver::from_slice(&data);
        assert_eq!(resolver.values.len(), 4);
        assert_eq!(resolver.resolve(1), Some("b"));
        assert_eq!(resolver.resolve(2), None);
        assert_eq!(resolver.resolve(BREAKPOINT + 1), Some("d"));
        assert_eq!(resolver.resolve(BREAKPOINT + 2), None);
    }

    #[test]
    fn tokens_past_a_large_breakpoint_are_unknown() {
        let data = token_data(u16::MAX - 1, &[b"a"]);
        let resolver = FlatResolver::from_slice(&data);
        assert_eq!(resolver.resolve(0), Some("a"));
        assert_eq!(resolver.resolve(u16::MAX), None);
    }

    #[test]
    fn multibyte_tokens_resolve() {
        let data = token_data(2, &["josé".as_bytes(), b"b"]);
        let resolver = FlatResolver::from_slice(&data);
        assert_eq!(resolver.resolve(0), Some("josé"));
        assert_eq!(resolver.resolve(1), Some("b"));
    }

    #[test]
    fn invalid_utf8_tokens_are_unknown() {
        let data = token_data(2, &[b"\xff", b"b"]);
        let resolver = FlatResolver::from_slice(&data);
        assert_eq!(resolver.resolve(0), None);
        assert_eq!(resolver.resolve(1), Some("b"));
    }

    #[test]
    fn tokens_after_truncated_data_are_unknown() {
        let mut data = token_data(3, &[b"a"]);
        data.extend_from_slice(&[5, 1, b'z']);
        let resolver = FlatResolver::from_slice(&data);
        assert_eq!(resolver.resolve(0), Some("a"));
        assert_eq!(resolver.resolve(1), None);
        assert_eq!(resolver.resolve(2), None);
    }
}

#[cfg(all(test, feature = "inline", eu4_tokens))]
mod eu4_tests {
    use super::*;
    use jomini::binary::TokenResolver;

    #[test]
    pub fn test_eu4_resolver() {
        let resolver = Eu4FlatTokens::new();
        assert_eq!(resolver.resolve(0x1b), Some("name"));
        assert_eq!(resolver.resolve(0x3ee), Some("scripted"));
        assert_eq!(resolver.resolve(0x337f), Some("campaign_id"));
        assert_eq!(resolver.resolve(0x3ef), None);
        assert_eq!(resolver.resolve(0x1000), None);
    }
}
