//! Minimal standard-library file logger with rotation, unlink/truncate recovery and panic hook.

use crate::atomic_u64::AtomicU64;
use crate::state::Settings;
use axum::http::{Method, StatusCode};
use std::ffi::CString;
use std::fmt;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::mem::ManuallyDrop;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::io::FromRawFd;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, RwLock, TryLockError};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_LOG_FILE: &str = "/tmp/harbor_file_pro/harbor-core.log";
pub const DEFAULT_LOG_FILENAME: &str = "harbor-core.log";
pub const DEFAULT_LOG_LEVEL: &str = "info";
pub const DEFAULT_LOG_MAX_KB: u64 = 2048;
pub const MIN_LOG_MAX_KB: u64 = 64;
pub const MAX_LOG_MAX_KB: u64 = 65_536;
pub const DEFAULT_LOG_READ_BYTES: usize = 64 * 1024;
const MIN_LOG_READ_BYTES: usize = 4 * 1024;
const MAX_LOG_READ_BYTES: usize = 256 * 1024;
pub const SLOW_REQUEST_MS: u128 = 1000;
const MAX_IN_FLIGHT: usize = 512;
const MAX_PANIC_ACTIVE: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum Level {
    Off = 0,
    Error = 1,
    Warn = 2,
    Info = 3,
    Debug = 4,
}

impl Level {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "off" | "none" | "0" => Some(Self::Off),
            "error" | "err" => Some(Self::Error),
            "warn" | "warning" => Some(Self::Warn),
            "info" => Some(Self::Info),
            "debug" => Some(Self::Debug),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Error => "error",
            Self::Warn => "warn",
            Self::Info => "info",
            Self::Debug => "debug",
        }
    }

    fn tag(self) -> &'static str {
        match self {
            Self::Off => "OFF  ",
            Self::Error => "ERROR",
            Self::Warn => "WARN ",
            Self::Info => "INFO ",
            Self::Debug => "DEBUG",
        }
    }
}

#[derive(Clone)]
pub struct FailInfo {
    pub code: i64,
    pub message: String,
}

#[derive(Clone)]
pub struct RequestMeta {
    pub label: String,
    pub quiet_info: bool,
    pub is_static: bool,
}

#[derive(Clone, Copy)]
pub struct RequestId(pub u64);

pub struct LogChunk {
    pub available: bool,
    pub path: Option<String>,
    pub level: &'static str,
    pub lines: Vec<String>,
    pub offset: u64,
    pub ino: u64,
    pub size: u64,
    pub reset: bool,
    pub history_available: bool,
}

struct OpenedFile {
    file: File,
    dev: u64,
    ino: u64,
    written: u64,
    same_as_stderr: bool,
}

struct LogSink {
    path: Option<PathBuf>,
    max_bytes: u64,
    mirror_stderr: bool,
    opened: Option<OpenedFile>,
}

static MAX_LEVEL: AtomicU8 = AtomicU8::new(Level::Info as u8);
static LOGGER: OnceLock<Mutex<LogSink>> = OnceLock::new();
static LOG_PATH: RwLock<Option<PathBuf>> = RwLock::new(None);
static NEXT_REQ_ID: AtomicU64 = AtomicU64::new(1);
static IN_FLIGHT: OnceLock<Mutex<Vec<(u64, String)>>> = OnceLock::new();

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogConfig {
    pub level: &'static str,
    pub file: String,
    pub max_kb: u64,
}

fn format_log_path(path: Option<&Path>) -> String {
    match path {
        Some(path) => path.to_string_lossy().into_owned(),
        None => "none".to_string(),
    }
}

fn active_log_path() -> Option<PathBuf> {
    LOG_PATH
        .read()
        .unwrap_or_else(|err| err.into_inner())
        .clone()
}

fn set_active_log_path(path: Option<PathBuf>) {
    *LOG_PATH.write().unwrap_or_else(|err| err.into_inner()) = path;
}

#[macro_export]
macro_rules! log_error {
    ($($arg:tt)*) => {{
        if $crate::logger::enabled($crate::logger::Level::Error) {
            $crate::logger::write($crate::logger::Level::Error, format_args!($($arg)*));
        }
    }};
}

#[macro_export]
macro_rules! log_warn {
    ($($arg:tt)*) => {{
        if $crate::logger::enabled($crate::logger::Level::Warn) {
            $crate::logger::write($crate::logger::Level::Warn, format_args!($($arg)*));
        }
    }};
}

#[macro_export]
macro_rules! log_info {
    ($($arg:tt)*) => {{
        if $crate::logger::enabled($crate::logger::Level::Info) {
            $crate::logger::write($crate::logger::Level::Info, format_args!($($arg)*));
        }
    }};
}

#[macro_export]
macro_rules! log_debug {
    ($($arg:tt)*) => {{
        if $crate::logger::enabled($crate::logger::Level::Debug) {
            $crate::logger::write($crate::logger::Level::Debug, format_args!($($arg)*));
        }
    }};
}

pub fn enabled(level: Level) -> bool {
    level != Level::Off && (level as u8) <= MAX_LEVEL.load(Ordering::Relaxed)
}

