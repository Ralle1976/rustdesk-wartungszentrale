#!/usr/bin/env bash
# Checks the RustDesk container logs of the last minutes for suspicious activity and records
# findings in /var/log/rustdesk-alerts.log. Optional webhook, configured in
# /etc/default/rustdesk-alerts: ALERT_WEBHOOK_URL and ALERT_WEBHOOK_FIELD (default "text").
#
# The instances are counted one after the other: an attack on the customer zone must not
# look like an incident of the internal zone, and every line names its instance.
#
# The patterns follow the sources of rustdesk-server 1.1.16:
#   src/relay_server.rs:431     "Relay authentication failed from <addr> - invalid key"
#   src/relay_server.rs:383     "<ip> blocked"
#   src/peer.rs:102             "update_pk <id> <addr> <uuid> <pk>"
#   src/rendezvous_server.rs:361 "ip/pk mismatch"
#   src/rendezvous_server.rs:373 "uuid mismatch"
#   src/rendezvous_server.rs:597 "IP change of"
#   src/common.rs:146           "Private/public key written to <sk> <pub>"
#   src/relay_server.rs:583     "Key: <public key>"
#
# With --input <file> the log lines are read from a file instead of from the
# containers. That mode needs no docker and is what the offline bash test uses.
set -uo pipefail

WINDOW=${RUSTDESK_ALERT_WINDOW:-6m}
COOLDOWN_SEC=${RUSTDESK_ALERT_COOLDOWN:-3600}
INVALID_KEY_MIN=${RUSTDESK_ALERT_INVALID_KEY_MIN:-5}
BLOCKED_MIN=${RUSTDESK_ALERT_BLOCKED_MIN:-10}
STATE_DIR=${RUSTDESK_ALERT_STATE_DIR:-/var/lib/rustdesk-alerts}
LOG=${RUSTDESK_ALERT_LOG:-/var/log/rustdesk-alerts.log}
# The containers of this project. A free name pattern would also catch the
# containers of other projects on the same host.
CONTAINERS=${RUSTDESK_CONTAINERS:-}

usage() {
  echo "usage: rustdesk-alerts.sh [--input <file>]" >&2
  echo "  --input <file>  read the log lines from a file instead of from the containers" >&2
}

input=''
while [ $# -gt 0 ]; do
  case "$1" in
    --input)
      input=${2:?--input needs a file}
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      usage
      exit 2
      ;;
  esac
done

umask 077
mkdir -p "$STATE_DIR" || exit 1
chmod 700 "$STATE_DIR" 2>/dev/null || true
[ -f /etc/default/rustdesk-alerts ] && . /etc/default/rustdesk-alerts

# json_escape makes a value safe to put between the quotes of a JSON string.
json_escape() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\r'/\\r}
  s=${s//$'\t'/\\t}
  printf '%s' "$s"
}

