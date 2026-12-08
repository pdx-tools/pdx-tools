//! The snapshot of one save, and its binary form. The binary form is the
//! only snapshot data that leaves Rust: JavaScript moves it between workers
//! and does not read it.

use crate::columns::{Columns, DecodeError, Decoder, Encoder};
use crate::{AnalysisError, Game, SnapshotDescriptor};

const MAGIC: [u8; 4] = *b"PDXA";
/// The layout of the header and columns. Raise it when either changes. A
/// snapshot of another format, or of another [`Game::PAYLOAD_VERSION`], is
/// refused as `AnalysisSnapshotVersion`, and a browser that kept it discards
/// it. Readers of earlier formats are needed only once kept snapshots ship.
const FORMAT: u8 = 1;

/// The parser output for one save.
#[derive(Debug, Clone)]
pub struct Observation<G: Game> {
    pub descriptor: SnapshotDescriptor,
    pub detail: G::Detail,
    pub(crate) payload: G::Payload,
}

impl<G: Game> Observation<G> {
    pub fn new(
        descriptor: SnapshotDescriptor,
        detail: G::Detail,
        payload: G::Payload,
    ) -> Result<Self, AnalysisError> {
        G::validate(&payload).map_err(AnalysisError::Payload)?;
        Ok(Self {
            descriptor,
            detail,
            payload,
        })
    }

    pub fn payload(&self) -> &G::Payload {
        &self.payload
    }

    pub fn encode(&self) -> Vec<u8> {
        encode(&self.descriptor, &self.detail, G::PAYLOAD_VERSION, |out| {
            self.payload.encode(out)
        })
    }

    /// Read a snapshot of game `G`. A snapshot of another game gives an
    /// error before its payload is read.
    pub fn decode(bytes: &[u8]) -> Result<Self, AnalysisError> {
        let mut input = Decoder::new(bytes);
        if input.raw(MAGIC.len())? != MAGIC {
            return Err(DecodeError::NotASnapshot.into());
        }
        let [format, version] = input.raw(2)? else {
            return Err(DecodeError::Truncated.into());
        };
        let (format, version) = (*format, *version);
        if format != FORMAT {
            return Err(DecodeError::Version { format, version }.into());
        }
        let descriptor: SnapshotDescriptor = input.serde()?;
        if descriptor.game != G::GAME {
            return Err(AnalysisError::WrongGame { game: G::GAME });
        }
        if version != G::PAYLOAD_VERSION {
            return Err(DecodeError::Version { format, version }.into());
        }
        let detail = input.serde()?;
        let payload = G::Payload::decode(&mut input)?;
        input.finish()?;
        Self::new(descriptor, detail, payload)
    }
}

pub(crate) fn encode(
    descriptor: &SnapshotDescriptor,
    detail: &impl serde::Serialize,
    payload_version: u8,
    payload: impl FnOnce(&mut Encoder),
) -> Vec<u8> {
    let mut out = Encoder::new();
    out.raw(&MAGIC);
    out.raw(&[FORMAT, payload_version]);
    out.column(&header_bytes(descriptor));
    out.column(&header_bytes(detail));
    payload(&mut out);
    out.finish()
}

/// Postcard cannot fail on the headers: they have no maps of unknown length.
fn header_bytes<T: serde::Serialize>(value: &T) -> Vec<u8> {
    postcard::to_allocvec(value).expect("a snapshot header can be encoded")
}