fn current_level_str() -> &'static str {
    match MAX_LEVEL.load(Ordering::Relaxed) {
        1 => Level::Error.as_str(),
        2 => Level::Warn.as_str(),
        3 => Level::Info.as_str(),
        4 => Level::Debug.as_str(),
        _ => Level::Off.as_str(),
    }
}

fn empty_chunk(path: Option<String>, available: bool, reset: bool) -> LogChunk {
    LogChunk {
        available,
        path,
        level: current_level_str(),
        lines: Vec::new(),
        offset: 0,
        ino: 0,
        size: 0,
        reset,
        history_available: false,
    }
}

fn read_err(err: io::Error) -> String {
    format!("Cannot read log file: {err}")
}

fn read_log_chunk_from(
    path: &Path,
    cursor: Option<u64>,
    client_ino: Option<u64>,
    max_bytes: usize,
) -> Result<LogChunk, String> {
    let display = Some(path.display().to_string());
    let mut file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
    {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            return Ok(empty_chunk(display, true, cursor.is_some_and(|c| c > 0)));
        }
        Err(err) => return Err(read_err(err)),
    };
    let meta = file.metadata().map_err(read_err)?;
    if !meta.is_file() {
        return Err("Log path is not a regular file".to_string());
    }
    let cur_ino = meta.ino();
    let size = meta.len();
    let limit = max_bytes.clamp(MIN_LOG_READ_BYTES, MAX_LOG_READ_BYTES) as u64;
    let same_file = client_ino == Some(cur_ino);
    let (mut start, reset, drop_first) = match cursor {
        Some(pos) if same_file && pos == size => {
            return Ok(LogChunk {
                offset: size,
                ino: cur_ino,
                size,
                ..empty_chunk(display, true, false)
            });
        }
        Some(pos) if same_file && pos < size && size - pos <= limit => (pos, false, false),
        _ => {
            let tail = size.saturating_sub(limit);
            (tail, true, tail > 0)
        }
    };
    if size == 0 {
        return Ok(LogChunk {
            ino: cur_ino,
            ..empty_chunk(display, true, true)
        });
    }
    file.seek(SeekFrom::Start(start)).map_err(read_err)?;
    let mut buf = Vec::new();
    file.take(limit).read_to_end(&mut buf).map_err(read_err)?;
    let slice_start = if drop_first {
        buf.iter()
            .position(|&byte| byte == b'\n')
            .map_or(0, |idx| idx + 1)
    } else {
        0
    };
    start = start.saturating_add(slice_start as u64);
    let body = &buf[slice_start..];
    let complete = match body.iter().rposition(|&byte| byte == b'\n') {
        Some(idx) => idx + 1,
        None if buf.len() as u64 >= limit => body.len(),
        None => 0,
    };
    let offset = start.saturating_add(complete as u64);
    let lines = body[..complete]
        .split(|&byte| byte == b'\n')
        .filter(|raw| !raw.is_empty())
        .map(|raw| {
            let trimmed = raw.strip_suffix(b"\r").unwrap_or(raw);
            String::from_utf8_lossy(trimmed).into_owned()
        })
        .collect();
    Ok(LogChunk {
        available: true,
        path: display,
        level: current_level_str(),
        lines,
        offset,
        ino: cur_ino,
        size,
        reset,
        history_available: false,
    })
}

pub fn read_log_chunk(
    cursor: Option<u64>,
    client_ino: Option<u64>,
    max_bytes: usize,
    history: bool,
) -> Result<LogChunk, String> {
    let guard = LOGGER
        .get()
        .map(|lock| lock.lock().unwrap_or_else(|err| err.into_inner()));
    let path = guard
        .as_ref()
        .and_then(|sink| sink.path.clone())
        .or_else(active_log_path);
    let Some(path) = path else {
        return Ok(empty_chunk(None, false, false));
    };
    read_log_chunk_at(&path, cursor, client_ino, max_bytes, history)
}

fn read_log_chunk_at(
    path: &Path,
    cursor: Option<u64>,
    client_ino: Option<u64>,
    max_bytes: usize,
    history: bool,
) -> Result<LogChunk, String> {
    let backup = rotated_path(path);
    let history_available =
        fs::symlink_metadata(&backup).is_ok_and(|meta| meta.is_file() && meta.len() > 0);
    let mut chunk = if history && !history_available {
        empty_chunk(Some(backup.display().to_string()), true, true)
    } else {
        read_log_chunk_from(
            if history { &backup } else { path },
            cursor,
            client_ino,
            max_bytes,
        )?
    };
    chunk.history_available = history_available;
    Ok(chunk)
}

fn clear_err(err: io::Error) -> String {
    format!("Cannot clear log file: {err}")
}

fn clear_log_file_at(path: &Path) -> Result<(), String> {
    let file = match OpenOptions::new()
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
    {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(clear_err(err)),
    };
    let meta = file.metadata().map_err(clear_err)?;
    if !meta.is_file() {
        return Err("Log path is not a regular file".to_string());
    }
    file.set_len(0).map_err(clear_err)
}

fn clear_log_files_at(path: &Path) -> Result<(), String> {
    clear_log_file_at(path)?;
    clear_log_file_at(&rotated_path(path))
}