now=$(date +%s)
# A damaged file must not stop the alarm. Only the first line is read and only its digits, at
# most eleven (seconds since the epoch); anything else counts as no cooldown.
last=$(head -n 1 "$STATE_DIR/cooldown" 2>/dev/null | tr -cd '0-9')
# A time stamp ahead of the clock (clock set back, damaged value) would silence the alarm
# until the clock catches up. It counts as no cooldown as well.
if [ -z "$last" ] || [ "${#last}" -gt 11 ] || [ "$last" -gt "$now" ]; then last=0; fi
in_cooldown=$((now - 10#$last < COOLDOWN_SEC))

fire() {
  local type=$1 instance=$2 message=$3 line
  if [ -n "$instance" ]; then
    line="$(date -Is) $type $instance $message"
  else
    line="$(date -Is) $type $message"
  fi
  echo "$line" >>"$LOG"
  if [ -n "${ALERT_WEBHOOK_URL:-}" ] && [ "$in_cooldown" -eq 0 ]; then
    local payload
    payload=$(printf '{"%s":"%s"}' "$(json_escape "${ALERT_WEBHOOK_FIELD:-text}")" "$(json_escape "$line")")
    # --fail: an answer with status 400 or 500 is not a delivery. Without it
    # curl reports success and the owner never hears about the alarm.
    curl -sS --fail --max-time 10 -H 'Content-Type: application/json' -d "$payload" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1 \
      || echo "$(date -Is) delivery failed" >>"$LOG"
  fi
}

# The instance of a container: its name without the trailing -hbbs or -hbbr.
instance_of() {
  printf '%s' "$1" | sed -E 's/-(hbbs|hbbr)$//'
}

evaluate_logs() {
  local instance=$1 lines=$2 crashed=$3
  local invalid_key blocked id_addresses double_ids pk_mismatch uuid_mismatch ip_change keypair_new fired=0

  invalid_key=$(printf '%s\n' "$lines" | grep -c 'Relay authentication failed' || true)
  blocked=$(printf '%s\n' "$lines" | grep -c ' blocked$' || true)
  # The server writes either "update_pk <id> SocketAddr { ip: <ip>, port: ... }" or
  # "update_pk <id> <addr> <uuid> <pk>". Extract (id, address) for both forms.
  id_addresses=$(printf '%s\n' "$lines" | awk '
    /update_pk [0-9]+/ {
      for (i = 1; i <= NF; i++) {
        if ($i == "update_pk" && i + 2 <= NF && $(i + 1) ~ /^[0-9]+$/) {
          id = $(i + 1)
          if ($(i + 2) == "SocketAddr") {
            for (j = i + 3; j <= NF; j++) {
              if ($j == "ip:" && j + 1 <= NF) {
                ip = $(j + 1)
                sub(/,$/, "", ip)
                print id, ip
                break
              }
            }
          } else {
            print id, $(i + 2)
          }
          break
        }
      }
    }
  ' | sort -u)
  double_ids=$(printf '%s\n' "$id_addresses" | awk 'NF { if ($1 in a && a[$1] != $2) print $1; a[$1] = $2 }' | sort -u | grep -c . || true)
  # The signatures the server itself writes when a peer takes over an id, presents a
  # different key or a different uuid, or changes its address.
  pk_mismatch=$(printf '%s\n' "$lines" | grep -c 'ip/pk mismatch' || true)
  uuid_mismatch=$(printf '%s\n' "$lines" | grep -c 'uuid mismatch' || true)
  ip_change=$(printf '%s\n' "$lines" | grep -c 'IP change of' || true)
  # A new keypair means that every client of this instance is locked out.
  keypair_new=$(printf '%s\n' "$lines" | grep -c 'Private/public key written to\|Generated new keypair for id:' || true)

  if [ "$invalid_key" -ge "$INVALID_KEY_MIN" ]; then fire relay "$instance" "invalid key $invalid_key times in $WINDOW"; fired=1; fi
  if [ "$blocked" -ge "$BLOCKED_MIN" ]; then fire blocked "$instance" "$blocked blocked addresses in $WINDOW"; fired=1; fi
  if [ "$double_ids" -ge 1 ]; then fire id_hijack "$instance" "$double_ids device id(s) registered from several addresses"; fired=1; fi
  if [ "$pk_mismatch" -ge 1 ]; then fire id_hijack "$instance" "$pk_mismatch peer(s) with a key that does not match"; fired=1; fi
  if [ "$uuid_mismatch" -ge 1 ]; then fire id_hijack "$instance" "$uuid_mismatch peer(s) with a uuid that does not match"; fired=1; fi
  if [ "$ip_change" -ge 1 ]; then fire id_change "$instance" "$ip_change address change(s) of a device id"; fired=1; fi
  if [ "$keypair_new" -ge 1 ]; then fire keypair "$instance" "$keypair_new new keypair(s), the clients of this instance no longer match"; fired=1; fi
  if [ -n "$crashed" ]; then fire liveness "$instance" "container not running:$crashed"; fired=1; fi
  return "$fired"
}

any_fired=0

if [ -n "$input" ]; then
  [ -f "$input" ] || {
    echo "$(date -Is) error input file $input does not exist" >>"$LOG"
    exit 1
  }
  lines=$(cat "$input")
  evaluate_logs "" "$lines" "" || any_fired=1
else
  if [ -n "$CONTAINERS" ]; then
    watched=$(printf '%s\n' $CONTAINERS | tr ' ' '\n' | grep -E '^[A-Za-z0-9][A-Za-z0-9_.-]*$')
  else
    # Only the containers of this project, not every container whose name ends
    # in -hbbs or -hbbr.
    watched=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E -- '^rustdesk.*-(hbbs|hbbr)$' || true)
  fi
  if [ -z "$watched" ]; then
    echo "$(date -Is) error no rustdesk container is running" >>"$LOG"
    exit 1
  fi

  # The instances that run, each of them once.
  instances=""
  for c in $watched; do
    instance=$(instance_of "$c")
    case " $instances " in
      *" $instance "*) ;;
      *) instances="$instances $instance" ;;
    esac
  done

  for instance in $instances; do
    # "docker logs" takes exactly one container, so the containers are read one after the other.
    lines=""
    crashed=""
    for c in $watched; do
      if [ "$(instance_of "$c")" = "$instance" ]; then
        out=$(docker logs --since "$WINDOW" "$c" 2>&1)
        if [ $? -ne 0 ]; then
          echo "$(date -Is) error cannot read the log of $c" >>"$LOG"
        fi
        lines="$lines$out"$'\n'
        # A container that is not running is an outage. A container that the owner
        # stopped on purpose also lands here.
        state=$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo unknown)
        if [ -n "$state" ] && [ "$state" != running ]; then
          crashed="$crashed $c($state)"
        fi
      fi
    done
    evaluate_logs "$instance" "$lines" "$crashed" || any_fired=1
  done
fi

if [ "$any_fired" -eq 1 ]; then
  printf '%s\n' "$now" >"$STATE_DIR/cooldown.tmp" && mv -f "$STATE_DIR/cooldown.tmp" "$STATE_DIR/cooldown"
fi
