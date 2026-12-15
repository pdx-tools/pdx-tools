use crate::columns::{Columns, DecodeError, Encoder};
use crate::snapshot::encode;
use crate::{Descriptor, Game, Observation, Registry, SnapshotDescriptor};
use jomini::common::PdsDate;
use serde::Serialize;
use std::fmt;

/// A snapshot in the store. It does not change.
#[derive(Debug)]
pub struct Snapshot<G: Game> {
    descriptor: SnapshotDescriptor,
    detail: G::Detail,
    payload: G::Payload,
}

impl<G: Game> Snapshot<G> {
    pub fn descriptor(&self) -> &SnapshotDescriptor {
        &self.descriptor
    }

    pub fn detail(&self) -> &G::Detail {
        &self.detail
    }

    pub fn payload(&self) -> &G::Payload {
        &self.payload
    }

    /// The common fields and the game fields.
    pub fn described(&self) -> Descriptor<G::Detail> {
        Descriptor::new(self.descriptor.clone(), self.detail.clone())
    }

    /// The binary form, as the parser gave it.
    pub fn encode(&self) -> Vec<u8> {
        self.encode_with(|payload, out| payload.encode(out))
    }

    /// Encode a narrower payload for a consumer that only needs part of it.
    pub fn encode_with(&self, payload: impl FnOnce(&G::Payload, &mut Encoder)) -> Vec<u8> {
        encode(&self.descriptor, &self.detail, G::PAYLOAD_VERSION, |out| {
            payload(&self.payload, out)
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AnalysisError {
    /// The request is from a generation that a clear or a new worker ended.
    Stale,
    WrongGame {
        game: &'static str,
    },
    Decode(DecodeError),
    Table(crate::TableError),
    InvalidDescriptor,
    OtherCampaign,
    DateConflict {
        date: jomini::common::Date,
    },
    Payload(crate::PayloadError),
    IncompatibleLayout,
    MemoryFull,
    Missing,
}

/// The error names that JavaScript reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum AnalysisErrorName {
    AnalysisStaleGeneration,
    AnalysisMemoryLimit,
    /// A snapshot of a format or payload version that this build does not read.
    AnalysisSnapshotVersion,
    /// Another snapshot holds the date.
    AnalysisDateConflict,
    Error,
}

impl AnalysisErrorName {
    pub fn as_str(self) -> &'static str {
        match self {
            AnalysisErrorName::AnalysisStaleGeneration => "AnalysisStaleGeneration",
            AnalysisErrorName::AnalysisMemoryLimit => "AnalysisMemoryLimit",
            AnalysisErrorName::AnalysisSnapshotVersion => "AnalysisSnapshotVersion",
            AnalysisErrorName::AnalysisDateConflict => "AnalysisDateConflict",
            AnalysisErrorName::Error => "Error",
        }
    }
}

impl AnalysisError {
    pub fn name(&self) -> AnalysisErrorName {
        match self {
            AnalysisError::Stale => AnalysisErrorName::AnalysisStaleGeneration,
            AnalysisError::MemoryFull => AnalysisErrorName::AnalysisMemoryLimit,
            AnalysisError::Decode(DecodeError::Version { .. }) => {
                AnalysisErrorName::AnalysisSnapshotVersion
            }
            AnalysisError::DateConflict { .. } => AnalysisErrorName::AnalysisDateConflict,
            _ => AnalysisErrorName::Error,
        }
    }
}

impl From<DecodeError> for AnalysisError {
    fn from(error: DecodeError) -> Self {
        AnalysisError::Decode(error)
    }
}

impl From<crate::TableError> for AnalysisError {
    fn from(error: crate::TableError) -> Self {
        Self::Table(error)
    }
}

impl fmt::Display for AnalysisError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AnalysisError::Stale => write!(f, "Campaign analysis was cleared during the import"),
            AnalysisError::WrongGame { game } => write!(f, "This store accepts {game} snapshots"),
            AnalysisError::Decode(error) => error.fmt(f),
            AnalysisError::Table(error) => error.fmt(f),
            AnalysisError::InvalidDescriptor => write!(f, "Invalid snapshot descriptor"),
            AnalysisError::OtherCampaign => write!(f, "This analysis keeps another campaign"),
            AnalysisError::DateConflict { date } => {
                write!(f, "A different save already occupies {}.", date.iso_8601())
            }
            AnalysisError::Payload(message) => write!(f, "Invalid payload: {message}"),
            AnalysisError::IncompatibleLayout => write!(f, "Incompatible analytical map layout"),
            AnalysisError::MemoryFull => write!(
                f,
                "Campaign analysis is full. It has no memory for more snapshots."
            ),
            AnalysisError::Missing => write!(
                f,
                "This observation is no longer available. Import the original saves again."
            ),
        }
    }
}

