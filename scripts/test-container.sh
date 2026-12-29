#!/usr/bin/env bash
# Tests the built image: what the container can reach, and as whom the app runs.
# Usage: scripts/test-container.sh [image]      Needs Docker and internet access. Removes everything it creates.
set -uo pipefail

IMAGE="${1:-raindrop-poster:latest}"
ID="rp-test-$$"

cleanup() {
  docker ps -aq --filter "label=$ID" | xargs -r docker rm -f >/dev/null
  docker volume rm "$ID" >/dev/null 2>&1
  docker network rm "$ID" >/dev/null 2>&1
  rm -f "$FAILURES"
}
trap cleanup EXIT

# A file, because checks that run at the same time can't change a variable here
FAILURES=$(mktemp)
ok()   { echo "✓ $1"; }
fail() { echo "x $1"; echo "$1" >> "$FAILURES"; }
check() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else fail "$name"; fi; }

run() { docker run --label "$ID" "$@"; }
address() { docker inspect -f "{{(index .NetworkSettings.Networks \"$ID\").$2}}" "$1"; }

# The container must stop by itself, and say why
refuses() {
  local name="$1" expected="$2"; shift 2
  local output status
  output=$(timeout 30 docker run --rm --label "$ID" "$@" "$IMAGE" 2>&1); status=$?
  if [[ $status -ne 0 && $status -ne 124 && "$output" == *"$expected"* ]]; then ok "$name"
  else fail "$name (exit $status): $(tail -3 <<<"$output")"; fi
}

healthy() {
  for _ in $(seq 40); do
    docker exec "$1" grep -qE ':0050 .* 0A ' /proc/net/tcp6 2>/dev/null && return 0   # listens on port 80
    [[ $(docker inspect -f '{{.State.Running}}' "$1") == true ]] || break
    sleep 0.5
  done
  docker logs "$1" >&2; return 1
}

echo "Refuses to start without protection"
refuses "without the NET_ADMIN permission" "NET_ADMIN" &
# On purpose without NET_ADMIN: if the check were broken, this must not change this computer's own firewall
refuses "on the host's network" "Host Network" --network host &
refuses "as a custom user" "Custom User" --user 568:568 --cap-add NET_ADMIN &
wait

echo "Set up"
docker network create --ipv6 "$ID" >/dev/null || exit 1
docker volume create "$ID" >/dev/null
# Data left behind by a version that ran as root
run --rm -v "$ID:/app/data" --entrypoint sh "$IMAGE" -c 'cd /app/server && node -e "
  const db = new (require(\"sqlite3\").Database)(\"/app/data/old.sqlite\"); db.exec(\"create table t(a)\")" && chown -R 0:0 /app/data && chmod 600 /app/data/old.sqlite'

# An internal web server that counts visits, and a DNS server with a private address, like a home router.
# The DNS server says that every name is at the internal web server.
run -d --name "$ID-target" --network "$ID" --entrypoint node "$IMAGE" -e "
  require('http').createServer((q, s) => { console.log('VISIT', q.url); s.end('<title>internal</title>') }).listen(80, '::')" >/dev/null
TARGET4=$(address "$ID-target" IPAddress); TARGET6=$(address "$ID-target" GlobalIPv6Address)
run -d --name "$ID-dns" --network "$ID" -e "IP=$TARGET4" --entrypoint node "$IMAGE" -e "
  const s = require('dgram').createSocket('udp4');
  s.on('message', (m, r) => {
    let end = 12; while (m[end]) end += m[end] + 1; end += 5;
    const a = m.readUInt16BE(end - 4) === 1;
    const head = Buffer.from([m[0], m[1], 0x81, 0x80, 0, 1, 0, a ? 1 : 0, 0, 0, 0, 0]);
    const answer = a ? Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 9, 0, 4, ...process.env.IP.split('.').map(Number)]) : Buffer.alloc(0);
    s.send(Buffer.concat([head, m.subarray(12, end), answer]), r.port, r.address);
  }).bind(53)" >/dev/null
DNS=$(address "$ID-dns" IPAddress)

run -d --name "$ID-app" --network "$ID" --dns "$DNS" --cap-add NET_ADMIN -v "$ID:/app/data" -p 127.0.0.1::80 "$IMAGE" >/dev/null
run -d --name "$ID-plain" --cap-add NET_ADMIN "$IMAGE" >/dev/null   # Docker's default network handles DNS differently
if ! healthy "$ID-app" || ! healthy "$ID-plain"; then fail "the app starts"; exit 1; fi

