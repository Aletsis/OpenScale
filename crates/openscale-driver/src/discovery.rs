use std::collections::{HashMap, HashSet};
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;

use if_addrs::IfAddr;
use tokio::net::UdpSocket;
use tokio::task::JoinSet;
use tokio::time::Instant;

use crate::error::DriverError;
use crate::events::DiscoveredScale;

/// Default UDP discovery port for Avery Berkel XS / M-Series scales.
pub const DEFAULT_XS_DISCOVERY_PORT: u16 = 23452;

/// Default UDP discovery port for Avery Berkel XTi / XTRA scales.
pub const DEFAULT_XTI_DISCOVERY_PORT: u16 = 23453;

/// Default delay before resending the UDP discovery probe within the same timeout window.
pub const DEFAULT_RETRY_DELAY: Duration = Duration::from_millis(400);

/// Computes the IPv4 directed broadcast address (`ip | !netmask`) for a subnet.
///
/// Returns `None` for host routes (`/32`), default routes (`/0`), or when the
/// resulting address equals `ip` or `255.255.255.255`.
pub fn compute_directed_broadcast(ip: Ipv4Addr, netmask: Ipv4Addr) -> Option<Ipv4Addr> {
    let mask_u32 = u32::from(netmask);
    if mask_u32 == 0 || mask_u32 == u32::MAX {
        return None;
    }
    let bcast = Ipv4Addr::from(u32::from(ip) | !mask_u32);
    if bcast == ip || bcast == Ipv4Addr::BROADCAST {
        return None;
    }
    Some(bcast)
}

