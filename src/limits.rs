//! Connection, transfer and body limits, request logging and client IP resolution.

use crate::logger;
use crate::reply::fail_code;
use crate::state::AppState;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::middleware::Next;
use axum::response::Response;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Semaphore;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BodyReadError {
    TooLarge,
    Invalid,
    TimedOut,
}

pub(crate) async fn read_body_limited(req: Request, limit: u64) -> Result<Vec<u8>, BodyReadError> {
    read_body_limited_with_idle(req, limit, None).await
}

pub(crate) async fn read_body_limited_with_idle(
    req: Request,
    limit: u64,
    idle: Option<std::time::Duration>,
) -> Result<Vec<u8>, BodyReadError> {
    use futures_util::StreamExt;
    let mut stream = req.into_body().into_data_stream();
    let mut out = Vec::new();
    loop {
        let next = match idle {
            Some(timeout) => tokio::time::timeout(timeout, stream.next())
                .await
                .map_err(|_| BodyReadError::TimedOut)?,
            None => stream.next().await,
        };
        let Some(chunk) = next else {
            break;
        };
        let bytes = chunk.map_err(|_| BodyReadError::Invalid)?;
        if (out.len() as u64).saturating_add(bytes.len() as u64) > limit {
            return Err(BodyReadError::TooLarge);
        }
        out.extend_from_slice(&bytes);
    }
    Ok(out)
}

pub struct Limits {
    pub connections: Arc<Semaphore>,
    pub transfers: Arc<Semaphore>,
}

impl Limits {
    pub fn new(max_connections: usize, max_transfers: usize) -> Limits {
        Limits {
            connections: Arc::new(Semaphore::new(max_connections.clamp(1, 512))),
            transfers: Arc::new(Semaphore::new(max_transfers.clamp(1, 64))),
        }
    }

    pub fn begin_transfer(&self) -> Option<tokio::sync::OwnedSemaphorePermit> {
        self.transfers.clone().try_acquire_owned().ok()
    }
}

struct RequestTrace {
    req_id: Option<u64>,
    method: Method,
    raw_path: String,
    initial_label: String,
    is_static: bool,
    range_header: Option<String>,
}

fn log_request(trace: &RequestTrace, elapsed_ms: u128, response: &Response) {
    let status = response.status();
    let is_logs_api = trace.raw_path == "/api/v1/logs" || trace.raw_path == "/api/v1/logs_clear";
    if status == StatusCode::SWITCHING_PROTOCOLS || (is_logs_api && status.is_success()) {
        return;
    }
    let fail = response.extensions().get::<logger::FailInfo>();
    let meta = response.extensions().get::<logger::RequestMeta>();
    let is_slow = elapsed_ms >= logger::SLOW_REQUEST_MS;
    let effective_static = trace.is_static || meta.is_some_and(|item| item.is_static);
    let quiet_base = match meta {
        Some(item) => item.quiet_info,
        None => logger::is_quiet_request(&trace.raw_path, &trace.method),
    };
    let quiet_info = quiet_base || logger::is_range_resume(status, trace.range_header.as_deref());
    let level = if status.is_server_error() {
        logger::Level::Error
    } else if status == StatusCode::UNAUTHORIZED {
        logger::Level::Debug
    } else if status.is_client_error() || fail.is_some() || is_slow {
        logger::Level::Warn
    } else if effective_static {
        return;
    } else if quiet_info {
        logger::Level::Debug
    } else {
        logger::Level::Info
    };
    if !logger::enabled(level) {
        return;
    }
    let default_label = trace.initial_label.as_str();
    let label = meta.map_or(default_label, |item| item.label.as_str());
    let code = status.as_u16();
    let id_part = match trace.req_id {
        Some(id) => format!("[req={id}] "),
        None => String::new(),
    };
    let slow_part = if is_slow { " slow=1" } else { "" };
    let err_part = match fail {
        Some(info) => {
            let msg = logger::sanitize_field(&info.message, 256);
            format!(" code={} err=\"{msg}\"", info.code)
        }
        None => String::new(),
    };
    let line = format!("{id_part}{label} status={code} ms={elapsed_ms}{slow_part}{err_part}");
    match level {
        logger::Level::Error => crate::log_error!("{line}"),
        logger::Level::Warn => crate::log_warn!("{line}"),
        logger::Level::Info => crate::log_info!("{line}"),
        logger::Level::Debug => crate::log_debug!("{line}"),
        logger::Level::Off => {}
    }
}

fn canonical_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(IpAddr::V6(v6), IpAddr::V4),
        v4 => v4,
    }
}