pub fn clear_log_file() -> Result<(), String> {
    let mut guard = LOGGER
        .get()
        .map(|lock| lock.lock().unwrap_or_else(|err| err.into_inner()));
    let path = guard
        .as_ref()
        .and_then(|sink| sink.path.clone())
        .or_else(active_log_path);
    let Some(path) = path else {
        return Err("Log file is disabled".to_string());
    };
    clear_log_files_at(&path)?;
    if let Some(sink) = guard.as_mut() {
        sink.opened = None;
    }
    Ok(())
}

pub fn current_config(fallback: &Settings) -> LogConfig {
    if let Some(lock) = LOGGER.get() {
        let sink = lock.lock().unwrap_or_else(|err| err.into_inner());
        return LogConfig {
            level: current_level_str(),
            file: format_log_path(sink.path.as_deref()),
            max_kb: (sink.max_bytes / 1024).clamp(MIN_LOG_MAX_KB, MAX_LOG_MAX_KB),
        };
    }
    let level = Level::parse(&fallback.log_level).unwrap_or(Level::Info);
    let path = resolve_log_path(&fallback.log_file).ok().flatten();
    LogConfig {
        level: level.as_str(),
        file: format_log_path(path.as_deref()),
        max_kb: fallback.log_max_kb.clamp(MIN_LOG_MAX_KB, MAX_LOG_MAX_KB),
    }
}

fn prepare_log_target(level: Level, path: Option<&Path>) -> Result<Option<OpenedFile>, String> {
    let Some(target) = path else {
        return Ok(None);
    };
    if level != Level::Off {
        return open_append_file(target)
            .map(Some)
            .map_err(|err| format!("Cannot open log file: {err}"));
    }
    match fs::symlink_metadata(target) {
        Ok(meta) if meta.file_type().is_symlink() => {
            Err("Log path cannot be a symlink".to_string())
        }
        Ok(meta) if !meta.is_file() => Err("Log path is not a regular file".to_string()),
        Ok(_) => Ok(None),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("Cannot inspect log file: {err}")),
    }
}

fn apply_reload(
    sink: &mut LogSink,
    level_raw: &str,
    file_raw: &str,
    max_kb: u64,
) -> Result<(Level, Option<PathBuf>, LogConfig), String> {
    let (level, path, opened, config) = validate_reload(level_raw, file_raw, max_kb)?;
    sink.path = path.clone();
    sink.max_bytes = max_kb.saturating_mul(1024);
    sink.opened = opened;
    Ok((level, path, config))
}

fn validate_reload(
    level_raw: &str,
    file_raw: &str,
    max_kb: u64,
) -> Result<(Level, Option<PathBuf>, Option<OpenedFile>, LogConfig), String> {
    let level = Level::parse(level_raw).ok_or_else(|| "Invalid log level".to_string())?;
    if !(MIN_LOG_MAX_KB..=MAX_LOG_MAX_KB).contains(&max_kb) {
        return Err("Invalid log max size".to_string());
    }
    let path = resolve_log_path(file_raw)?;
    let opened = prepare_log_target(level, path.as_deref())?;
    let file = format_log_path(path.as_deref());
    Ok((
        level,
        path,
        opened,
        LogConfig {
            level: level.as_str(),
            file,
            max_kb,
        },
    ))
}

pub fn reload(level_raw: &str, file_raw: &str, max_kb: u64) -> Result<LogConfig, String> {
    let (level, path, config) = if let Some(lock) = LOGGER.get() {
        let mut sink = lock.lock().unwrap_or_else(|err| err.into_inner());
        apply_reload(&mut sink, level_raw, file_raw, max_kb)?
    } else {
        let (level, path, _, config) = validate_reload(level_raw, file_raw, max_kb)?;
        (level, path, config)
    };
    set_active_log_path(path);
    MAX_LEVEL.store(level as u8, Ordering::Relaxed);
    Ok(config)
}

pub fn resolve_log_path(raw: &str) -> Result<Option<PathBuf>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("off")
        || trimmed == "-"
    {
        return Ok(None);
    }
    if !trimmed.starts_with('/') {
        return Err(format!("log file path must be absolute: {trimmed}"));
    }
    if trimmed.chars().any(char::is_control) {
        return Err("log file path contains control characters".to_string());
    }
    let path = PathBuf::from(trimmed);
    if trimmed.ends_with('/') || fs::metadata(&path).is_ok_and(|meta| meta.is_dir()) {
        return Ok(Some(path.join(DEFAULT_LOG_FILENAME)));
    }
    if path.file_name().is_none() {
        return Err(format!("invalid log file path: {trimmed}"));
    }
    Ok(Some(path))
}

pub fn init(settings: &Settings) {
    init_timezone();
    let level = Level::parse(&settings.log_level).unwrap_or(Level::Info);
    MAX_LEVEL.store(level as u8, Ordering::Relaxed);
    let path = match resolve_log_path(&settings.log_file) {
        Ok(path) => path,
        Err(error) => {
            let msg = format!("harbor-core: {error}; logging to stderr only\n");
            write_stderr_quiet(msg.as_bytes());
            None
        }
    };
    set_active_log_path(path.clone());
    let max_kb = settings.log_max_kb.clamp(MIN_LOG_MAX_KB, MAX_LOG_MAX_KB);
    let mut sink = LogSink::new(path, max_kb * 1024, true);
    if level != Level::Off && sink.path.is_some() {
        if let Err(error) = sink.reopen() {
            let msg = format!("harbor-core: cannot open log file: {error}\n");
            write_stderr_quiet(msg.as_bytes());
        }
    }
    let _ = LOGGER.set(Mutex::new(sink));
}

