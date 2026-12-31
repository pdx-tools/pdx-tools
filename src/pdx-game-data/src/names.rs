use std::borrow::Cow;

/// English names by localization key
#[derive(Debug, Clone, Default, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub struct Names {
    /// Sorted by key
    entries: Vec<(String, String)>,
}

impl Names {
    pub fn get(&self, key: &str) -> Option<&str> {
        let index = self
            .entries
            .binary_search_by(|(x, _)| x.as_str().cmp(key))
            .ok()?;
        Some(&self.entries[index].1)
    }

    /// The name, or a readable form of the key when the game files have none,
    /// as for a key that a mod adds
    pub fn get_or_key<'a>(&'a self, key: &'a str) -> Cow<'a, str> {
        match self.get(key) {
            Some(name) => Cow::Borrowed(name),
            None => Cow::Owned(readable_key(key)),
        }
    }
}

impl FromIterator<(String, String)> for Names {
    fn from_iter<I: IntoIterator<Item = (String, String)>>(iter: I) -> Self {
        let mut entries: Vec<_> = iter.into_iter().collect();
        entries.sort_unstable();
        entries.dedup_by(|a, b| a.0 == b.0);
        Self { entries }
    }
}

/// A key as words, without the country tag that it can start with:
/// `ROM_local_development_idea` gives "Local development idea".
pub fn readable_key(key: &str) -> String {
    let words = match key.split_once('_') {
        Some((tag, rest)) if tag.len() == 3 && !tag.bytes().any(|b| b.is_ascii_lowercase()) => rest,
        _ => key,
    };
    let mut words = words.replace('_', " ");
    if let Some(first) = words.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_name_is_readable() {
        let names = Names::from_iter([("GER".to_owned(), "Germany".to_owned())]);
        assert_eq!(names.get_or_key("GER"), "Germany");
        assert_eq!(
            names.get_or_key("ROM_local_development_idea"),
            "Local development idea"
        );
        assert_eq!(names.get_or_key("D00"), "D00");
    }
}
