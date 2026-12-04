pub mod analysis;
mod color;
pub mod entity_profile;
pub mod game_data;
pub mod gradient;
pub(crate) mod map_measurements;
pub mod map_projection;

pub mod hover;
pub mod insights;
mod map;
mod models;
pub(crate) mod overlay;
pub mod population;
pub mod presentation;
pub mod save_hash;
mod selection;
mod session;
mod subject_color;
pub mod timeline;
mod upload;

pub use presentation::{
    LocalizationContext, Localized, Present, UiCountryId, UiCountryIdx, UiCultureId, UiLocationId,
    UiLocationIdx, UiMarketId, UiReligionId,
};

pub use entity_profile::EntityKind;
pub use selection::{
    ClickOutcome, GroupId, GroupingTable, LocationData, SelectionOp, SelectionPreset, SelectionSet,
    SelectionState, SelectionSummary, SelectionTarget, single_entity_scope,
};
pub use session::{
    Eu5AnySaveLoader, Eu5DateComponents, Eu5DebugSaveLoader, Eu5LoadError, Eu5LoadedSave,
    Eu5SaveKind, Eu5SaveLoader, Eu5SaveMetadata, Eu5Workspace, LocalizedEu5Workspace, MapChange,
    MapDirty, OpeningView, Player, SAVE_HEADER_MAX_LEN, TimelineNote, TimelineSummary,
    humanize_note_key, read_metadata_at,
};

pub use color::Srgb;
pub use map::*;
pub use models::*;
pub(crate) use overlay::OverlayBodyConfigSource;
pub use overlay::{OverlayBodyConfig, OverlayTable, TableCell};
pub use save_hash::SaveCheckSummer;
pub use upload::{Eu5UploadMetadata, PlayerCountry, upload_metadata};