pub fn install_panic_hook(version: String) {
    std::panic::set_hook(Box::new(move |info| {
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
            .unwrap_or("non-string panic payload");
        let location = info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let thread = thread_name();
        let pid = std::process::id();
        let arch = std::env::consts::ARCH;
        let msg = sanitize_field(payload, 512);
        let active = snapshot_in_flight();
        let ts = format_timestamp();
        let head = format!("{ts} [PANIC] [{thread}] pid={pid} harbor-core={version}/{arch}");
        let line = format!("{head} {location} msg=\"{msg}\" active=[{active}]\n");
        write_panic_line(line.as_bytes());
    }));
}

fn lock_unpoison<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|err| err.into_inner())
}

fn try_lock_unpoison<T>(mutex: &Mutex<T>) -> Option<MutexGuard<'_, T>> {
    match mutex.try_lock() {
        Ok(guard) => Some(guard),
        Err(TryLockError::Poisoned(poisoned)) => Some(poisoned.into_inner()),
        Err(TryLockError::WouldBlock) => None,
    }
}

pub fn write(level: Level, args: fmt::Arguments<'_>) {
    let Some(lock) = LOGGER.get() else {
        return;
    };
    let ts = format_timestamp();
    let tag = level.tag();
    let thread = thread_name();
    let body = escape_text(&args.to_string(), false, None);
    let line = format!("{ts} [{tag}] [{thread}] {body}\n");
    lock_unpoison(lock).write_line(line.as_bytes());
}

fn write_panic_line(bytes: &[u8]) {
    let Some(lock) = LOGGER.get() else {
        write_stderr_quiet(bytes);
        return;
    };
    if let Some(mut sink) = try_lock_unpoison(lock) {
        sink.write_line(bytes);
        sink.flush();
        return;
    }
    let mut skip_stderr = false;
    let panic_path = LOG_PATH.try_read().ok().and_then(|guard| guard.clone());
    if let Some(path) = panic_path {
        if let Ok(mut opened) = open_append_file(&path) {
            if opened.file.write_all(bytes).is_ok() {
                let _ = opened.file.flush();
                skip_stderr = opened.same_as_stderr;
            }
        }
    }
    if !skip_stderr {
        write_stderr_quiet(bytes);
    }
}

fn escape_text(text: &str, quote_safe: bool, max_bytes: Option<usize>) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        let escaped = match ch {
            '\n' => Some("\\n"),
            '\r' => Some("\\r"),
            '\t' => Some(" "),
            '"' if quote_safe => Some("'"),
            c if c.is_control() => Some("?"),
            _ => None,
        };
        let add_len = escaped.map_or(ch.len_utf8(), str::len);
        if max_bytes.is_some_and(|limit| out.len() + add_len > limit) {
            out.push_str("...");
            break;
        }
        match escaped {
            Some(rep) => out.push_str(rep),
            None => out.push(ch),
        }
    }
    out
}

pub fn sanitize_field(text: &str, max_bytes: usize) -> String {
    escape_text(text, true, Some(max_bytes))
}

fn thread_name() -> String {
    let current = std::thread::current();
    match current.name() {
        Some(name) if !name.is_empty() => sanitize_field(name, 48),
        _ => "worker".to_string(),
    }
}

fn read_tz_file(path: &Path) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let tz = raw.lines().next().unwrap_or("").trim();
    if tz.is_empty() || tz.len() > 128 || tz.chars().any(char::is_control) {
        return None;
    }
    Some(tz.to_string())
}

fn init_timezone() {
    extern "C" {
        fn tzset();
    }
    if !std::env::var("TZ").is_ok_and(|value| !value.trim().is_empty()) {
        let tz = read_tz_file(Path::new("/etc/TZ"));
        let tz = tz.or_else(|| read_tz_file(Path::new("/tmp/TZ")));
        if let Some(c_tz) = tz.and_then(|value| CString::new(value).ok()) {
            unsafe {
                libc::setenv(c"TZ".as_ptr(), c_tz.as_ptr(), 1);
            }
        }
    }
    unsafe {
        tzset();
    }
}

fn format_timestamp() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let secs = dur.as_secs();
    let millis = dur.subsec_millis();
    let raw_time = secs as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    let ptr = unsafe { libc::localtime_r(&raw_time, &mut tm) };
    if ptr.is_null() {
        return format!("{secs}.{millis:03}");
    }
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:03}",
        tm.tm_year + 1900,
        tm.tm_mon + 1,
        tm.tm_mday,
        tm.tm_hour,
        tm.tm_min,
        tm.tm_sec,
        millis
    )
}

fn write_stderr_quiet(bytes: &[u8]) {
    let _ = io::stderr().write_all(bytes);
}

