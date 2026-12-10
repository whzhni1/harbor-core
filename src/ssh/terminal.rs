use super::pool;
use super::runtime;
use super::Target;
use russh::client::Msg;
use russh::{Channel, ChannelMsg};
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{FromRawFd, RawFd};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::time::timeout;

const SSH_PTY_TIMEOUT: Duration = Duration::from_secs(15);
const EARLY_OUTPUT_CAP: usize = 32 * 1024;

pub struct PtySession {
    pub input: File,
    pub output: File,
    resize: mpsc::UnboundedSender<(u32, u32)>,
    closing: Arc<AtomicBool>,
    _lease: pool::ChannelGuard,
}

impl PtySession {
    pub fn write_input(&self, data: &[u8]) -> std::io::Result<()> {
        let mut input = self.input.try_clone()?;
        input.write_all(data)?;
        input.flush()
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self.resize.send((cols as u32, rows as u32));
    }

    pub fn kill(&self) {
        self.closing.store(true, Ordering::Relaxed);
        let _ = self.resize.send((0, 0));
    }
}

fn append_capped(buf: &mut Vec<u8>, chunk: &[u8], cap: usize) {
    let keep = cap.saturating_sub(buf.len()).min(chunk.len());
    if keep > 0 {
        buf.extend_from_slice(&chunk[..keep]);
    }
}

async fn wait_channel_success(
    channel: &mut Channel<Msg>,
    what: &str,
    mut early: Option<&mut Vec<u8>>,
) -> Result<(), String> {
    let wait = async {
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Success) => return Ok(()),
                Some(ChannelMsg::Failure) => {
                    return Err(format!("Remote SSH {what} request was refused"));
                }
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    if let Some(buf) = early.as_deref_mut() {
                        append_capped(buf, &data, EARLY_OUTPUT_CAP);
                    }
                }
                Some(ChannelMsg::Close) | None => {
                    return Err(format!("SSH channel closed before {what} started"));
                }
                Some(_) => {}
            }
        }
    };
    timeout(SSH_PTY_TIMEOUT, wait)
        .await
        .map_err(|_| format!("Timed out waiting for remote SSH {what}"))?
}

fn unix_pipe() -> Result<(File, File), String> {
    let mut fds = [0 as RawFd; 2];
    if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC) } != 0 {
        return Err("Cannot create pipe".to_string());
    }
    Ok(unsafe { (File::from_raw_fd(fds[0]), File::from_raw_fd(fds[1])) })
}

#[cfg(test)]
fn open_pty(
    target: &Target,
    cols: u16,
    rows: u16,
    login: bool,
    cwd: Option<&str>,
) -> Result<(PtySession, bool), String> {
    runtime::block_on(open_pty_async(target, cols, rows, login, cwd))
}

async fn request_session_pty(
    channel: &mut Channel<Msg>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let modes = [
        (russh::Pty::ECHO, 1),
        (russh::Pty::ECHOE, 1),
        (russh::Pty::ECHOK, 1),
        (russh::Pty::ECHONL, 0),
        (russh::Pty::ICANON, 1),
        (russh::Pty::ICRNL, 1),
        (russh::Pty::IEXTEN, 1),
        (russh::Pty::ISIG, 1),
        (russh::Pty::IUTF8, 1),
        (russh::Pty::OPOST, 1),
        (russh::Pty::ONLCR, 1),
        (russh::Pty::CS8, 1),
        (russh::Pty::TTY_OP_ISPEED, 38400),
        (russh::Pty::TTY_OP_OSPEED, 38400),
    ];
    let req = channel.request_pty(
        true,
        "xterm-256color",
        cols as u32,
        rows as u32,
        0,
        0,
        &modes,
    );
    timeout(SSH_PTY_TIMEOUT, req)
        .await
        .map_err(|_| "Timed out requesting remote SSH PTY".to_string())?
        .map_err(|error| error.to_string())?;
    wait_channel_success(channel, "PTY", None).await
}

fn login_shell_command(cwd: Option<&str>) -> Option<String> {
    let path = cwd.filter(|value| !value.is_empty())?;
    Some(format!(
        "cd -- {} 2>/dev/null; exec \"${{SHELL:-/bin/sh}}\" -l",
        crate::paths::posix_single_quote(path)
    ))
}

