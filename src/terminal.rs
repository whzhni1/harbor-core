use crate::reply::fail_status;
use crate::state::AppState;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

const MAX_SESSIONS: usize = 16;
const INITIAL_OUTPUT_CAP: usize = 64 * 1024;
const REAPER_TICK: Duration = Duration::from_secs(30);

enum SpawnKind {
    Local,
    Remote(crate::ssh::Target),
}

struct SpawnSpec {
    kind: SpawnKind,
    cwd: Option<String>,
    prefill: Option<String>,
    no_login: bool,
}

#[derive(Deserialize)]
pub struct WsParams {
    session: Option<String>,
    device: Option<String>,
    path: Option<String>,
    file: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
}

#[derive(Debug, PartialEq)]
enum Control {
    Resize { cols: u16, rows: u16 },
    Close,
    Ping,
}

enum StreamMsg {
    Data(Vec<u8>),
    AuthPrompt,
    Ready,
    Exit,
}

struct Shared {
    ring: VecDeque<u8>,
    initial_output: VecDeque<u8>,
    initial_attached: bool,
    subscribers: Vec<UnboundedSender<StreamMsg>>,
    attached: usize,
    detached_at: Option<Instant>,
    startup_ready: bool,
    auth_prompt: bool,
    exited: bool,
}

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    match mutex.lock() {
        Ok(value) => value,
        Err(poisoned) => poisoned.into_inner(),
    }
}

enum SessionIo {
    Local {
        master: Mutex<Box<dyn MasterPty + Send>>,
        writer: Mutex<Box<dyn Write + Send>>,
        child: Mutex<Box<dyn Child + Send + Sync>>,
    },
    Remote(crate::ssh::PtySession),
}

pub struct Session {
    io: SessionIo,
    device_id: Option<String>,
    shared: Arc<Mutex<Shared>>,
}

impl Session {
    fn write_input(&self, data: &[u8]) -> std::io::Result<()> {
        match &self.io {
            SessionIo::Local { writer, .. } => {
                let mut writer = guard(writer);
                writer.write_all(data)?;
                writer.flush()
            }
            SessionIo::Remote(pty) => pty.write_input(data),
        }
    }

    fn mark_startup_auth_prompt(&self) {
        let subscribers = {
            let mut shared = guard(&self.shared);
            if shared.startup_ready || shared.auth_prompt {
                return;
            }
            shared.auth_prompt = true;
            shared.subscribers.clone()
        };
        for sender in subscribers {
            let _ = sender.send(StreamMsg::AuthPrompt);
        }
    }

    fn clear_startup_auth_prompt(&self) {
        guard(&self.shared).auth_prompt = false;
    }

    fn mark_startup_ready(&self) {
        let subscribers = {
            let mut shared = guard(&self.shared);
            if shared.startup_ready {
                return;
            }
            shared.startup_ready = true;
            shared.auth_prompt = false;
            shared.subscribers.clone()
        };
        for sender in subscribers {
            let _ = sender.send(StreamMsg::Ready);
        }
    }

    fn resize(&self, cols: u16, rows: u16) {
        match &self.io {
            SessionIo::Local { master, .. } => {
                let _ = guard(master).resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                });
            }
            SessionIo::Remote(pty) => pty.resize(cols, rows),
        }
    }

    fn detach(&self, sender: &UnboundedSender<StreamMsg>) {
        let mut shared = guard(&self.shared);
        shared
            .subscribers
            .retain(|entry| !entry.same_channel(sender));
        shared.attached = shared.attached.saturating_sub(1);
        if shared.attached == 0 {
            shared.detached_at = Some(Instant::now());
        }
    }

    fn kill(&self) {
        match &self.io {
            SessionIo::Local { child, .. } => {
                let _ = guard(child).kill();
            }
            SessionIo::Remote(pty) => pty.kill(),
        }
    }
}

pub struct Registry {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    reaper_started: AtomicBool,
}

impl Default for Registry {
    fn default() -> Self {
        Registry {
            sessions: Mutex::new(HashMap::new()),
            reaper_started: AtomicBool::new(false),
        }
    }
}