fn stderr_identity() -> Option<(u64, u64)> {
    let stderr = ManuallyDrop::new(unsafe { File::from_raw_fd(libc::STDERR_FILENO) });
    let meta = stderr.metadata().ok()?;
    Some((meta.dev(), meta.ino()))
}

fn rotated_path(path: &Path) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(".1");
    PathBuf::from(os)
}

fn ensure_log_parent(path: &Path) -> io::Result<()> {
    let Some(parent) = path.parent() else {
        return Ok(());
    };
    if parent.as_os_str().is_empty() || parent == Path::new("/") {
        return Ok(());
    }
    let runtime_dir = crate::tasks::runtime_dir();
    if parent == Path::new(&runtime_dir) {
        return crate::tasks::ensure_private_dir(parent);
    }
    if fs::symlink_metadata(parent).is_ok() {
        if !fs::metadata(parent)?.is_dir() {
            return Err(io::Error::other("log parent path is not a directory"));
        }
        return Ok(());
    }
    DirBuilder::new().recursive(true).mode(0o700).create(parent)
}

fn open_append_file(path: &Path) -> io::Result<OpenedFile> {
    ensure_log_parent(path)?;
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(io::Error::other("log path is not a regular file"));
    }
    if meta.mode() & 0o077 != 0 {
        let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
    }
    let dev = meta.dev();
    let ino = meta.ino();
    let same_as_stderr = stderr_identity() == Some((dev, ino));
    Ok(OpenedFile {
        file,
        dev,
        ino,
        written: meta.len(),
        same_as_stderr,
    })
}

impl LogSink {
    fn new(path: Option<PathBuf>, max_bytes: u64, mirror_stderr: bool) -> Self {
        Self {
            path,
            max_bytes,
            mirror_stderr,
            opened: None,
        }
    }

    fn reopen(&mut self) -> io::Result<()> {
        let Some(path) = &self.path else {
            self.opened = None;
            return Ok(());
        };
        let opened = open_append_file(path)?;
        self.opened = Some(opened);
        Ok(())
    }

    fn rotate(&mut self) {
        self.opened = None;
        let Some(path) = &self.path else {
            return;
        };
        let backup = rotated_path(path);
        let _ = fs::rename(path, &backup);
        let _ = self.reopen();
    }

    fn write_to_file(&mut self, bytes: &[u8]) -> (bool, bool) {
        let Some(path) = &self.path else {
            return (false, false);
        };
        match fs::symlink_metadata(path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                self.opened = None;
                return (false, false);
            }
            Ok(meta) => {
                if let Some(cur) = self.opened.as_mut() {
                    if meta.dev() != cur.dev || meta.ino() != cur.ino {
                        self.opened = None;
                    } else {
                        cur.written = meta.len();
                    }
                }
            }
            Err(_) => {
                self.opened = None;
            }
        }
        if self.opened.is_none() && self.reopen().is_err() {
            return (false, false);
        }
        let needs_rotate = self.opened.as_ref().is_some_and(|cur| {
            self.max_bytes > 0
                && cur.written > 0
                && cur.written.saturating_add(bytes.len() as u64) > self.max_bytes
        });
        if needs_rotate {
            self.rotate();
        }
        if let Some(cur) = self.opened.as_mut() {
            if cur.file.write_all(bytes).is_ok() {
                cur.written = cur.written.saturating_add(bytes.len() as u64);
                return (true, cur.same_as_stderr);
            }
            self.opened = None;
        }
        (false, false)
    }

    fn write_line(&mut self, bytes: &[u8]) {
        let (wrote_file, skip_stderr) = self.write_to_file(bytes);
        if self.mirror_stderr && (!wrote_file || !skip_stderr) {
            write_stderr_quiet(bytes);
        }
    }

    fn flush(&mut self) {
        if let Some(cur) = self.opened.as_mut() {
            let _ = cur.file.flush();
        }
    }
}

fn in_flight_map() -> &'static Mutex<Vec<(u64, String)>> {
    IN_FLIGHT.get_or_init(|| Mutex::new(Vec::new()))
}

pub struct RequestGuard {
    id: u64,
}

impl RequestGuard {
    pub fn id(&self) -> u64 {
        self.id
    }
}

impl Drop for RequestGuard {
    fn drop(&mut self) {
        if let Ok(mut list) = in_flight_map().lock() {
            list.retain(|entry| entry.0 != self.id);
        }
    }
}

pub fn begin_request(label: String) -> RequestGuard {
    let id = NEXT_REQ_ID.fetch_add(1, Ordering::Relaxed);
    let mut list = lock_unpoison(in_flight_map());
    if list.len() < MAX_IN_FLIGHT {
        list.push((id, label));
    }
    RequestGuard { id }
}

pub fn update_request(id: u64, label: String) {
    let mut list = lock_unpoison(in_flight_map());
    if let Some(entry) = list.iter_mut().find(|entry| entry.0 == id) {
        entry.1 = label;
    }
}