async fn restart_session_pty(
    lease: &pool::ChannelGuard,
    cols: u16,
    rows: u16,
) -> Result<Channel<Msg>, String> {
    let mut channel = timeout(SSH_PTY_TIMEOUT, lease.open_session())
        .await
        .map_err(|_| "Timed out opening remote SSH channel".to_string())??;
    request_session_pty(&mut channel, cols, rows).await?;
    Ok(channel)
}

async fn open_channel_with_retry(
    target: &Target,
    cols: u16,
    rows: u16,
) -> Result<(pool::ChannelGuard, Channel<Msg>), String> {
    let mut retried = false;
    loop {
        let lease = pool::lease_terminal(target).await?;
        match restart_session_pty(&lease, cols, rows).await {
            Ok(channel) => return Ok((lease, channel)),
            Err(error) if !retried && !error.contains("refused") => {
                retried = true;
                drop(lease);
                pool::drop_key(target).await;
                let dev = crate::logger::safe_token(&target.id);
                crate::log_warn!("remote terminal open retry target={dev}: {error}");
            }
            Err(error) => return Err(error),
        }
    }
}

async fn try_exec_pty(
    lease: &pool::ChannelGuard,
    channel: &mut Channel<Msg>,
    size: (u16, u16),
    command: &str,
    what: &str,
    early: &mut Vec<u8>,
) -> Result<bool, String> {
    let mut captured = Vec::new();
    let sent = timeout(SSH_PTY_TIMEOUT, channel.exec(true, command))
        .await
        .is_ok_and(|res| res.is_ok());
    let started = if sent {
        let res = wait_channel_success(channel, what, Some(&mut captured)).await;
        res.is_ok()
    } else {
        false
    };
    if started {
        early.extend_from_slice(&captured);
    } else {
        *channel = restart_session_pty(lease, size.0, size.1).await?;
    }
    Ok(started)
}

pub async fn open_pty_async(
    target: &Target,
    cols: u16,
    rows: u16,
    login: bool,
    cwd: Option<&str>,
) -> Result<(PtySession, bool), String> {
    let (lease, mut channel) = open_channel_with_retry(target, cols, rows).await?;
    let size = (cols, rows);
    let mut early = Vec::new();
    let login_cmd = "/bin/login";
    let started_login = if login {
        try_exec_pty(&lease, &mut channel, size, login_cmd, "login", &mut early).await?
    } else {
        false
    };
    let mut started_cwd_shell = false;
    if !started_login {
        if let Some(cmd) = login_shell_command(cwd) {
            started_cwd_shell =
                try_exec_pty(&lease, &mut channel, size, &cmd, "shell", &mut early).await?;
        }
        if !started_cwd_shell {
            timeout(SSH_PTY_TIMEOUT, channel.request_shell(true))
                .await
                .map_err(|_| "Timed out starting remote SSH shell".to_string())?
                .map_err(|error| error.to_string())?;
            wait_channel_success(&mut channel, "shell", Some(&mut early)).await?;
        }
    }
    let (out_r, out_w) = unix_pipe()?;
    let (in_r, in_w) = unix_pipe()?;
    let (resize_tx, mut resize_rx) = mpsc::unbounded_channel::<(u32, u32)>();
    let closing = Arc::new(AtomicBool::new(false));
    let closing_task = Arc::clone(&closing);
    runtime::spawn_attached("harbor-ssh-pty", move || {
        let fut = pump_pty(channel, in_r, out_w, early, &mut resize_rx, closing_task);
        runtime::block_on(fut);
    })
    .map_err(|_| "Cannot start SSH terminal".to_string())?;
    let needs_inject = cwd.filter(|value| !value.is_empty()).is_some() && !started_cwd_shell;
    Ok((
        PtySession {
            input: in_w,
            output: out_r,
            resize: resize_tx,
            closing,
            _lease: lease,
        },
        needs_inject,
    ))
}