impl std::error::Error for AnalysisError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Decode(error) => Some(error),
            Self::Table(error) => Some(error),
            Self::Payload(error) => Some(error),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Appended<D> {
    pub descriptor: Descriptor<D>,
    pub duplicate: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct StoreMemory {
    /// Retained column data, shared key data and dictionary text. The
    /// admission limit uses this count. Registry overhead and spare capacity
    /// are excluded.
    pub buffer_bytes: usize,
    /// Diagnostic column and key capacity. The limit does not use this count.
    /// Registry overhead is excluded.
    pub allocated_bytes: usize,
    pub allocated_column_bytes: usize,
    /// Shared key data and dictionary text.
    pub allocated_key_bytes: usize,
    pub snapshots: usize,
    /// The number of shared key indexes, including analytical tables.
    pub layouts: usize,
    /// An estimate of lookup storage: the row indexes of the layouts and the
    /// lookups of the text dictionaries. It is not part of the limit.
    pub index_bytes: usize,
    /// The WASM memory of the worker. It does not shrink until the worker
    /// stops. Zero outside WASM.
    pub wasm_bytes: usize,
}

/// Immutable snapshots of one campaign, in date order. An append never
/// copies earlier snapshots, and an append that fails changes nothing.
#[derive(Debug)]
pub struct Store<G: Game> {
    snapshots: Vec<Snapshot<G>>,
    shared: G::Shared,
    bytes: usize,
}

impl<G: Game> Default for Store<G> {
    fn default() -> Self {
        Self {
            snapshots: Vec::new(),
            shared: G::Shared::default(),
            bytes: 0,
        }
    }
}

impl<G: Game> Store<G> {
    pub fn new() -> Self {
        Self::default()
    }

    /// The campaign of the snapshots, if the store has any.
    pub fn campaign(&self) -> Option<&str> {
        self.snapshots
            .first()
            .map(|snapshot| snapshot.descriptor.campaign_id.as_str())
    }

    /// Add a snapshot if retained data fits in `limit_bytes`. Count column
    /// data and shared key data once. The snapshot is already in memory.
    /// Temporary data, spare capacity, and registry overhead are excluded.
    pub fn append(
        &mut self,
        observation: Observation<G>,
        limit_bytes: usize,
    ) -> Result<Appended<G::Detail>, AnalysisError> {
        self.append_replacing(observation, limit_bytes, None)
    }

    /// Add a snapshot as `append` does. The snapshot `replaces`, when it
    /// holds the new snapshot's date, is released in the same step: the
    /// limit counts its release, and a failure keeps it.
    pub fn append_replacing(
        &mut self,
        observation: Observation<G>,
        limit_bytes: usize,
        replaces: Option<&str>,
    ) -> Result<Appended<G::Detail>, AnalysisError> {
        let Observation {
            descriptor,
            detail,
            mut payload,
        } = observation;
        if descriptor.game != G::GAME {
            return Err(AnalysisError::WrongGame { game: G::GAME });
        }
        let date = descriptor
            .save_date()
            .filter(|_| !descriptor.content_hash.is_empty() && !descriptor.campaign_id.is_empty())
            .ok_or(AnalysisError::InvalidDescriptor)?;
        if self
            .campaign()
            .is_some_and(|campaign| campaign != descriptor.campaign_id)
        {
            return Err(AnalysisError::OtherCampaign);
        }
        if let Some(existing) = self.get(&descriptor.id()) {
            return Ok(Appended {
                descriptor: existing.described(),
                duplicate: true,
            });
        }
        let at = self
            .snapshots
            .partition_point(|snapshot| snapshot.descriptor.date_sort < descriptor.date_sort);
        let replaced = match self.snapshots.get(at) {
            Some(snapshot) if snapshot.descriptor.date_sort == descriptor.date_sort => {
                if replaces != Some(snapshot.descriptor.id().as_str()) {
                    return Err(AnalysisError::DateConflict { date });
                }
                Some(snapshot.payload.heap_bytes())
            }
            _ => None,
        };
        let prepared = G::prepare(&mut payload, &detail, &self.shared)?;
        let added = payload
            .heap_bytes()
            .checked_add(G::Shared::added_bytes(&prepared))
            .ok_or(AnalysisError::MemoryFull)?;
        let total = (self.bytes - replaced.unwrap_or(0))
            .checked_add(added)
            .filter(|total| *total <= limit_bytes)
            .ok_or(AnalysisError::MemoryFull)?;

        // Commit has no recoverable errors.
        self.shared.commit(prepared);
        self.bytes = total;
        let snapshot = Snapshot {
            descriptor,
            detail,
            payload,
        };
        let described = snapshot.described();
        if replaced.is_some() {
            self.snapshots[at] = snapshot;
        } else {
            self.snapshots.insert(at, snapshot);
        }
        Ok(Appended {
            descriptor: described,
            duplicate: false,
        })
    }

    /// The registries that the snapshots share.
    pub fn shared(&self) -> &G::Shared {
        &self.shared
    }

    /// The snapshots in date order.
    pub fn snapshots(&self) -> &[Snapshot<G>] {
        &self.snapshots
    }

    pub fn get(&self, id: &str) -> Option<&Snapshot<G>> {
        self.snapshots
            .iter()
            .find(|snapshot| snapshot.descriptor.id() == id)
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// Release the snapshots with these IDs, such as a save that the
    /// campaign replaced with another save of its date. Shared key data
    /// stays. Unknown IDs are ignored.
    pub fn remove(&mut self, ids: &[String]) {
        self.snapshots.retain(|snapshot| {
            let keep = !ids.contains(&snapshot.descriptor.id());
            if !keep {
                self.bytes -= snapshot.payload.heap_bytes();
            }
            keep
        });
    }

    pub fn memory(&self) -> StoreMemory {
        let shared = self.shared.memory();
        let columns = self
            .snapshots
            .iter()
            .map(|snapshot| snapshot.payload.allocated_bytes())
            .sum::<usize>();
        StoreMemory {
            buffer_bytes: self.bytes,
            snapshots: self.snapshots.len(),
            allocated_bytes: columns + shared.allocated_bytes,
            allocated_column_bytes: columns,
            allocated_key_bytes: shared.allocated_bytes,
            layouts: shared.indexes,
            index_bytes: shared.lookup_bytes,
            wasm_bytes: 0,
        }
    }
}
