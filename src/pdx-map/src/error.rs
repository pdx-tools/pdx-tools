use std::fmt;

/// Error type for pdx-map operations
pub struct RenderError {
    kind: RenderErrorKind,
}

impl RenderError {
    pub(crate) fn new(kind: RenderErrorKind) -> Self {
        Self { kind }
    }
}

/// Surface texture acquisition errors
#[derive(Debug)]
pub enum SurfaceError {
    /// The surface is gone, and the map needs a renderer on a new one
    Lost,
    Validation,
}

impl fmt::Display for SurfaceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SurfaceError::Lost => write!(f, "surface has been lost"),
            SurfaceError::Validation => write!(f, "surface validation error"),
        }
    }
}

impl std::error::Error for SurfaceError {}

/// Enumeration of possible error sources in pdx-map
#[derive(Debug)]
pub enum RenderErrorKind {
    /// Surface texture acquisition failed
    Surface(SurfaceError),
    /// Surface creation failed
    CreateSurface(wgpu::CreateSurfaceError),
    /// Device request failed
    RequestDevice(wgpu::RequestDeviceError),
    /// Adapter request failed
    RequestAdapter(wgpu::RequestAdapterError),
    /// Buffer mapping operation failed
    BufferAsync(wgpu::BufferAsyncError),
    /// The GPU dropped an operation before it finished
    OperationCanceled,
    /// Device polling failed
    DevicePoll(wgpu::PollError),
    /// Buffer range mapping failed
    MapRange(wgpu::MapRangeError),
    /// A render target size is empty or exceeds the texture limit
    TargetSize {
        size: crate::PhysicalSize<u32>,
        max: u32,
    },
}

impl fmt::Display for RenderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.kind {
            RenderErrorKind::Surface(e) => write!(f, "Surface error: {e}"),
            RenderErrorKind::CreateSurface(e) => write!(f, "Failed to create surface: {e}"),
            RenderErrorKind::RequestDevice(e) => write!(f, "Failed to request GPU device: {e}"),
            RenderErrorKind::RequestAdapter(e) => write!(f, "Failed to request GPU adapter: {e}"),
            RenderErrorKind::BufferAsync(e) => write!(f, "Buffer mapping failed: {e}"),
            RenderErrorKind::OperationCanceled => write!(f, "GPU operation was canceled"),
            RenderErrorKind::DevicePoll(e) => write!(f, "Device polling failed: {e}"),
            RenderErrorKind::MapRange(e) => write!(f, "Buffer range mapping failed: {e}"),
            RenderErrorKind::TargetSize { size, max } => write!(
                f,
                "Render target {size} must be at least 1 and at most {max} on each side",
            ),
        }
    }
}

impl fmt::Debug for RenderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

impl std::error::Error for RenderError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match &self.kind {
            RenderErrorKind::Surface(e) => Some(e),
            RenderErrorKind::CreateSurface(e) => Some(e),
            RenderErrorKind::RequestDevice(e) => Some(e),
            RenderErrorKind::RequestAdapter(e) => Some(e),
            RenderErrorKind::BufferAsync(e) => Some(e),
            RenderErrorKind::OperationCanceled => None,
            RenderErrorKind::DevicePoll(e) => Some(e),
            RenderErrorKind::MapRange(e) => Some(e),
            RenderErrorKind::TargetSize { .. } => None,
        }
    }
}

impl From<SurfaceError> for RenderError {
    fn from(err: SurfaceError) -> Self {
        Self::new(RenderErrorKind::Surface(err))
    }
}

impl From<wgpu::CreateSurfaceError> for RenderError {
    fn from(err: wgpu::CreateSurfaceError) -> Self {
        Self::new(RenderErrorKind::CreateSurface(err))
    }
}

impl From<wgpu::RequestDeviceError> for RenderError {
    fn from(err: wgpu::RequestDeviceError) -> Self {
        Self::new(RenderErrorKind::RequestDevice(err))
    }
}

impl From<wgpu::RequestAdapterError> for RenderError {
    fn from(err: wgpu::RequestAdapterError) -> Self {
        Self::new(RenderErrorKind::RequestAdapter(err))
    }
}

impl From<wgpu::BufferAsyncError> for RenderError {
    fn from(err: wgpu::BufferAsyncError) -> Self {
        Self::new(RenderErrorKind::BufferAsync(err))
    }
}

impl From<std::sync::mpsc::RecvError> for RenderError {
    fn from(_: std::sync::mpsc::RecvError) -> Self {
        Self::new(RenderErrorKind::OperationCanceled)
    }
}

impl From<wgpu::PollError> for RenderError {
    fn from(err: wgpu::PollError) -> Self {
        Self::new(RenderErrorKind::DevicePoll(err))
    }
}

impl From<wgpu::MapRangeError> for RenderError {
    fn from(err: wgpu::MapRangeError) -> Self {
        Self::new(RenderErrorKind::MapRange(err))
    }
}
