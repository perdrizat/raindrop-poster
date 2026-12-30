#!/bin/sh
# Starts the app so that it can reach the internet but nothing on the local network, see docs/SECURITY.md (P4, D2).
# Needs root and NET_ADMIN to set the firewall, then gives up both for good before the app starts.
set -eu

APP_USER=pptruser

refuse() {
  echo "Raindrop Poster did not start: $1" >&2
  shift
  for line in "$@"; do echo "  $line" >&2; done
  exit 1
}

[ "$(id -u)" = 0 ] || refuse "it has to start as root, to set up its firewall." \
  "It switches to a normal user by itself. Remove 'user:' from docker-compose.yml." \
  "TrueNAS: Edit the app, Security Context Configuration, turn off Custom User."

# A container has only virtual network devices. A real one means that this is the host's own network,
# where the rules below would cut off the host itself.
for device in /sys/class/net/*/device /sys/class/net/docker0; do
  [ ! -e "$device" ] || refuse "it uses the network of the host, where its firewall would block the host itself." \
    "Remove 'network_mode: host' from docker-compose.yml." \
    "TrueNAS: Edit the app, Network Configuration, turn off Host Network and add a port (container port ${PORT:-80})."
done

# DNS servers often have private addresses, such as a home router. Docker's own DNS (127.0.0.11) passes questions on
# to the servers it lists under ExtServers, from inside this container.
nameservers=$(sed -nE 's/^nameserver[[:space:]]+//p; s/^# ExtServers: \[(.*)\]$/\1/p' /etc/resolv.conf \
  | tr ' ' '\n' | sed -E 's/^host\((.*)\)$/\1/; s/%.*$//' | sort -u)
dns_rules=""
for ip in $nameservers; do
  case "$ip" in
    127.0.0.11) dns_rules="$dns_rules
    ip daddr 127.0.0.11 accept" ;;   # Docker moves it to a random port
    *:*) dns_rules="$dns_rules
    ip6 daddr $ip meta l4proto { tcp, udp } th dport 53 accept" ;;
    *.*) dns_rules="$dns_rules
    ip daddr $ip meta l4proto { tcp, udp } th dport 53 accept" ;;
  esac
done

# One transaction: either all rules apply or none
error=$(nft -f - 2>&1 <<RULES
table inet raindrop_poster
delete table inet raindrop_poster
table inet raindrop_poster {
  chain output {
    type filter hook output priority filter; policy accept;
    ct state established,related accept
$dns_rules
    # Node and Chrome talk to each other here, but web pages must not reach the app's own API
    oifname "lo" tcp dport ${PORT:-80} reject with tcp reset
    oifname "lo" accept
    ip daddr {
      0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24,
      192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4
    } reject
    # Devices at home can have public IPv6 addresses, so no range is safe. Websites are opened over IPv4.
    meta nfproto ipv6 reject
  }
}
RULES
) || refuse "it could not set up its firewall. The permission NET_ADMIN is probably missing." \
  "docker-compose.yml: add 'cap_add: [NET_ADMIN]'." \
  "TrueNAS: Edit the app, Security Context Configuration, Capabilities, Add, enter NET_ADMIN." \
  "nft said: $error"

# Earlier versions ran as root and left files that only root can write
mkdir -p "$DATA_DIR"
chown -R "$APP_USER:" "$DATA_DIR" 2>/dev/null || true
as_app_user() {
  HOME="/home/$APP_USER" exec setpriv --reuid "$APP_USER" --regid "$APP_USER" --init-groups \
    --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs "$@"
}
unwritable=$(as_app_user find "$DATA_DIR" ! -writable 2>&1) || true
[ -z "$unwritable" ] || refuse "the user $APP_USER ($(id -u "$APP_USER")) can't write to the data folder $DATA_DIR." \
  "Give that user ID write access to the folder. First problem: $(echo "$unwritable" | head -1)"

echo "Firewall is on: local addresses are blocked, except DNS at" $nameservers
as_app_user "$@"