impl Drop for Registry {
    fn drop(&mut self) {
        for session in guard(&self.sessions).values() {
            session.kill();
        }
    }
}

fn remove_session(registry: &Arc<Registry>, id: &str) {
    if let Some(session) = guard(&registry.sessions).remove(id) {
        session.kill();
    }
}

fn reap_registry(registry: &Arc<Registry>, idle_secs: u64) {
    let mut sessions = guard(&registry.sessions);
    let expired: Vec<String> = sessions
        .iter()
        .filter(|(_, session)| {
            let shared = guard(&session.shared);
            if shared.attached != 0 {
                return false;
            }
            if shared.exited {
                return true;
            }
            if idle_secs == 0 {
                return false;
            }
            shared
                .detached_at
                .map(|at| at.elapsed() > Duration::from_secs(idle_secs))
                .unwrap_or(false)
        })
        .map(|(id, _)| id.clone())
        .collect();
    for id in expired {
        if let Some(session) = sessions.remove(&id) {
            session.kill();
        }
    }
}

fn ensure_reaper(registry: &Arc<Registry>, st: Arc<AppState>) {
    if registry.reaper_started.swap(true, Ordering::Relaxed) {
        return;
    }
    let registry = Arc::clone(registry);
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(REAPER_TICK).await;
            let idle = st.prefs().terminal_idle.max(0) as u64;
            reap_registry(&registry, idle);
        }
    });
}

fn evict_detached_remote(registry: &Arc<Registry>, device_id: &str) {
    let evicted = {
        let mut sessions = guard(&registry.sessions);
        let victim = sessions
            .iter()
            .filter(|(_, session)| session.device_id.as_deref() == Some(device_id))
            .filter_map(|(id, session)| {
                let shared = guard(&session.shared);
                if shared.attached == 0 {
                    Some((id.clone(), shared.detached_at))
                } else {
                    None
                }
            })
            .min_by_key(|(_, at)| *at)
            .map(|(id, _)| id);
        victim.and_then(|id| sessions.remove(&id))
    };
    if let Some(session) = evicted {
        session.kill();
    }
}

fn spawn_local_io(
    cwd: Option<&str>,
    no_login: bool,
    cols: u16,
    rows: u16,
) -> Result<(SessionIo, Box<dyn Read + Send>, bool), String> {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| format!("PTY error: {error}"))?;
    let (builder, needs_inject) = build_command(cwd, no_login)?;
    let child = pair
        .slave
        .spawn_command(builder)
        .map_err(|error| format!("Shell start failed: {error}"))?;
    drop(pair.slave);
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| format!("PTY writer error: {error}"))?;
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| format!("PTY reader error: {error}"))?;
    let io = SessionIo::Local {
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
    };
    Ok((io, reader, needs_inject))
}

async fn attach_session(
    registry: &Arc<Registry>,
    id: &str,
    spec: SpawnSpec,
    cols: u16,
    rows: u16,
    ring_cap: usize,
    idle_secs: u64,
) -> Result<Arc<Session>, String> {
    let need_reap = {
        let mut sessions = guard(&registry.sessions);
        if let Some(session) = sessions.get(id) {
            if !guard(&session.shared).exited {
                return Ok(Arc::clone(session));
            }
            sessions.remove(id);
        }
        sessions.len() >= MAX_SESSIONS
    };
    if need_reap {
        reap_registry(registry, idle_secs);
        if guard(&registry.sessions).len() >= MAX_SESSIONS {
            return Err("Too many terminal sessions".to_string());
        }
    }
    if let SpawnKind::Remote(target) = &spec.kind {
        if !crate::ssh::has_terminal_slot(target).await {
            evict_detached_remote(registry, &target.id);
        }
    }
    let session = spawn_session(registry, id, spec, cols, rows, ring_cap).await?;
    let duplicate = {
        let mut sessions = guard(&registry.sessions);
        match sessions.get(id) {
            Some(existing) if !guard(&existing.shared).exited => Some(Arc::clone(existing)),
            _ => {
                sessions.insert(id.to_string(), Arc::clone(&session));
                None
            }
        }
    };
    if let Some(existing) = duplicate {
        session.kill();
        return Ok(existing);
    }
    Ok(session)
}