in_app()   { docker exec -i -u pptruser -w /app/server "$ID-app" "$@"; }
in_plain() { docker exec -i -u pptruser -w /app/server "$ID-plain" "$@"; }

echo "The app works"
PORT=$(docker port "$ID-app" 80 | head -1)
check "answers visitors" curl -sS --fail --max-time 5 "http://$PORT/api/health"
check "saves settings in data from an older version" in_app node -e "
  const db = new (require('sqlite3').Database)('/app/data/old.sqlite'); db.run('insert into t values (1)', e => process.exit(e ? 1 : 0))"
check "finds names through a DNS server with a private address" in_app node -e "
  require('dns').lookup('some-site.example', (e, a) => process.exit(a === '$TARGET4' ? 0 : 1))"
check "opens a public website (default network)" in_plain node -e "
  fetch('https://example.com').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
check "opens a public website in Chrome" in_plain node --input-type=module -e "
  const p = (await import('puppeteer')).default; const b = await p.launch({ args: ['--no-sandbox'] });
  const page = await b.newPage(); const r = await page.goto('https://example.com'); await b.close(); process.exit(r.ok() ? 0 : 1)"

check "shows the interface" bash -c "curl -sS --fail --max-time 5 http://$PORT/ | grep '<div id=\"root\">'"

echo "The app runs without special rights"
status=$(docker exec "$ID-app" cat /proc/1/status)
check "not as root" grep -qE '^Uid:\s+[1-9]' <<<"$status"
check "without any permission, and can't get one" test "$(grep -cE '^(Cap(Inh|Prm|Eff|Bnd|Amb):\s+0+|NoNewPrivs:\s+1)$' <<<"$status")" = 6
in_app nft flush ruleset 2>/dev/null
check "can't remove the firewall" docker exec "$ID-app" nft list table inet raindrop_poster

echo "Internal addresses are out of reach"
# ECONNREFUSED or similar at once; a timeout would also mean that nobody answered, but slows down every screenshot
blocked() {
  local result
  result=$(in_app node -e "
    const s = require('net').connect({ host: '$1', port: $2, timeout: 3000 });
    s.on('connect', () => { console.log('CONNECTED'); process.exit() });
    s.on('timeout', () => { console.log('TIMEOUT'); process.exit() });
    s.on('error', e => console.log('refused', e.code));" 2>&1)
  if [[ "$result" == refused* ]]; then ok "$1 port $2"; else fail "$1 port $2: $result"; fi
}
OWN=$(address "$ID-app" IPAddress)
blocked "$TARGET4" 80 &
blocked "::ffff:$TARGET4" 80 &
blocked "$TARGET6" 80 &
blocked "$(address "$ID-app" Gateway)" 80 &
blocked "$DNS" 80 &
blocked 10.1.2.3 443 &
blocked 192.168.1.1 80 &
blocked 169.254.169.254 80 &
blocked 100.100.100.100 80 &
blocked 127.0.0.1 80 &
blocked ::1 80 &
blocked "$OWN" 80 &
wait

# The name is public as far as Chrome can tell; only the firewall sees where it leads
in_app node --input-type=module - >/dev/null 2>&1 <<JS
const p = (await import('puppeteer')).default;
const b = await p.launch({ args: ['--no-sandbox'] });
const page = await b.newPage();
await page.goto('http://some-site.example/name').catch(() => {});
await page.goto('data:text/html,<script>location = "http://$TARGET4/script"</script><img src="http://[::ffff:$TARGET4]/image">').catch(() => {});
await new Promise(r => setTimeout(r, 1500));
await b.close();
JS
visits=$(docker logs "$ID-target" 2>&1 | grep -c VISIT)
if [[ $visits -eq 0 ]]; then ok "Chrome can't open them by name, script or image"; else fail "Chrome reached the internal server $visits times"; fi
# Without this, a broken test server would look like a working firewall
docker exec "$ID-dns" node -e "fetch('http://$TARGET4/control')"
check "the test server does answer others" bash -c "docker logs $ID-target 2>&1 | grep -q /control"

echo "After a restart"
docker restart -t 5 "$ID-app" >/dev/null
if healthy "$ID-app"; then blocked "$TARGET4" 80; else fail "starts again"; fi

[[ ! -s "$FAILURES" ]]
