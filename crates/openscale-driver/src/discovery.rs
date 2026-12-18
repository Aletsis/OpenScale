use std::collections::{HashMap, HashSet};
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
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

/// Maximum number of `/24`-sized subnet blocks swept via unicast per discovery call.
/// Keeps total synthetic ARP entries well below Linux's default `gc_thresh3` (1024).
const MAX_UNICAST_SWEEP_BLOCKS: usize = 3;

/// Number of UDP probes sent before yielding briefly during large unicast sweeps.
const SEND_BURST_SIZE: usize = 64;

/// Pause between bursts during large unicast sweeps to avoid socket buffer drops.
const SEND_BURST_PAUSE: Duration = Duration::from_millis(4);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Ipv4Interface {
    ip: Ipv4Addr,
    netmask: Ipv4Addr,
    directed_broadcast: Option<Ipv4Addr>,
}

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

/// Enumerates active non-loopback IPv4 interfaces along with their netmask and directed broadcast.
fn active_ipv4_interfaces() -> Vec<Ipv4Interface> {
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

        result.push(Ipv4Interface {
            ip: v4.ip,
            netmask: v4.netmask,
            directed_broadcast,
        });
    }

    result
}

/// Parses Linux `/proc/net/arp` contents into resolved, non-loopback IPv4 neighbor addresses.
fn parse_proc_net_arp(contents: &str) -> Vec<Ipv4Addr> {
    let mut result = Vec::new();
    let mut seen = HashSet::new();

    for line in contents.lines().skip(1) {
        let mut cols = line.split_whitespace();
        let Some(ip_str) = cols.next() else {
            continue;
        };
        let _hw_type = cols.next();
        let Some(flags) = cols.next() else {
            continue;
        };
        let Some(hw_addr) = cols.next() else {
            continue;
        };

        if flags == "0x0" || hw_addr == "00:00:00:00:00:00" {
            continue;
        }
        let Ok(ip) = ip_str.parse::<Ipv4Addr>() else {
            continue;
        };
        if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast() {
            continue;
        }
        if seen.insert(ip) {
            result.push(ip);
        }
    }

    result
}

#[cfg(target_os = "linux")]
fn arp_cache_ipv4_addrs() -> Vec<Ipv4Addr> {
    std::fs::read_to_string("/proc/net/arp")
        .map(|contents| parse_proc_net_arp(&contents))
        .unwrap_or_default()
}

#[cfg(not(target_os = "linux"))]
fn arp_cache_ipv4_addrs() -> Vec<Ipv4Addr> {
    Vec::new()
}

/// Returns the CIDR prefix length if `netmask` is a valid contiguous IPv4 mask.
fn contiguous_prefix_len(netmask: Ipv4Addr) -> Option<u32> {
    let mask = u32::from(netmask);
    let inv = !mask;
    if inv == 0 {
        return Some(32);
    }
    if inv.checked_add(1).is_some_and(|v| v.is_power_of_two()) {
        Some(mask.leading_ones())
    } else {
        None
    }
}