async fn spawn_session(
    registry: &Arc<Registry>,
    id: &str,
    spec: SpawnSpec,
    cols: u16,
    rows: u16,
    ring_cap: usize,
) -> Result<Arc<Session>, String> {
    let startup_pending = spec.prefill.is_some();
    let shared = Arc::new(Mutex::new(Shared {
        ring: VecDeque::new(),
        initial_output: VecDeque::new(),
        initial_attached: false,
        subscribers: Vec::new(),
        attached: 0,
        detached_at: Some(Instant::now()),
        startup_ready: !startup_pending,
        auth_prompt: false,
        exited: false,
    }));
    let weak = Arc::downgrade(registry);
    let thread_id = id.to_string();
    let (io, device_id, reader, needs_inject) = match spec.kind {
        SpawnKind::Remote(target) => {
            let dev = target.id.clone();
            let cwd = spec.cwd.as_deref();
            let (pty, needs_inject) =
                crate::ssh::open_pty_async(&target, cols, rows, !spec.no_login, cwd).await?;
            let reader = pty
                .output
                .try_clone()
                .map_err(|error| format!("PTY reader error: {error}"))?;
            let boxed: Box<dyn Read + Send> = Box::new(reader);
            (SessionIo::Remote(pty), Some(dev), boxed, needs_inject)
        }
        SpawnKind::Local => {
            let (io, reader, needs_inject) =
                spawn_local_io(spec.cwd.as_deref(), spec.no_login, cols, rows)?;
            (io, None, reader, needs_inject)
        }
    };
    let session = Arc::new(Session {
        io,
        device_id,
        shared: Arc::clone(&shared),
    });
    start_terminal_input(&session, spec.cwd, needs_inject, spec.prefill);
    std::thread::spawn(move || reader_loop(thread_id, weak, reader, shared, ring_cap));
    Ok(session)
}

fn start_terminal_input(
    session: &Arc<Session>,
    cwd: Option<String>,
    needs_inject: bool,
    prefill: Option<String>,
) {
    let cwd = cwd.filter(|_| needs_inject);
    if cwd.is_none() && prefill.is_none() {
        return;
    }
    let (tx, rx) = unbounded_channel();
    let exited = {
        let mut state = guard(&session.shared);
        if state.exited {
            true
        } else {
            state.subscribers.push(tx.clone());
            false
        }
    };
    if exited {
        session.mark_startup_ready();
        return;
    }
    let cleanup_tx = tx.clone();
    let worker_session = Arc::clone(session);
    let result = std::thread::Builder::new()
        .name("harbor-term-startup".into())
        .spawn(move || inject_terminal_input(worker_session, cwd, prefill, tx, rx));
    if result.is_err() {
        session.mark_startup_ready();
        let mut state = guard(&session.shared);
        state
            .subscribers
            .retain(|entry| !entry.same_channel(&cleanup_tx));
    }
}

fn inject_terminal_input(
    session: Arc<Session>,
    cwd: Option<String>,
    prefill: Option<String>,
    tx: UnboundedSender<StreamMsg>,
    mut rx: tokio::sync::mpsc::UnboundedReceiver<StreamMsg>,
) {
    let deadline = Instant::now() + Duration::from_secs(120);
    let mut ready = true;
    if let Some(cwd) = cwd {
        if wait_for_shell_prompt(&session, &mut rx, deadline) {
            let command = format!("\x15cd -- {}\r", crate::paths::posix_single_quote(&cwd));
            ready = session.write_input(command.as_bytes()).is_ok();
        } else {
            ready = false;
        }
    }
    if ready {
        if let Some(prefill) = prefill {
            if wait_for_shell_prompt(&session, &mut rx, deadline) {
                let _ = session.write_input(prefill.as_bytes());
            }
        }
    }
    session.mark_startup_ready();
    let mut state = guard(&session.shared);
    state.subscribers.retain(|entry| !entry.same_channel(&tx));
}