/// Enumerates active non-loopback IPv4 interfaces along with their directed broadcast address.
fn active_ipv4_interfaces() -> Vec<(Ipv4Addr, Option<Ipv4Addr>)> {
    let Ok(ifaces) = if_addrs::get_if_addrs() else {
        tracing::debug!("failed to enumerate local network interfaces; falling back to 0.0.0.0");
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut result = Vec::new();

    for iface in ifaces {
        if iface.is_loopback() {
            continue;
        }
        let IfAddr::V4(v4) = iface.addr else {
            continue;
        };
        if v4.ip.is_loopback() || v4.ip.is_unspecified() {
            continue;
        }
        if !seen.insert(v4.ip) {
            continue;
        }

        let directed_broadcast = v4
            .broadcast
            .filter(|&b| b != v4.ip && b != Ipv4Addr::BROADCAST && !b.is_unspecified())
            .or_else(|| compute_directed_broadcast(v4.ip, v4.netmask));

        result.push((v4.ip, directed_broadcast));
    }

    result
}

async fn send_wave(socket: &UdpSocket, payload: &[u8], targets: &[SocketAddr]) {
    for &target in targets {
        if let Err(err) = socket.send_to(payload, target).await {
            tracing::debug!(%target, error = %err, "UDP discovery send_to failed");
        }
    }
}

/// Discovers scales over UDP across all active IPv4 interfaces (sending both
/// `255.255.255.255` and each interface's directed subnet broadcast), plus any
/// explicit unicast `extra_targets`, with a second probe wave at [`DEFAULT_RETRY_DELAY`].
pub async fn discover_udp_scales(
    discovery_port: u16,
    payload: &'static [u8],
    timeout: Duration,
    extra_targets: &[SocketAddr],
    parse: fn(&[u8], IpAddr) -> Option<DiscoveredScale>,
) -> Result<Vec<DiscoveredScale>, DriverError> {
    discover_udp_scales_with_retry(
        discovery_port,
        payload,
        timeout,
        DEFAULT_RETRY_DELAY,
        extra_targets,
        parse,
    )
    .await
}

/// Same as [`discover_udp_scales`] with a configurable retry delay for the second probe wave.
pub async fn discover_udp_scales_with_retry(
    discovery_port: u16,
    payload: &'static [u8],
    timeout: Duration,
    retry_delay: Duration,
    extra_targets: &[SocketAddr],
    parse: fn(&[u8], IpAddr) -> Option<DiscoveredScale>,
) -> Result<Vec<DiscoveredScale>, DriverError> {
    let limited_broadcast = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), discovery_port);
    let mut plans: Vec<(UdpSocket, Vec<SocketAddr>)> = Vec::new();

    for (local_ip, directed_broadcast) in active_ipv4_interfaces() {
        match UdpSocket::bind((local_ip, 0)).await {
            Ok(socket) => {
                if let Err(err) = socket.set_broadcast(true) {
                    tracing::debug!(%local_ip, error = %err, "failed to enable broadcast on interface socket");
                    continue;
                }
                let mut targets = vec![limited_broadcast];
                if let Some(bcast) = directed_broadcast {
                    targets.push(SocketAddr::new(IpAddr::V4(bcast), discovery_port));
                }
                plans.push((socket, targets));
            }
            Err(err) => {
                tracing::debug!(%local_ip, error = %err, "failed to bind UDP discovery socket on interface");
            }
        }
    }

    let mut dedup_extra = Vec::new();
    let mut seen_extra = HashSet::new();
    for &target in extra_targets {
        if seen_extra.insert(target) {
            dedup_extra.push(target);
        }
    }

    if plans.is_empty() || !dedup_extra.is_empty() {
        let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await?;
        if plans.is_empty() {
            socket.set_broadcast(true)?;
        } else {
            let _ = socket.set_broadcast(true);
        }

        let mut targets = Vec::with_capacity(dedup_extra.len() + usize::from(plans.is_empty()));
        if plans.is_empty() {
            targets.push(limited_broadcast);
        }
        targets.extend(dedup_extra);
        plans.push((socket, targets));
    }

    let start = Instant::now();
    let deadline = start + timeout;
    let initial_retry_at =
        if !retry_delay.is_zero() && timeout > retry_delay + Duration::from_millis(50) {
            Some(start + retry_delay)
        } else {
            None
        };

    let mut join_set = JoinSet::new();
    for (socket, targets) in plans {
        join_set.spawn(async move {
            let mut local_found = Vec::new();
            let mut buf = [0u8; 2048];
            let mut retry_at = initial_retry_at;

            send_wave(&socket, payload, &targets).await;

            loop {
                tokio::select! {
                    biased;
                    () = tokio::time::sleep_until(deadline) => {
                        break;
                    }
                    () = async {
                        if let Some(at) = retry_at {
                            tokio::time::sleep_until(at).await;
                        } else {
                            std::future::pending::<()>().await;
                        }
                    } => {
                        retry_at = None;
                        send_wave(&socket, payload, &targets).await;
                    }
                    res = socket.recv_from(&mut buf) => {
                        match res {
                            Ok((n, peer)) => {
                                if let Some(scale) = parse(&buf[..n], peer.ip()) {
                                    local_found.push(scale);
                                }
                            }
                            Err(err) if matches!(
                                err.kind(),
                                ErrorKind::ConnectionReset
                                    | ErrorKind::WouldBlock
                                    | ErrorKind::Interrupted
                            ) => {
                                // Windows raises WSAECONNRESET (10054) on UDP sockets when an
                                // unreachable unicast target replies with ICMP Port Unreachable.
                                tracing::debug!(error = %err, "ignoring transient UDP discovery recv error");
                            }
                            Err(err) => {
                                tracing::debug!(error = %err, "stopping UDP discovery recv on socket after error");
                                break;
                            }
                        }
                    }
                }
            }

            local_found
        });
    }

    let mut found: HashMap<String, DiscoveredScale> = HashMap::new();
    while let Some(joined) = join_set.join_next().await {
        if let Ok(items) = joined {
            for scale in items {
                found.entry(scale.ip_address.clone()).or_insert(scale);
            }
        }
    }

    let mut list: Vec<DiscoveredScale> = found.into_values().collect();
    list.sort_by(|a, b| a.ip_address.cmp(&b.ip_address));
    Ok(list)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use openscale_domain::ScaleFamily;

    use super::*;

    #[test]
    fn directed_broadcast_computes_slash_16_and_slash_24() {
        assert_eq!(
            compute_directed_broadcast(Ipv4Addr::new(10, 10, 1, 50), Ipv4Addr::new(255, 255, 0, 0)),
            Some(Ipv4Addr::new(10, 10, 255, 255))
        );
        assert_eq!(
            compute_directed_broadcast(
                Ipv4Addr::new(192, 168, 9, 10),
                Ipv4Addr::new(255, 255, 255, 0)
            ),
            Some(Ipv4Addr::new(192, 168, 9, 255))
        );
        assert_eq!(
            compute_directed_broadcast(
                Ipv4Addr::new(172, 16, 4, 1),
                Ipv4Addr::new(255, 255, 255, 252)
            ),
            Some(Ipv4Addr::new(172, 16, 4, 3))
        );
    }

    #[test]
    fn directed_broadcast_skips_degenerate_masks() {
        assert_eq!(
            compute_directed_broadcast(
                Ipv4Addr::new(10, 0, 0, 5),
                Ipv4Addr::new(255, 255, 255, 255)
            ),
            None
        );
        assert_eq!(
            compute_directed_broadcast(Ipv4Addr::new(10, 0, 0, 5), Ipv4Addr::new(0, 0, 0, 0)),
            None
        );
    }

    fn parse_mock_reply(bytes: &[u8], peer: IpAddr) -> Option<DiscoveredScale> {
        let text = std::str::from_utf8(bytes).ok()?;
        let ip = text.strip_prefix("MOCK_SCALE:")?;
        Some(DiscoveredScale {
            family: ScaleFamily::AveryBerkelXs,
            ip_address: if ip.is_empty() {
                peer.to_string()
            } else {
                ip.to_string()
            },
            data_port: 3001,
            service_port: Some(28822),
            model: Some("Mock".to_string()),
            serial_number: None,
            mac_address: None,
            firmware_version: None,
        })
    }

    #[tokio::test]
    async fn unicast_discovery_retries_and_recovers_from_dropped_first_probe() {
        let responder = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let responder_addr = responder.local_addr().unwrap();
        let received = Arc::new(AtomicUsize::new(0));
        let received_clone = Arc::clone(&received);

        let server = tokio::spawn(async move {
            let mut buf = [0u8; 128];
            while let Ok((n, src)) = responder.recv_from(&mut buf).await {
                if &buf[..n] == b":PING:" {
                    let count = received_clone.fetch_add(1, Ordering::SeqCst) + 1;
                    // Drop the first probe to verify the second wave recovers it.
                    if count >= 2 {
                        let _ = responder.send_to(b"MOCK_SCALE:10.10.5.20", src).await;
                        break;
                    }
                }
            }
        });

        let found = discover_udp_scales_with_retry(
            DEFAULT_XS_DISCOVERY_PORT,
            b":PING:",
            Duration::from_millis(400),
            Duration::from_millis(80),
            &[responder_addr],
            parse_mock_reply,
        )
        .await
        .unwrap();

        server.abort();
        assert!(received.load(Ordering::SeqCst) >= 2);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].ip_address, "10.10.5.20");
    }
}