/// Builds a prioritized, deduplicated list of unicast UDP targets so discovery still succeeds
/// when stateful host firewalls (e.g. `ufw`, `firewalld`) or network switches drop replies to
/// UDP broadcast probes:
///
/// 1. Explicit `extra_targets` (e.g. already-registered scales).
/// 2. Resolved IPv4 neighbors from the OS ARP cache.
/// 3. Host sweep of each local interface's subnet (or its local `/24` plus the closest
///    in-subnet `/24` blocks observed in `extra_targets` / ARP cache for networks larger than
///    `/24`, capped to avoid exhausting the kernel ARP cache).
fn build_unicast_targets(
    discovery_port: u16,
    interfaces: &[Ipv4Interface],
    arp_neighbors: &[Ipv4Addr],
    extra_targets: &[SocketAddr],
) -> Vec<SocketAddr> {
    let local_ips: HashSet<Ipv4Addr> = interfaces.iter().map(|i| i.ip).collect();
    let mut targets = Vec::new();
    let mut seen = HashSet::new();

    let mut push_target = |addr: SocketAddr| {
        if seen.insert(addr) {
            targets.push(addr);
        }
    };

    // Priority 1: Explicit caller-supplied unicast targets (e.g. registered scales).
    for &target in extra_targets {
        push_target(target);
    }

    // Priority 2: Known live/recent neighbors from the OS ARP cache.
    for &ip in arp_neighbors {
        if !local_ips.contains(&ip) {
            push_target(SocketAddr::new(IpAddr::V4(ip), discovery_port));
        }
    }

    // Priority 3: Bounded subnet unicast sweep.
    let mut swept_blocks: HashSet<(u32, u32)> = HashSet::new();
    let mut sweep_block =
        |network: u32, broadcast: u32, targets_push: &mut dyn FnMut(SocketAddr)| {
            if swept_blocks.len() >= MAX_UNICAST_SWEEP_BLOCKS
                || !swept_blocks.insert((network, broadcast))
            {
                return;
            }
            for host in (network.saturating_add(1))..broadcast {
                let ip = Ipv4Addr::from(host);
                if !local_ips.contains(&ip) {
                    targets_push(SocketAddr::new(IpAddr::V4(ip), discovery_port));
                }
            }
        };

    // 3a. Local interface subnets (exact subnet if /24../30, otherwise local /24).
    for iface in interfaces {
        let Some(prefix) = contiguous_prefix_len(iface.netmask) else {
            continue;
        };
        let ip_u32 = u32::from(iface.ip);
        if (24..=30).contains(&prefix) {
            let mask_u32 = u32::from(iface.netmask);
            let network = ip_u32 & mask_u32;
            let broadcast = network | !mask_u32;
            sweep_block(network, broadcast, &mut push_target);
        } else if (8..24).contains(&prefix) {
            let network = ip_u32 & 0xFFFF_FF00;
            let broadcast = network | 0x0000_00FF;
            sweep_block(network, broadcast, &mut push_target);
        }
    }

    // 3b. For interfaces wider than /24 (e.g. /16), also sweep /24 blocks inside the same
    // subnet where extra targets or ARP neighbors have been seen, ordered by proximity to the
    // interface's own /24.
    let mut candidate_blocks: Vec<(u8, u32, u32)> = Vec::new();
    let extra_v4: Vec<Ipv4Addr> = extra_targets
        .iter()
        .filter_map(|addr| match addr.ip() {
            IpAddr::V4(ip) => Some(ip),
            IpAddr::V6(_) => None,
        })
        .collect();

    for iface in interfaces {
        let Some(prefix) = contiguous_prefix_len(iface.netmask) else {
            continue;
        };
        if !(8..24).contains(&prefix) {
            continue;
        }
        let mask_u32 = u32::from(iface.netmask);
        let iface_net = u32::from(iface.ip) & mask_u32;
        let iface_third = iface.ip.octets()[2];

        for &candidate in extra_v4.iter().chain(arp_neighbors.iter()) {
            let cand_u32 = u32::from(candidate);
            if (cand_u32 & mask_u32) != iface_net {
                continue;
            }
            let network = cand_u32 & 0xFFFF_FF00;
            let broadcast = network | 0x0000_00FF;
            let distance = iface_third.abs_diff(candidate.octets()[2]);
            candidate_blocks.push((distance, network, broadcast));
        }
    }

    candidate_blocks.sort_by_key(|&(distance, network, _)| (distance, network));
    for (_, network, broadcast) in candidate_blocks {
        sweep_block(network, broadcast, &mut push_target);
    }

    targets
}