fn wait_for_shell_prompt(
    session: &Arc<Session>,
    rx: &mut tokio::sync::mpsc::UnboundedReceiver<StreamMsg>,
    deadline: Instant,
) -> bool {
    let mut buf = Vec::new();
    let mut last_data = Instant::now();
    let mut auth_prompt_notified = false;
    while Instant::now() < deadline {
        if guard(&session.shared).exited {
            return false;
        }
        match rx.try_recv() {
            Ok(StreamMsg::Data(chunk)) => {
                buf.extend_from_slice(&chunk);
                if buf.len() > 16_384 {
                    let overflow = buf.len() - 16_384;
                    buf.drain(..overflow);
                }
                last_data = Instant::now();
                auth_prompt_notified = false;
            }
            Ok(StreamMsg::AuthPrompt) | Ok(StreamMsg::Ready) => {}
            Ok(StreamMsg::Exit) => return false,
            Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => return false,
            Err(tokio::sync::mpsc::error::TryRecvError::Empty) => {
                if last_data.elapsed() >= Duration::from_millis(200) {
                    let output = String::from_utf8_lossy(&buf);
                    if looks_like_shell_prompt(&output) {
                        session.clear_startup_auth_prompt();
                        return true;
                    }
                    if !auth_prompt_notified && looks_like_auth_prompt(&output) {
                        session.mark_startup_auth_prompt();
                        auth_prompt_notified = true;
                    }
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
    false
}

fn terminal_file_prefill(file_path: &str, cwd: Option<&str>) -> Option<String> {
    let file_path = crate::paths::normalize_path(file_path)?;
    if file_path == "/" || file_path.chars().any(|ch| ch.is_control()) {
        return None;
    }
    let parent = crate::paths::parent_path(&file_path)?;
    let value = if cwd == Some(parent.as_str()) {
        format!("./{}", crate::paths::path_name(&file_path))
    } else {
        file_path
    };
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric()
            || matches!(ch, '_' | '.' | '-' | '/')
            || (!ch.is_ascii() && !ch.is_whitespace())
        {
            escaped.push(ch);
        } else {
            escaped.push('\\');
            escaped.push(ch);
        }
    }
    escaped.push(' ');
    Some(escaped)
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' {
            match chars.peek() {
                Some('[') => {
                    chars.next();
                    for next in chars.by_ref() {
                        if ('@'..='~').contains(&next) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    while let Some(next) = chars.next() {
                        if next == '\u{7}' {
                            break;
                        }
                        if next == '\u{1b}' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                Some('(' | ')' | '*' | '+') => {
                    chars.next();
                    chars.next();
                }
                Some(_) => {
                    chars.next();
                }
                None => {}
            }
            continue;
        }
        out.push(ch);
    }
    out
}

fn last_visible_line(text: &str) -> String {
    let cleaned = strip_ansi(text);
    let line = cleaned
        .lines()
        .rev()
        .find(|entry| !entry.trim().is_empty())
        .unwrap_or("");
    line.rsplit('\r')
        .find(|segment| !segment.trim().is_empty())
        .unwrap_or(line)
        .trim_end()
        .to_string()
}

fn looks_like_auth_prompt(text: &str) -> bool {
    let line = last_visible_line(text).to_ascii_lowercase();
    line.ends_with(':')
        && (line.contains("login") || line.contains("username") || line.contains("password"))
}

fn looks_like_shell_prompt(text: &str) -> bool {
    let line = last_visible_line(text);
    if line.is_empty() {
        return false;
    }
    let lower = line.to_ascii_lowercase();
    if lower.contains("login:") || lower.contains("password:") {
        return false;
    }
    matches!(
        line.chars().last(),
        Some('#') | Some('$') | Some('%') | Some('>')
    )
}

fn reader_loop(
    id: String,
    registry: std::sync::Weak<Registry>,
    mut reader: Box<dyn Read + Send>,
    shared: Arc<Mutex<Shared>>,
    ring_cap: usize,
) {
    let mut buffer = [0u8; 8192];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(size) => {
                let chunk = buffer[..size].to_vec();
                let mut state = guard(&shared);
                ring_push(&mut state.ring, &chunk, ring_cap);
                if !state.initial_attached {
                    ring_push(&mut state.initial_output, &chunk, INITIAL_OUTPUT_CAP);
                }
                for sender in state.subscribers.iter() {
                    let _ = sender.send(StreamMsg::Data(chunk.clone()));
                }
            }
            Err(_) => break,
        }
    }
    let subscribers: Vec<UnboundedSender<StreamMsg>> = {
        let mut state = guard(&shared);
        state.exited = true;
        state.subscribers.clone()
    };
    for sender in subscribers {
        let _ = sender.send(StreamMsg::Exit);
    }
    if let Some(registry) = registry.upgrade() {
        remove_session(&registry, &id);
    }
}

fn ring_push(ring: &mut VecDeque<u8>, chunk: &[u8], cap: usize) {
    if cap == 0 {
        return;
    }
    ring.extend(chunk.iter().copied());
    let overflow = ring.len().saturating_sub(cap);
    if overflow > 0 {
        ring.drain(..overflow);
    }
}

fn parse_control(text: &str) -> Option<Control> {
    let value: Value = serde_json::from_str(text).ok()?;
    match value.get("type").and_then(Value::as_str)? {
        "resize" => {
            let cols = value.get("cols").and_then(Value::as_u64)?;
            let rows = value.get("rows").and_then(Value::as_u64)?;
            Some(Control::Resize {
                cols: (cols as u16).clamp(2, 500),
                rows: (rows as u16).clamp(2, 300),
            })
        }
        "close" => Some(Control::Close),
        "ping" => Some(Control::Ping),
        _ => None,
    }
}

pub fn valid_session_id(id: &str) -> bool {
    let length = id.len();
    (8..=64).contains(&length)
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

fn login_shell() -> CommandBuilder {
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .filter(|value| PathBuf::from(value).exists())
        .unwrap_or_else(|| "/bin/sh".to_string());
    let mut command = CommandBuilder::new(shell);
    command.arg("-l");
    command
}

fn build_command(cwd: Option<&str>, no_login: bool) -> Result<(CommandBuilder, bool), String> {
    let use_login =
        !no_login && unsafe { libc::geteuid() } == 0 && std::path::Path::new("/bin/login").exists();
    let mut builder = if use_login {
        CommandBuilder::new("/bin/login")
    } else {
        login_shell()
    };
    for (key, value) in std::env::vars() {
        builder.env(key, value);
    }
    builder.env("TERM", "xterm-256color");
    builder.env("COLORTERM", "truecolor");
    let mut needs_inject = false;
    if let Some(path) = cwd {
        if use_login {
            needs_inject = true;
        } else {
            builder.cwd(path);
            builder.env("PWD", path);
        }
    }
    Ok((builder, needs_inject))
}

fn remote_target(st: &AppState, device_id: &str) -> Result<crate::ssh::Target, String> {
    let device =
        crate::remote::find_device(st, device_id).ok_or_else(|| "Device not found".to_string())?;
    crate::remote::ensure_trusted(st, &device).map_err(|error| error.message)?;
    Ok(crate::remote::authenticated_target(st, &device))
}

pub async fn ws_endpoint(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(params): Query<WsParams>,
    ws: WebSocketUpgrade,
) -> Response {
    if st.session_id(&headers).is_none() {
        return fail_status(StatusCode::UNAUTHORIZED, 401, "Unauthorized", Value::Null);
    }
    let id = params.session.as_deref().unwrap_or_default();
    if !valid_session_id(id) {
        return fail_status(StatusCode::BAD_REQUEST, 1, "Invalid session", Value::Null);
    }
    let cols = params.cols.unwrap_or(80).clamp(2, 500);
    let rows = params.rows.unwrap_or(300).clamp(2, 300);
    let device = params
        .device
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let prefs = st.prefs();
    let start_cwd = if prefs.terminal_open_cwd == 1 {
        params
            .path
            .as_deref()
            .and_then(crate::paths::normalize_path)
    } else {
        None
    };
    let file_path = params
        .file
        .as_deref()
        .and_then(crate::paths::normalize_path)
        .filter(|path| path.as_str() != "/");
    let ping = prefs.terminal_ping.clamp(5, 600) as u64;
    let idle = prefs.terminal_idle.max(0) as u64;
    let ring_cap = if prefs.terminal_replay == 1 {
        prefs.terminal_ring_kb.clamp(16, 4096) as usize * 1024
    } else {
        0
    };
    let kind = match device {
        Some(device_id) => match remote_target(&st, device_id) {
            Ok(target) => SpawnKind::Remote(target),
            Err(message) => {
                return fail_status(StatusCode::SERVICE_UNAVAILABLE, 1, &message, Value::Null)
            }
        },
        None => SpawnKind::Local,
    };
    let cwd = if device.is_some() {
        start_cwd
    } else {
        start_cwd.filter(|path| std::path::Path::new(path).is_dir())
    };
    let prefill = file_path
        .as_deref()
        .and_then(|file| terminal_file_prefill(file, cwd.as_deref()));
    let no_login = prefs.terminal_no_login == 1;
    let spec = SpawnSpec {
        kind,
        cwd,
        prefill,
        no_login,
    };
    let target_label = match device {
        Some(device_id) => format!("remote:{}", crate::logger::safe_token(device_id)),
        None => "local".to_string(),
    };
    let session = match attach_session(&st.terminal, id, spec, cols, rows, ring_cap, idle).await {
        Ok(session) => session,
        Err(message) => {
            return fail_status(StatusCode::SERVICE_UNAVAILABLE, 1, &message, Value::Null)
        }
    };
    let sid = id.to_string();
    let msg = format!("terminal connected session={sid} target={target_label} no_login={no_login}");
    crate::log_info!("{msg}");
    ensure_reaper(&st.terminal, Arc::clone(&st));
    ws.on_upgrade(move |socket| ws_loop(session, socket, ping, sid))
        .into_response()
}

async fn ws_loop(session: Arc<Session>, socket: WebSocket, ping_secs: u64, sid: String) {
    let (mut socket_tx, mut socket_rx) = socket.split();
    let (out_tx, mut out_rx) = unbounded_channel::<StreamMsg>();
    let (replay, exited, startup_ready, auth_prompt) = {
        let mut shared = guard(&session.shared);
        shared.subscribers.push(out_tx.clone());
        shared.attached += 1;
        shared.detached_at = None;
        let replay: Vec<u8> = if shared.ring.is_empty() {
            shared.initial_output.iter().copied().collect()
        } else {
            shared.ring.iter().copied().collect()
        };
        shared.initial_attached = true;
        shared.initial_output.clear();
        (
            replay,
            shared.exited,
            shared.startup_ready,
            shared.auth_prompt,
        )
    };
    if !replay.is_empty()
        && socket_tx
            .send(Message::Binary(replay.into()))
            .await
            .is_err()
    {
        session.detach(&out_tx);
        return;
    }
    if exited {
        let _ = socket_tx
            .send(Message::Text(r#"{"type":"exit"}"#.into()))
            .await;
        session.detach(&out_tx);
        return;
    }
    if startup_ready
        && socket_tx
            .send(Message::Text(r#"{"type":"ready"}"#.into()))
            .await
            .is_err()
    {
        session.detach(&out_tx);
        return;
    }
    if auth_prompt
        && socket_tx
            .send(Message::Text(r#"{"type":"auth"}"#.into()))
            .await
            .is_err()
    {
        session.detach(&out_tx);
        return;
    }
    let ping_interval = Duration::from_secs(ping_secs);
    let rx_limit = std::cmp::max(Duration::from_secs(60), ping_interval * 5 / 2);
    let mut ping = tokio::time::interval(ping_interval);
    ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            incoming = socket_rx.next() => match incoming {
                Some(Ok(Message::Binary(data))) => {
                    last_seen = Instant::now();
                    if data.iter().any(|byte| matches!(*byte, b'\r' | b'\n')) {
                        session.clear_startup_auth_prompt();
                    }
                    let _ = session.write_input(&data);
                }
                Some(Ok(Message::Text(text))) => {
                    last_seen = Instant::now();
                    match parse_control(&text) {
                        Some(Control::Resize { cols, rows }) => session.resize(cols, rows),
                        Some(Control::Close) => break,
                        Some(Control::Ping) => {}
                        None => {}
                    }
                }
                Some(Ok(Message::Ping(data))) => {
                    last_seen = Instant::now();
                    if socket_tx.send(Message::Pong(data)).await.is_err() {
                        break;
                    }
                }
                Some(Ok(Message::Pong(_))) => {
                    last_seen = Instant::now();
                }
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(_)) => break,
            },
            outgoing = out_rx.recv() => match outgoing {
                Some(StreamMsg::Data(chunk)) => {
                    if socket_tx.send(Message::Binary(chunk.into())).await.is_err() {
                        break;
                    }
                }
                Some(StreamMsg::AuthPrompt) => {
                    if socket_tx.send(Message::Text(r#"{"type":"auth"}"#.into())).await.is_err() {
                        break;
                    }
                }
                Some(StreamMsg::Ready) => {
                    if socket_tx.send(Message::Text(r#"{"type":"ready"}"#.into())).await.is_err() {
                        break;
                    }
                }
                Some(StreamMsg::Exit) => {
                    let _ = socket_tx.send(Message::Text(r#"{"type":"exit"}"#.into())).await;
                    break;
                }
                None => break,
            },
            _ = ping.tick() => {
                if last_seen.elapsed() > rx_limit {
                    break;
                }
                if socket_tx.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
        }
    }
    session.detach(&out_tx);
    crate::log_info!("terminal disconnected session={sid}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_is_capped_from_the_front() {
        let mut ring: VecDeque<u8> = VecDeque::new();
        ring_push(&mut ring, &[1u8; 100], 1024);
        ring_push(&mut ring, &[2u8; 1024], 1024);
        assert_eq!(ring.len(), 1024);
        assert_eq!(ring.front().copied(), Some(2u8));
        assert_eq!(ring.back().copied(), Some(2u8));
    }

    #[test]
    fn ring_keeps_small_chunks_intact() {
        let mut ring: VecDeque<u8> = VecDeque::new();
        ring_push(&mut ring, b"hello", 1024);
        assert_eq!(ring.iter().copied().collect::<Vec<u8>>(), b"hello");
    }

    #[test]
    fn ring_disabled_when_cap_zero() {
        let mut ring: VecDeque<u8> = VecDeque::new();
        ring_push(&mut ring, b"hello", 1024);
        ring_push(&mut ring, b"world", 0);
        assert_eq!(ring.iter().copied().collect::<Vec<u8>>(), b"hello");
    }

    #[test]
    fn control_messages_parse() {
        assert_eq!(
            parse_control(r#"{"type":"resize","cols":120,"rows":40}"#),
            Some(Control::Resize {
                cols: 120,
                rows: 40
            })
        );
        assert_eq!(parse_control(r#"{"type":"close"}"#), Some(Control::Close));
        assert_eq!(parse_control(r#"{"type":"ping"}"#), Some(Control::Ping));
        assert_eq!(
            parse_control(r#"{"type":"resize","cols":0,"rows":0}"#),
            Some(Control::Resize { cols: 2, rows: 2 })
        );
        assert_eq!(parse_control("not json"), None);
        assert_eq!(parse_control(r#"{"type":"other"}"#), None);
    }

    #[test]
    fn session_ids_are_validated() {
        assert!(valid_session_id("term-abc_123456"));
        assert!(!valid_session_id("short"));
        assert!(!valid_session_id("bad id with spaces"));
        assert!(!valid_session_id(&"x".repeat(80)));
        assert!(!valid_session_id("../../../etc"));
    }

    fn assert_login_shell_builder(builder: &CommandBuilder) {
        let program = builder.get_argv()[0].to_string_lossy().to_string();
        assert!(program.ends_with("sh") || program.ends_with("bash") || program.ends_with("zsh"));
        assert_eq!(
            builder
                .get_argv()
                .get(1)
                .map(|a| a.to_string_lossy().to_string())
                .as_deref(),
            Some("-l")
        );
    }

    #[test]
    fn local_command_prefers_login_shell() {
        let (builder, inject) = build_command(None, false).unwrap();
        assert!(!inject);
        assert_eq!(
            builder.get_env("TERM"),
            Some(std::ffi::OsStr::new("xterm-256color"))
        );
        let program = builder.get_argv()[0].to_string_lossy().to_string();
        if unsafe { libc::geteuid() } == 0 && std::path::Path::new("/bin/login").exists() {
            assert_eq!(program, "/bin/login");
            let (_, with_cwd) = build_command(Some("/tmp"), false).unwrap();
            assert!(with_cwd);
        } else {
            assert_login_shell_builder(&builder);
            let (cwd_builder, with_cwd) = build_command(Some("/tmp"), false).unwrap();
            assert!(!with_cwd);
            let expected = Some(std::ffi::OsStr::new("/tmp"));
            assert_eq!(cwd_builder.get_env("PWD"), expected);
        }
    }

    #[test]
    fn local_command_skips_login_when_no_login_enabled() {
        let (builder, inject) = build_command(Some("/tmp"), true).unwrap();
        assert!(!inject);
        assert_login_shell_builder(&builder);
        let expected = Some(std::ffi::OsStr::new("/tmp"));
        assert_eq!(builder.get_env("PWD"), expected);
    }

    #[test]
    fn terminal_file_prefill_uses_the_current_directory_and_leaves_an_editable_space() {
        assert_eq!(
            terminal_file_prefill("/tmp/myfile.bin", Some("/tmp")).as_deref(),
            Some("./myfile.bin ")
        );
        assert_eq!(
            terminal_file_prefill("/tmp/a b", Some("/tmp")).as_deref(),
            Some("./a\\ b ")
        );
        assert_eq!(
            terminal_file_prefill("/tmp/o'clock", Some("/tmp")).as_deref(),
            Some("./o\\'clock ")
        );
        assert_eq!(
            terminal_file_prefill("/tmp/$(touch x);file", Some("/tmp")).as_deref(),
            Some("./\\$\\(touch\\ x\\)\\;file ")
        );
        assert_eq!(
            terminal_file_prefill("/tmp/a b", None).as_deref(),
            Some("/tmp/a\\ b ")
        );
        assert!(terminal_file_prefill("/tmp/a\nb", Some("/tmp")).is_none());
    }

    #[test]
    fn auth_prompts_are_detected_without_matching_shell_prompts() {
        assert!(looks_like_auth_prompt("OpenWrt login: "));
        assert!(looks_like_auth_prompt("Username: "));
        assert!(looks_like_auth_prompt("root@host's password: "));
        assert!(looks_like_auth_prompt("\u{1b}[31mPassword:\u{1b}[0m "));
        assert!(!looks_like_auth_prompt("root@OpenWrt:~# "));
        assert!(!looks_like_auth_prompt("login: root"));
    }

    #[test]
    fn shell_prompt_ignores_login_and_ansi() {
        assert!(!looks_like_shell_prompt("OpenWrt login: "));
        assert!(!looks_like_shell_prompt("Password: "));
        assert!(looks_like_shell_prompt("root@OpenWrt:~# "));
        assert!(looks_like_shell_prompt(
            "\u{1b}[1;32mroot@host\u{1b}[0m:\u{1b}[1;34m~\u{1b}[0m# "
        ));
        assert!(looks_like_shell_prompt("user@host:~$"));
        assert!(looks_like_shell_prompt(
            "\u{1b}]0;host: /tmp\u{1b}\\user:/tmp$ "
        ));
        assert!(looks_like_shell_prompt(
            "\u{1b}[1m%\u{1b}[m \r\u{1b}(Buser:/tmp% "
        ));
        assert!(!looks_like_shell_prompt("starting\u{1b}>"));
    }
}