fn parse_header_ip(raw: &str) -> Option<IpAddr> {
    let token = raw.trim().trim_matches('"');
    if token.is_empty() {
        return None;
    }
    if let Ok(ip) = token.parse::<IpAddr>() {
        return Some(canonical_ip(ip));
    }
    if let Ok(addr) = token.parse::<SocketAddr>() {
        return Some(canonical_ip(addr.ip()));
    }
    let stripped = token.strip_prefix('[')?.strip_suffix(']')?;
    stripped.parse::<IpAddr>().ok().map(canonical_ip)
}

pub fn real_client_ip(connect: SocketAddr, headers: &HeaderMap) -> IpAddr {
    let peer = canonical_ip(connect.ip());
    if !peer.is_loopback() {
        return peer;
    }
    let mut last_non_loopback = None;
    let mut last_valid = None;
    for value in headers.get_all("x-forwarded-for") {
        if let Ok(text) = value.to_str() {
            for part in text.split(',') {
                if let Some(ip) = parse_header_ip(part) {
                    last_valid = Some(ip);
                    if !ip.is_loopback() {
                        last_non_loopback = Some(ip);
                    }
                }
            }
        }
    }
    if let Some(ip) = last_non_loopback.or(last_valid) {
        return ip;
    }
    let mut real_ip = None;
    for value in headers.get_all("x-real-ip") {
        if let Ok(text) = value.to_str() {
            if let Some(ip) = parse_header_ip(text) {
                real_ip = Some(ip);
            }
        }
    }
    real_ip.unwrap_or(peer)
}

pub async fn guard(
    State(state): State<Arc<AppState>>,
    mut request: Request,
    next: Next,
) -> Response {
    let method = request.method().clone();
    let raw_path = request.uri().path().to_string();
    let raw_query = request.uri().query().unwrap_or("").to_string();
    let range_header = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim().to_string());
    let target = logger::request_target(&raw_path, &raw_query);
    let initial_label = format!("{method} {target}");
    let is_static = logger::is_static_path(&raw_path, &method);
    let mut trace = RequestTrace {
        req_id: None,
        method,
        raw_path,
        initial_label,
        is_static,
        range_header,
    };
    let permit = match state.limits.connections.clone().try_acquire_owned() {
        Ok(permit) => permit,
        Err(_) => {
            let response = fail_code(
                StatusCode::SERVICE_UNAVAILABLE,
                1,
                "queue_full",
                "Too many concurrent requests",
                serde_json::Value::Null,
            );
            log_request(&trace, 0, &response);
            return response;
        }
    };
    let req_guard = if trace.is_static {
        None
    } else {
        let guard = logger::begin_request(trace.initial_label.clone());
        let id = guard.id();
        trace.req_id = Some(id);
        request.extensions_mut().insert(logger::RequestId(id));
        Some(guard)
    };
    let is_long_operation = raw_query
        .split('&')
        .any(|part| part == "mode=sha256" || part == "mode=search");
    let timeout_seconds = if is_long_operation {
        state.settings.request_timeout.max(3600)
    } else {
        state.settings.request_timeout
    };
    let started = Instant::now();
    let timeout = std::time::Duration::from_secs(timeout_seconds);
    let response = match tokio::time::timeout(timeout, next.run(request)).await {
        Ok(response) => response,
        Err(_) => fail_code(
            StatusCode::REQUEST_TIMEOUT,
            1,
            "request_timeout",
            "The request took too long",
            serde_json::Value::Null,
        ),
    };
    log_request(&trace, started.elapsed().as_millis(), &response);
    drop(req_guard);
    drop(permit);
    response
}