async fn pump_pty(
    channel: Channel<Msg>,
    mut stdin: File,
    mut stdout: File,
    early: Vec<u8>,
    resize: &mut mpsc::UnboundedReceiver<(u32, u32)>,
    closing: Arc<AtomicBool>,
) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    if !early.is_empty() {
        if stdout.write_all(&early).is_err() {
            return;
        }
        let _ = stdout.flush();
    }
    let (mut read_half, write_half) = channel.split();
    let mut writer = write_half.make_writer();
    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let stdin_thread = std::thread::Builder::new()
        .name("harbor-ssh-pty-in".into())
        .spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match stdin.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if stdin_tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        })
        .expect("ssh pty stdin thread");
    let mut reader = read_half.make_reader();
    let mut buf = [0u8; 8192];
    loop {
        if closing.load(Ordering::Relaxed) {
            let _ = write_half.close().await;
            break;
        }
        tokio::select! {
            size = resize.recv() => {
                if closing.load(Ordering::Relaxed) {
                    let _ = write_half.close().await;
                    break;
                }
                if let Some((cols, rows)) = size {
                    if cols > 0 && rows > 0 {
                        let _ = write_half.window_change(cols, rows, 0, 0).await;
                    }
                } else {
                    break;
                }
            }
            chunk = stdin_rx.recv() => {
                match chunk {
                    Some(chunk) => {
                        if writer.write_all(&chunk).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
            n = reader.read(&mut buf) => {
                match n {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if stdout.write_all(&buf[..n]).is_err() {
                            break;
                        }
                        let _ = stdout.flush();
                    }
                }
            }
        }
    }
    drop(stdout);
    let _ = stdin_thread.join();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn read_pty(reader: &mut File, deadline: std::time::Instant) -> Vec<u8> {
        use std::os::fd::AsRawFd;
        let mut collected = Vec::new();
        let mut buf = [0u8; 4096];
        while std::time::Instant::now() < deadline {
            let remain = deadline.saturating_duration_since(std::time::Instant::now());
            let mut pfd = libc::pollfd {
                fd: reader.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            let n = unsafe { libc::poll(&mut pfd, 1, remain.as_millis() as i32) };
            if n <= 0 {
                break;
            }
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => collected.extend_from_slice(&buf[..n]),
                Err(_) => break,
            }
        }
        collected
    }

    #[test]
    fn login_shell_command_quotes_cwd_and_shell() {
        assert_eq!(login_shell_command(None), None);
        assert_eq!(login_shell_command(Some("")), None);
        assert_eq!(
            login_shell_command(Some("/tmp/a b")),
            Some("cd -- '/tmp/a b' 2>/dev/null; exec \"${SHELL:-/bin/sh}\" -l".to_string())
        );
    }

    #[test]
    fn append_capped_preserves_early_output_up_to_limit() {
        let mut buf = Vec::new();
        append_capped(&mut buf, b"OpenWrt ", 12);
        append_capped(&mut buf, b"login: ", 12);
        append_capped(&mut buf, b"extra", 12);
        assert_eq!(buf, b"OpenWrt logi");
    }

    #[ignore = "needs HARBOR_E2E_SSH_PORT"]
    #[test]
    fn e2e_russh_pty_runs_a_remote_command() {
        let _guard = crate::ssh::E2E_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let target = crate::ssh::e2e_target("cfg-e2e-pty", 60).expect("HARBOR_E2E_SSH_PORT");
        let (pty, _) = open_pty(&target, 80, 24, false, None).expect("russh PTY");
        let mut reader = pty.output.try_clone().expect("pty stdout");
        let mut bytes = read_pty(
            &mut reader,
            std::time::Instant::now() + Duration::from_secs(2),
        );
        pty.write_input(b"printf harbor-pty-ok\r")
            .expect("pty stdin");
        bytes.extend(read_pty(
            &mut reader,
            std::time::Instant::now() + Duration::from_secs(3),
        ));
        pty.kill();
        let text = String::from_utf8_lossy(&bytes);
        assert!(
            !bytes.is_empty(),
            "russh PTY produced no output from the remote shell"
        );
        assert!(
            text.contains("harbor-pty-ok"),
            "remote PTY accepted a command, output was {text:?}"
        );
    }
}