fn snapshot_in_flight() -> String {
    let Some(lock) = IN_FLIGHT.get() else {
        return "none".to_string();
    };
    let Some(list) = try_lock_unpoison(lock) else {
        return "locked".to_string();
    };
    if list.is_empty() {
        return "none".to_string();
    }
    let mut parts: Vec<String> = list
        .iter()
        .take(MAX_PANIC_ACTIVE)
        .map(|(id, label)| format!("req={id} {}", sanitize_field(label, 96)))
        .collect();
    if list.len() > MAX_PANIC_ACTIVE {
        parts.push(format!("+{} more", list.len() - MAX_PANIC_ACTIVE));
    }
    parts.join(", ")
}

pub fn safe_token(raw: &str) -> String {
    let out: String = raw
        .chars()
        .take(48)
        .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.'))
        .collect();
    if out.is_empty() {
        "unknown".to_string()
    } else {
        out
    }
}

pub fn is_static_path(path: &str, method: &Method) -> bool {
    matches!(path, "/" | "/index.html" | "/favicon.ico")
        || (path == "/login" && *method == Method::GET)
        || path.starts_with("/assets/")
        || path.starts_with("/wallpapers/")
}

pub fn is_quiet_api_endpoint(name: &str, method: &Method) -> bool {
    if name == "language" {
        return *method == Method::GET;
    }
    matches!(
        name,
        "auth_status"
            | "icons"
            | "i18n"
            | "version"
            | "service_info"
            | "tasks"
            | "archive_status"
            | "package_install_status"
            | "thumbnail_generate_status"
            | "update_status"
            | "upload_status"
            | "system_access_status"
            | "ssh_journal"
            | "logs"
            | "logs_clear"
            | "upload_chunk"
            | "list"
            | "navigation"
            | "stat"
            | "storage"
            | "detect_type"
            | "read_text"
            | "archive_list"
            | "preferences"
            | "root_policy"
            | "security_state"
            | "wallpaper_catalog"
            | "wallpaper_current"
            | "upload_check"
            | "batch_check"
            | "update_check"
            | "save_last_directory"
            | "bookmark_folder_state"
    )
}

pub fn is_quiet_remote(action: &str, rpc_action: Option<&str>) -> bool {
    if action == "rpc" {
        return matches!(
            rpc_action.unwrap_or(""),
            "archive_status"
                | "thumbnail_generate_status"
                | "package_install_status"
                | "list"
                | "detect_type"
                | "read_text"
                | "upload_check"
                | "archive_list"
                | "sha256"
                | "search"
        );
    }
    matches!(
        action,
        "status"
            | "devices"
            | "dependency"
            | "tool_check"
            | "tools"
            | "get"
            | "list"
            | "capacity"
            | "check"
            | "agent_info"
            | "plan"
    )
}

pub fn is_quiet_io_mode(mode: &str) -> bool {
    matches!(
        mode,
        "replace_progress" | "thumbnail" | "slice" | "inline" | "sha256" | "search"
    )
}

pub fn is_quiet_request(path: &str, method: &Method) -> bool {
    path == "/healthz"
        || path
            .strip_prefix("/api/v1/")
            .is_some_and(|name| !name.contains('/') && is_quiet_api_endpoint(name, method))
}

pub fn is_range_resume(status: StatusCode, range_header: Option<&str>) -> bool {
    status == StatusCode::PARTIAL_CONTENT
        && range_header.map(str::trim).is_some_and(|v| v != "bytes=0-")
}