async fn send_wave(socket: &UdpSocket, payload: &[u8], targets: &[SocketAddr], deadline: Instant) {
    for (idx, &target) in targets.iter().enumerate() {
        if Instant::now() >= deadline {
            break;
        }
        if idx > 0 && idx % SEND_BURST_SIZE == 0 {
            tokio::time::sleep(SEND_BURST_PAUSE).await;
            if Instant::now() >= deadline {
                break;
            }
        }
        match socket.try_send_to(payload, target) {
            Ok(_) => {}
            Err(err) if err.kind() == ErrorKind::WouldBlock => {
                tokio::time::sleep(Duration::from_millis(2)).await;
                if Instant::now() >= deadline {
                    break;
                }
                let _ = socket.try_send_to(payload, target);
            }
            Err(err) => {
                tracing::debug!(%target, error = %err, "UDP discovery send_to failed");
            }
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
    let interfaces = active_ipv4_interfaces();
    let mut plans: Vec<(UdpSocket, Vec<SocketAddr>)> = Vec::new();

    for iface in &interfaces {
        let local_ip = iface.ip;
        match UdpSocket::bind((local_ip, 0)).await {
            Ok(socket) => {
                if let Err(err) = socket.set_broadcast(true) {
                    tracing::debug!(%local_ip, error = %err, "failed to enable broadcast on interface socket");
                    continue;
                }
                let mut targets = vec![limited_broadcast];
                if let Some(bcast) = iface.directed_broadcast {
                    targets.push(SocketAddr::new(IpAddr::V4(bcast), discovery_port));
                }
                plans.push((socket, targets));
            }
            Err(err) => {
                tracing::debug!(%local_ip, error = %err, "failed to bind UDP discovery socket on interface");
            }
        }
    }

    let arp_neighbors = arp_cache_ipv4_addrs();
    let unicast_targets =
        build_unicast_targets(discovery_port, &interfaces, &arp_neighbors, extra_targets);

    // Split fast priority targets (explicit extra_targets + ARP neighbors) from the broader
    // subnet sweep so priority probes are never delayed by sweep pacing or buffer contention.
    let priority_count = {
        let mut seen = HashSet::new();
        for &t in extra_targets {
            seen.insert(t);
        }
        let local_ips: HashSet<Ipv4Addr> = interfaces.iter().map(|i| i.ip).collect();
        for &ip in &arp_neighbors {
            if !local_ips.contains(&ip) {
                seen.insert(SocketAddr::new(IpAddr::V4(ip), discovery_port));
            }
        }
        seen.len().min(unicast_targets.len())
    };
    let (priority_targets, sweep_targets) = unicast_targets.split_at(priority_count);

    if plans.is_empty() || !priority_targets.is_empty() {
        let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await?;
        if plans.is_empty() {
            socket.set_broadcast(true)?;
        } else {
            let _ = socket.set_broadcast(true);
        }

        let mut targets =
            Vec::with_capacity(priority_targets.len() + usize::from(plans.is_empty()));
        if plans.is_empty() {
            targets.push(limited_broadcast);
        }
        targets.extend_from_slice(priority_targets);
        plans.push((socket, targets));
    }

    if !sweep_targets.is_empty()
        && let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await
    {
        plans.push((socket, sweep_targets.to_vec()));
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
            let socket = Arc::new(socket);
            let sender_socket = Arc::clone(&socket);
            let sender = tokio::spawn(async move {
                send_wave(&sender_socket, payload, &targets, deadline).await;
                if let Some(at) = initial_retry_at {
                    tokio::time::sleep_until(at).await;
                    if Instant::now() < deadline {
                        send_wave(&sender_socket, payload, &targets, deadline).await;
                    }
                }
            });

            let mut local_found = Vec::new();
            let mut buf = [0u8; 2048];

            loop {
                tokio::select! {
                    biased;
                    () = tokio::time::sleep_until(deadline) => {
                        break;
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

            sender.abort();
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

    #[test]
    fn parses_proc_net_arp_skipping_incomplete_and_invalid_entries() {
        let sample = "\
IP address       HW type     Flags       HW address            Mask     Device
192.168.8.255    0x1         0x0         00:00:00:00:00:00     *        enp88s0
192.168.1.243    0x1         0x2         d8:21:da:17:a7:e0     *        enp88s0
192.168.10.115   0x1         0x2         3c:78:95:94:c0:26     *        enp88s0
192.168.8.120    0x1         0x2         00:e0:8a:0d:47:22     *        enp88s0
192.168.8.120    0x1         0x2         00:e0:8a:0d:47:22     *        enp88s0
127.0.0.1        0x1         0x2         00:00:00:00:00:01     *        lo
224.0.0.22       0x1         0x2         01:00:5e:00:00:16     *        enp88s0
";
        let addrs = parse_proc_net_arp(sample);
        assert_eq!(
            addrs,
            vec![
                Ipv4Addr::new(192, 168, 1, 243),
                Ipv4Addr::new(192, 168, 10, 115),
                Ipv4Addr::new(192, 168, 8, 120),
            ]
        );
    }

    #[test]
    fn builds_unicast_targets_for_slash_16_with_local_and_arp_slash_24_blocks() {
        let iface = Ipv4Interface {
            ip: Ipv4Addr::new(192, 168, 8, 91),
            netmask: Ipv4Addr::new(255, 255, 0, 0),
            directed_broadcast: Some(Ipv4Addr::new(192, 168, 255, 255)),
        };
        let arp = vec![
            Ipv4Addr::new(192, 168, 1, 243),
            Ipv4Addr::new(192, 168, 10, 242),
            Ipv4Addr::new(192, 168, 50, 5),
        ];
        let extra = vec![SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 15)),
            DEFAULT_XS_DISCOVERY_PORT,
        )];

        let targets = build_unicast_targets(DEFAULT_XS_DISCOVERY_PORT, &[iface], &arp, &extra);

        // Priority 1: explicit extra target first.
        assert_eq!(targets[0], extra[0]);
        // Priority 2: all exact ARP neighbors are always included (even 192.168.50.5).
        assert!(targets.contains(&SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 50, 5)),
            DEFAULT_XS_DISCOVERY_PORT
        )));
        // Priority 3a: local /24 (192.168.8.x) swept, excluding local IP itself.
        assert!(targets.contains(&SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 8, 120)),
            DEFAULT_XS_DISCOVERY_PORT
        )));
        assert!(!targets.contains(&SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 8, 91)),
            DEFAULT_XS_DISCOVERY_PORT
        )));
        // Priority 3b: closest in-subnet ARP /24 blocks (192.168.10.x and 192.168.1.x) swept.
        assert!(targets.contains(&SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 10, 115)),
            DEFAULT_XS_DISCOVERY_PORT
        )));
        assert!(targets.contains(&SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 10)),
            DEFAULT_XS_DISCOVERY_PORT
        )));
        // Capped at MAX_UNICAST_SWEEP_BLOCKS (3): distant 192.168.50.x block is not swept.
        assert!(!targets.contains(&SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 50, 99)),
            DEFAULT_XS_DISCOVERY_PORT
        )));
    }

    #[test]
    fn builds_unicast_targets_for_small_slash_29_subnet() {
        let iface = Ipv4Interface {
            ip: Ipv4Addr::new(192, 168, 9, 2),
            netmask: Ipv4Addr::new(255, 255, 255, 248),
            directed_broadcast: Some(Ipv4Addr::new(192, 168, 9, 7)),
        };

        let targets = build_unicast_targets(DEFAULT_XTI_DISCOVERY_PORT, &[iface], &[], &[]);
        let ips: Vec<Ipv4Addr> = targets
            .iter()
            .filter_map(|a| match a.ip() {
                IpAddr::V4(ip) => Some(ip),
                IpAddr::V6(_) => None,
            })
            .collect();

        // Hosts .1, .3, .4, .5, .6 (skips network .0, local .2, broadcast .7)
        assert_eq!(
            ips,
            vec![
                Ipv4Addr::new(192, 168, 9, 1),
                Ipv4Addr::new(192, 168, 9, 3),
                Ipv4Addr::new(192, 168, 9, 4),
                Ipv4Addr::new(192, 168, 9, 5),
                Ipv4Addr::new(192, 168, 9, 6),
            ]
        );
    }
}