pub async fn session_refresh(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Response {
    let renewal = if matches!(request.uri().path(), "/login" | "/logout") {
        None
    } else {
        renewal_cookie(&state, request.headers())
    };
    let mut response = next.run(request).await;
    if let Some((cookie, key)) = renewal {
        if response.status().is_success() && state.auth_key().as_deref() == Some(key.as_slice()) {
            if let Ok(value) = axum::http::HeaderValue::from_str(&cookie) {
                response.headers_mut().append("set-cookie", value);
            }
        }
    }
    response
}

fn renewal_cookie(state: &AppState, headers: &axum::http::HeaderMap) -> Option<(String, Vec<u8>)> {
    if !state.settings.session_sliding || state.settings.session_idle <= 0 {
        return None;
    }
    let raw = headers.get("cookie").and_then(|v| v.to_str().ok());
    let token = crate::auth::cookie_value(raw, crate::auth::COOKIE_NAME)?;
    let key = state.auth_key()?;
    let now = crate::meta::now_secs();
    let payload = crate::auth::verify_token(&key, &token, now)?;
    let expiry = payload.get("exp").and_then(|v| v.as_i64())?;
    let sid = payload.get("sid").and_then(|v| v.as_str())?;
    let username = payload.get("username").and_then(|v| v.as_str())?;
    let perm = payload.get("perm").and_then(|v| v.as_str())?;
    if sid.is_empty() || username.is_empty() || perm != "session" || !state.sessions.touch(sid, now)
    {
        return None;
    }
    let remaining = expiry.saturating_sub(now);
    if remaining <= 0 {
        return None;
    }
    let max_age = remaining.min(state.settings.session_idle).max(1);
    Some((
        crate::auth::session_cookie(&token, max_age, state.settings.secure_cookie),
        key,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "multi_thread")]
    async fn request_body_idle_timeout_and_byte_limit() {
        use axum::body::Body;
        let request = |body| Request::builder().body(body).unwrap();
        let pending = futures_util::stream::pending::<Result<axum::body::Bytes, std::io::Error>>();
        let result = read_body_limited_with_idle(
            request(Body::from_stream(pending)),
            32,
            Some(std::time::Duration::from_millis(20)),
        )
        .await;
        assert_eq!(result, Err(BodyReadError::TimedOut));
        assert_eq!(
            read_body_limited(request(Body::from("abcd")), 3).await,
            Err(BodyReadError::TooLarge)
        );
    }

    #[test]
    fn clamps_connection_limits() {
        let limits = Limits::new(0, 0);
        assert_eq!(limits.connections.available_permits(), 1);
        assert_eq!(limits.transfers.available_permits(), 1);
        let wide = Limits::new(10_000, 10_000);
        assert_eq!(wide.connections.available_permits(), 512);
        assert_eq!(wide.transfers.available_permits(), 64);
    }

    #[test]
    fn resolves_real_client_ip_behind_loopback_proxy() {
        let loopback: SocketAddr = "127.0.0.1:4321".parse().unwrap();
        let loopback_v6: SocketAddr = "[::1]:4321".parse().unwrap();
        let direct_wan: SocketAddr = "203.0.113.9:4321".parse().unwrap();
        let mapped_lan: SocketAddr = "[::ffff:192.168.1.25]:4321".parse().unwrap();

        let empty = HeaderMap::new();
        assert_eq!(
            real_client_ip(loopback, &empty),
            "127.0.0.1".parse::<IpAddr>().unwrap()
        );
        assert_eq!(
            real_client_ip(mapped_lan, &empty),
            "192.168.1.25".parse::<IpAddr>().unwrap()
        );

        let mut spoofed_direct = HeaderMap::new();
        spoofed_direct.insert("x-forwarded-for", "127.0.0.1".parse().unwrap());
        spoofed_direct.insert("x-real-ip", "192.168.1.10".parse().unwrap());
        assert_eq!(
            real_client_ip(direct_wan, &spoofed_direct),
            "203.0.113.9".parse::<IpAddr>().unwrap()
        );

        let mut spoofed_proxied = HeaderMap::new();
        spoofed_proxied.insert(
            "x-forwarded-for",
            "127.0.0.1, 192.168.1.5, 203.0.113.8".parse().unwrap(),
        );
        assert_eq!(
            real_client_ip(loopback, &spoofed_proxied),
            "203.0.113.8".parse::<IpAddr>().unwrap()
        );

        let mut dup_xff = HeaderMap::new();
        dup_xff.append("x-forwarded-for", "192.168.1.5".parse().unwrap());
        dup_xff.append(
            "x-forwarded-for",
            "198.51.100.7, 127.0.0.1".parse().unwrap(),
        );
        assert_eq!(
            real_client_ip(loopback, &dup_xff),
            "198.51.100.7".parse::<IpAddr>().unwrap()
        );

        let mut lan_proxied = HeaderMap::new();
        lan_proxied.insert("x-forwarded-for", "::ffff:192.168.1.44".parse().unwrap());
        assert_eq!(
            real_client_ip(loopback_v6, &lan_proxied),
            "192.168.1.44".parse::<IpAddr>().unwrap()
        );

        let mut real_ip_hdr = HeaderMap::new();
        real_ip_hdr.insert("x-real-ip", "[fd12:3456::1]:8080".parse().unwrap());
        assert_eq!(
            real_client_ip(loopback, &real_ip_hdr),
            "fd12:3456::1".parse::<IpAddr>().unwrap()
        );
    }
}