pub fn request_target(path: &str, query: &str) -> String {
    if path == "/io" || path.starts_with("/io/") {
        let mode = query.split('&').find_map(|pair| pair.strip_prefix("mode="));
        return match mode {
            Some(raw) if !raw.is_empty() => format!("/io mode={}", safe_token(raw)),
            _ if path.starts_with("/io/") => "/io mode=download".to_string(),
            _ => "/io".to_string(),
        };
    }
    sanitize_field(path, 96)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    static TEST_SEQ: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir(name: &str) -> PathBuf {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let dir = std::env::temp_dir().join(format!("harbor_log_test_{pid}_{seq}_{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_levels() {
        assert_eq!(Level::parse("OFF"), Some(Level::Off));
        assert!(Level::Error < Level::Warn && Level::Warn < Level::Info);
        assert!(Level::Info < Level::Debug);
        assert_eq!(Level::parse("err"), Some(Level::Error));
        assert_eq!(Level::parse("Warning"), Some(Level::Warn));
        assert_eq!(Level::parse("info"), Some(Level::Info));
        assert_eq!(Level::parse("DEBUG"), Some(Level::Debug));
        assert_eq!(Level::parse("trace"), None);
    }

    #[test]
    fn resolves_file_directory_and_none_paths() {
        assert_eq!(resolve_log_path("none").unwrap(), None);
        assert_eq!(resolve_log_path("").unwrap(), None);
        assert!(resolve_log_path("relative.log").is_err());
        assert!(resolve_log_path("/tmp/bad\nname.log").is_err());
        let expected = Some(PathBuf::from("/tmp/custom/harbor-core.log"));
        assert_eq!(resolve_log_path("/tmp/custom/").unwrap(), expected);
        let dir = temp_dir("resolve");
        let resolved = resolve_log_path(dir.to_str().unwrap()).unwrap();
        assert_eq!(resolved, Some(dir.join(DEFAULT_LOG_FILENAME)));
        let file = dir.join("app.log");
        let direct = resolve_log_path(file.to_str().unwrap()).unwrap();
        assert_eq!(direct, Some(file));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rotates_and_recovers_from_unlink_and_truncate() {
        let dir = temp_dir("sink");
        let path = dir.join("harbor-core.log");
        let mut sink = LogSink::new(Some(path.clone()), 40, false);

        let first = b"first-line-12345\n";
        sink.write_line(first);
        let first_ino = fs::metadata(&path).unwrap().ino();
        let pinned = File::open(&path).unwrap();
        fs::remove_file(&path).unwrap();
        sink.write_line(b"after-rm\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "after-rm\n");
        assert_ne!(fs::metadata(&path).unwrap().ino(), first_ino);
        assert_eq!(pinned.metadata().unwrap().len(), first.len() as u64);
        drop(pinned);

        let moved = dir.join("moved.log");
        fs::rename(&path, &moved).unwrap();
        fs::write(&path, b"seed\n").unwrap();
        sink.write_line(b"after-mv\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "seed\nafter-mv\n");

        sink.write_line(b"01234567890123456789\n");
        let before_trunc_ino = fs::metadata(&path).unwrap().ino();
        File::create(&path).unwrap();
        sink.write_line(b"fresh\n");
        assert_eq!(fs::metadata(&path).unwrap().ino(), before_trunc_ino);
        let after_trunc = fs::read(&path).unwrap();
        assert_eq!(after_trunc, b"fresh\n");
        let backup = rotated_path(&path);
        assert!(!backup.exists());

        sink.write_line(b"aaaaaaaaaaaaaaaaaaaaaaaaa\n");
        sink.write_line(b"bbbbbbbbbbbbbbbbbbbbbbbbb\n");
        assert!(backup.exists());
        let rotated = fs::read_to_string(&path).unwrap();
        assert_eq!(rotated, "bbbbbbbbbbbbbbbbbbbbbbbbb\n");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_and_clears_rotated_history() {
        let dir = temp_dir("history");
        let path = dir.join("harbor-core.log");
        let backup = rotated_path(&path);
        let mut sink = LogSink::new(Some(path.clone()), 20, false);
        sink.write_line(b"old log\n");
        let first = read_log_chunk_at(&path, None, None, 4096, false).unwrap();
        assert!(!first.history_available);
        sink.write_line(b"new log 1234567890\n");
        let current = read_log_chunk_at(&path, None, None, 4096, false).unwrap();
        let history = read_log_chunk_at(&path, None, None, 4096, true).unwrap();
        assert!(current.history_available && history.history_available);
        assert_eq!(current.lines, vec!["new log 1234567890"]);
        assert_eq!(history.lines, vec!["old log"]);
        clear_log_files_at(&path).unwrap();
        assert!(fs::read(&path).unwrap().is_empty());
        assert!(fs::read(&backup).unwrap().is_empty());
        assert!(
            !read_log_chunk_at(&path, None, None, 4096, false)
                .unwrap()
                .history_available
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_symlink_log_target() {
        let dir = temp_dir("symlink");
        let target = dir.join("target.txt");
        let link = dir.join("harbor-core.log");
        fs::write(&target, b"keep").unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let mut sink = LogSink::new(Some(link), 1024, false);
        sink.write_line(b"should-not-write\n");
        assert_eq!(fs::read(&target).unwrap(), b"keep");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sanitizes_and_classifies_requests() {
        let cleaned = sanitize_field("a\nb\rc\"d\x07e", 32);
        assert_eq!(cleaned, "a\\nb\\rc'd?e");
        assert!(is_static_path("/assets/app.js", &Method::GET));
        assert!(is_static_path("/login", &Method::GET));
        assert!(!is_static_path("/login", &Method::POST));
        assert!(is_quiet_request("/healthz", &Method::GET));
        assert!(is_quiet_request("/api/v1/tasks", &Method::GET));
        assert!(is_quiet_request("/api/v1/upload_chunk", &Method::POST));
        assert!(is_quiet_request("/api/v1/language", &Method::GET));
        assert!(!is_quiet_request("/api/v1/language", &Method::POST));
        assert!(!is_quiet_request("/api/v1/rename", &Method::POST));
        assert!(is_quiet_remote("status", None));
        assert!(is_quiet_remote("rpc", Some("archive_status")));
        assert!(!is_quiet_remote("rpc", Some("delete")));
        assert!(is_quiet_io_mode("replace_progress"));
        assert!(!is_quiet_io_mode("download"));
        let partial = StatusCode::PARTIAL_CONTENT;
        let ok = StatusCode::OK;
        assert!(!is_range_resume(ok, Some("bytes=100-")));
        assert!(!is_range_resume(partial, Some("bytes=0-")));
        assert!(is_range_resume(partial, Some("bytes=0-1023")));
        assert!(is_range_resume(partial, Some("bytes=1024-")));
        let target = request_target("/io", "path=/secret&token=xyz&mode=replace_progress");
        assert_eq!(target, "/io mode=replace_progress");
    }

    #[test]
    fn tracks_in_flight_requests() {
        let guard = begin_request("POST /api/v1/rename".to_string());
        let id = guard.id();
        update_request(id, "POST /api/v1/api remote=rpc:delete".to_string());
        let snap = snapshot_in_flight();
        let needle = format!("req={id} POST /api/v1/api remote=rpc:delete");
        assert!(snap.contains(&needle));
        drop(guard);
        let after = snapshot_in_flight();
        let prefix = format!("req={id} ");
        assert!(!after.contains(&prefix));
    }

    #[test]
    fn reads_openwrt_tz_file() {
        let dir = temp_dir("tz");
        let tz_path = dir.join("TZ");
        fs::write(&tz_path, "CST-8\n").unwrap();
        assert_eq!(read_tz_file(&tz_path).as_deref(), Some("CST-8"));
        fs::write(&tz_path, "   \n").unwrap();
        assert_eq!(read_tz_file(&tz_path), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_incremental_and_rotated_log_chunks() {
        let dir = temp_dir("read");
        let path = dir.join("harbor-core.log");
        let read = |c, i| read_log_chunk_from(&path, c, i, 4096).unwrap();

        let missing = read(None, None);
        assert!(missing.available && missing.lines.is_empty() && !missing.reset);

        fs::write(&path, "l1\nl2\n").unwrap();
        let first = read(None, None);
        assert!(first.reset);
        assert_eq!(first.lines, vec!["l1", "l2"]);

        let same = read(Some(first.offset), Some(first.ino));
        assert!(!same.reset && same.lines.is_empty());

        fs::write(&path, "l1\nl2\npartial").unwrap();
        let wait = read(Some(first.offset), Some(first.ino));
        assert!(!wait.reset && wait.lines.is_empty() && wait.offset == first.offset);

        fs::write(&path, "l1\nl2\npartial\n").unwrap();
        let inc = read(Some(first.offset), Some(first.ino));
        assert!(!inc.reset && inc.lines == vec!["partial"]);

        fs::write(&path, "short\n").unwrap();
        let trunc = read(Some(inc.offset), Some(inc.ino));
        assert!(trunc.reset && trunc.lines == vec!["short"]);

        let pinned = File::open(&path).unwrap();
        fs::remove_file(&path).unwrap();
        fs::write(&path, "rotated\n").unwrap();
        let rot = read(Some(trunc.offset), Some(trunc.ino));
        assert!(rot.reset && rot.lines == vec!["rotated"] && rot.ino != trunc.ino);
        drop(pinned);

        clear_log_file_at(&path).unwrap();
        let cleared = read(Some(rot.offset), Some(rot.ino));
        assert!(cleared.reset && cleared.lines.is_empty() && cleared.size == 0);

        let link = dir.join("link.log");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(clear_log_file_at(&link).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reload_updates_sink_and_rejects_invalid_targets() {
        let dir = temp_dir("reload");
        let first = dir.join("first.log");
        let second_dir = dir.join("sub");
        fs::create_dir_all(&second_dir).unwrap();
        let expected_second = second_dir.join(DEFAULT_LOG_FILENAME);
        let mut sink = LogSink::new(Some(first.clone()), DEFAULT_LOG_MAX_KB * 1024, false);

        let (lvl, path, cfg) =
            apply_reload(&mut sink, "debug", first.to_str().unwrap(), 512).unwrap();
        assert_eq!(lvl, Level::Debug);
        assert_eq!(path.as_deref(), Some(first.as_path()));
        assert_eq!(cfg.max_kb, 512);
        assert_eq!(sink.max_bytes, 512 * 1024);
        sink.write_line(b"line-one\n");
        assert_eq!(fs::read_to_string(&first).unwrap(), "line-one\n");

        let link = dir.join("bad.log");
        std::os::unix::fs::symlink(&first, &link).unwrap();
        assert!(apply_reload(&mut sink, "warn", link.to_str().unwrap(), 1024).is_err());
        assert!(apply_reload(&mut sink, "off", link.to_str().unwrap(), 1024).is_err());
        assert!(apply_reload(&mut sink, "bogus", first.to_str().unwrap(), 1024).is_err());
        assert!(apply_reload(&mut sink, "info", "relative.log", 1024).is_err());
        assert!(apply_reload(&mut sink, "info", first.to_str().unwrap(), 16).is_err());
        assert_eq!(sink.path.as_deref(), Some(first.as_path()));
        assert_eq!(sink.max_bytes, 512 * 1024);

        let (lvl2, path2, cfg2) =
            apply_reload(&mut sink, "warn", second_dir.to_str().unwrap(), 1024).unwrap();
        assert_eq!(lvl2, Level::Warn);
        assert_eq!(path2.as_deref(), Some(expected_second.as_path()));
        assert_eq!(cfg2.file, expected_second.to_string_lossy());
        sink.write_line(b"line-two\n");
        assert_eq!(fs::read_to_string(&expected_second).unwrap(), "line-two\n");

        let (lvl3, path3, cfg3) = apply_reload(&mut sink, "info", "none", 256).unwrap();
        assert_eq!(lvl3, Level::Info);
        assert!(path3.is_none());
        assert_eq!(cfg3.file, "none");
        assert!(sink.opened.is_none());

        let _ = fs::remove_dir_all(&dir);
    }
}
