#!/usr/bin/env bash
# Tests for the alarm script. They run without docker and without a server:
# the log lines are handed over as a file (--input).
# Run: bash deploy/rustdesk-server/tests/rustdesk-alerts.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$HERE/../alerts/rustdesk-alerts.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"; [ -n "${webhook_pid:-}" ] && kill "$webhook_pid" 2>/dev/null' EXIT

passed=0
failed=0

ok() {
  passed=$((passed + 1))
  echo "  ok   $1"
}

fail() {
  failed=$((failed + 1))
  echo "  FAIL $1"
}

expect_contains() {
  local file=$1 needle=$2 name=$3
  if [ ! -f "$file" ]; then
    fail "$name ($file does not exist)"
    return
  fi
  if grep -qF -- "$needle" "$file"; then ok "$name"; else
    fail "$name (expected '$needle' in $file)"
    sed -n '1,20p' "$file" | sed 's/^/       /'
  fi
}

expect_not_contains() {
  local file=$1 needle=$2 name=$3
  if [ ! -f "$file" ]; then ok "$name"; return; fi
  if grep -qF -- "$needle" "$file"; then
    fail "$name (did not expect '$needle' in $file)"
  else ok "$name"; fi
}

# Runs the alarm script over a log file and returns the path of the log.
run_alerts() {
  local input=$1
  shift
  local log="$TMP/alert-$(date +%s%N).log"
  local state="$TMP/state-$(date +%s%N)"
  mkdir -p "$state"
  RUSTDESK_ALERT_LOG="$log" RUSTDESK_ALERT_STATE_DIR="$state" \
    bash "$SCRIPT" --input "$input" "$@" >/dev/null 2>&1
  LAST_STATUS=$?
  LAST_LOG=$log
  LAST_STATE=$state
}

# Runs the alarm script over a log file again, in the state directory of the last run. This is
# the way a damaged cooldown file reaches the script: every run_alerts starts with a new one.
run_alerts_again() {
  local input=$1
  local log="$TMP/alert-$(date +%s%N).log"
  RUSTDESK_ALERT_LOG="$log" RUSTDESK_ALERT_STATE_DIR="$LAST_STATE" \
    bash "$SCRIPT" --input "$input" >/dev/null 2>&1
  LAST_STATUS=$?
  LAST_LOG=$log
}

# Writes a value into the cooldown file of a state directory of its own, runs the alarm script
# over the hijack log with the webhook set and checks whether the webhook was called (true) or
# held back (false). A run that stops on the way fails either way.
expect_webhook() {
  local cooldown=$1 expected=$2 name=$3
  local state="$TMP/state-$(date +%s%N)"
  local log="$TMP/alert-$(date +%s%N).log"
  mkdir -p "$state"
  printf '%s\n' "$cooldown" >"$state/cooldown"
  : >"$BODY"
  ALERT_WEBHOOK_URL="http://127.0.0.1:$PORT/hook" RUSTDESK_ALERT_LOG="$log" \
    RUSTDESK_ALERT_STATE_DIR="$state" bash "$SCRIPT" --input "$TMP/special.log" >/dev/null 2>&1
  local status=$?
  local called=false
  [ -s "$BODY" ] && called=true
  if [ "$status" -ne 0 ]; then
    fail "$name (the script stopped with exit $status)"
  elif [ "$called" = "$expected" ]; then
    ok "$name"
  else
    fail "$name (webhook called: $called)"
  fi
}

echo "the log patterns of rustdesk-server 1.1.16"

cat >"$TMP/hijack.log" <<'EOF'
2026-11-29 10:00:00 INFO  update_pk 500752214 203.0.113.7:41234 [1, 2, 3] [4, 5, 6]
2026-11-29 10:00:12 INFO  update_pk 500752214 198.51.100.9:52001 [1, 2, 3] [4, 5, 6]
EOF
run_alerts "$TMP/hijack.log"
expect_contains "$LAST_LOG" "id_hijack" "a device id from two addresses raises id_hijack"

# The old rule expected "update_pk <id> [<addr>]". The server writes
# "update_pk <id> <addr> <uuid> <pk>" (src/peer.rs:102), so the old pattern
# never matched and the alarm never went off.
if sed -n 's/.*update_pk \([0-9]*\) \[[^]]*\].*/\1/p' "$TMP/hijack.log" | grep -q .; then
  fail "the old log pattern is dead"
else
  ok "the old log pattern would not have fired"
fi

cat >"$TMP/same-address.log" <<'EOF'
2026-11-29 10:00:00 INFO  update_pk 500752214 203.0.113.7:41234 [1, 2, 3] [4, 5, 6]
2026-11-29 10:00:12 INFO  update_pk 500752214 203.0.113.7:41234 [1, 2, 3] [4, 5, 6]
EOF
run_alerts "$TMP/same-address.log"
expect_not_contains "$LAST_LOG" "id_hijack" "the same id from the same address does not raise id_hijack"

cat >"$TMP/keys.log" <<'EOF'
2026-11-29 10:00:00 WARN  Relay authentication failed from 203.0.113.7:41234 - invalid key
2026-11-29 10:00:01 WARN  Relay authentication failed from 203.0.113.8:41234 - invalid key
2026-11-29 10:00:02 WARN  Relay authentication failed from 203.0.113.9:41234 - invalid key
2026-11-29 10:00:03 WARN  Relay authentication failed from 203.0.113.10:41234 - invalid key
2026-11-29 10:00:04 WARN  Relay authentication failed from 203.0.113.11:41234 - invalid key
EOF
run_alerts "$TMP/keys.log"
expect_contains "$LAST_LOG" "relay invalid key 5 times" "five invalid keys raise the relay alarm"

cat >"$TMP/blocked.log" <<'EOF'
2026-11-29 10:00:00 INFO  203.0.113.1 blocked
2026-11-29 10:00:01 INFO  203.0.113.2 blocked
2026-11-29 10:00:02 INFO  203.0.113.3 blocked
2026-11-29 10:00:03 INFO  203.0.113.4 blocked
2026-11-29 10:00:04 INFO  203.0.113.5 blocked
2026-11-29 10:00:05 INFO  203.0.113.6 blocked
2026-11-29 10:00:06 INFO  203.0.113.7 blocked
2026-11-29 10:00:08 INFO  203.0.113.8 blocked
2026-11-29 10:00:09 INFO  203.0.113.9 blocked
2026-11-29 10:00:10 INFO  203.0.113.10 blocked
EOF
run_alerts "$TMP/blocked.log"
expect_contains "$LAST_LOG" "blocked 10 blocked addresses" "ten blocked addresses raise the alarm"

cat >"$TMP/keypair.log" <<'EOF'
2026-11-29 10:00:00 INFO  Private/public key written to /root/id_ed25519 /root/id_ed25519.pub
EOF
run_alerts "$TMP/keypair.log"
expect_contains "$LAST_LOG" "keypair" "a new keypair raises the keypair alarm"

echo "the script keeps running"

: >"$TMP/empty.log"
run_alerts "$TMP/empty.log"
expect_not_contains "$LAST_LOG" "relay" "an empty log raises nothing"

# A damaged cooldown file used to stop the script before the rules ran. A stopped script
# writes nothing at all, so only the exit code tells that it got through.
cat >"$TMP/quiet.log" <<'EOF'
2026-11-29 10:00:00 WARN  Relay authentication failed from 203.0.113.7:41234 - invalid key
EOF
run_alerts "$TMP/quiet.log"
printf 'garbage-x' >"$LAST_STATE/cooldown"
run_alerts_again "$TMP/quiet.log"
if [ "$LAST_STATUS" -eq 0 ]; then
  ok "a damaged cooldown file does not stop the script"
else
  fail "a damaged cooldown file does not stop the script (exit $LAST_STATUS)"
fi
# The rules still run after the damaged file was read.
cat >"$TMP/hijack2.log" <<'EOF'
2026-11-29 10:00:00 INFO  update_pk 500752214 203.0.113.7:41234 [1, 2, 3] [4, 5, 6]
2026-11-29 10:00:12 INFO  update_pk 500752214 198.51.100.9:52001 [1, 2, 3] [4, 5, 6]
EOF
run_alerts "$TMP/hijack2.log"
printf 'garbage-x' >"$LAST_STATE/cooldown"
run_alerts_again "$TMP/hijack2.log"
expect_contains "$LAST_LOG" "id_hijack" "the rules still run with a damaged cooldown file"

echo "the webhook"

PORT=18743
BODY="$TMP/webhook-body.json"
node "$HERE/fake-webhook.mjs" "$PORT" 200 "$BODY" >/dev/null 2>&1 &
webhook_pid=$!
for _ in $(seq 1 50); do
  if node -e "fetch('http://127.0.0.1:$PORT/hook').then(()=>process.exit(0)).catch(()=>process.exit(1))" 2>/dev/null; then
    break
  fi
  sleep 0.1
done

cat >"$TMP/special.log" <<'EOF'
2026-11-29 10:00:00 INFO  update_pk 500752214 203.0.113.7:41234 [1, 2, 3] [4, 5, 6]
2026-11-29 10:00:12 INFO  update_pk 500752214 198.51.100.9:52001 [1, 2, 3] [4, 5, 6]
EOF
run_alerts "$TMP/special.log" # first run fills the cooldown, so the webhook stays free
run_alerts "$TMP/special.log"
ALERT_WEBHOOK_URL="http://127.0.0.1:$PORT/hook" RUSTDESK_ALERT_LOG="$TMP/hook.log" \
  RUSTDESK_ALERT_STATE_DIR="$TMP/hook-state" bash "$SCRIPT" --input "$TMP/special.log" >/dev/null 2>&1
if [ -s "$BODY" ]; then
  ok "the webhook was called"
  if node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$BODY" 2>/dev/null; then
    ok "the payload is valid json"
  else
    fail "the payload is valid json"
    cat "$BODY" | sed 's/^/       /'
  fi
else
  fail "the webhook was called"
fi

echo "the cooldown file and the webhook"

# The damaged files that used to stop the script at its first alarm, before the webhook was
# called: a number with a leading zero was read as octal, two lines as one value. That the
# script gets through is only visible with the webhook set; without it nothing reads the value.
expect_webhook '08' true "the webhook is called with a leading zero in the cooldown file"
expect_webhook $'1764000000\n1764000001' true "the webhook is called with two lines in the cooldown file"
expect_webhook 'garbage-x' true "the webhook is called with garbage in the cooldown file"
# A time stamp ahead of the clock (clock set back, damaged value) used to silence the webhook
# until the clock caught up.
expect_webhook "$(( $(date +%s) + 100000 ))" true "the webhook is called with a time stamp ahead of the clock"
# The control: a time stamp of now holds the webhook back, as the cooldown is meant to.
expect_webhook "$(date +%s)" false "the webhook is held back by a time stamp of now"

echo "the webhook reports a broken delivery"
PORT2=18744
BODY2="$TMP/webhook-body2.json"
node "$HERE/fake-webhook.mjs" "$PORT2" 500 "$BODY2" >/dev/null 2>&1 &
webhook_pid2=$!
for _ in $(seq 1 50); do
  if node -e "fetch('http://127.0.0.1:$PORT2/hook').then(()=>process.exit(0)).catch(()=>process.exit(1))" 2>/dev/null; then
    break
  fi
  sleep 0.1
done
ALERT_WEBHOOK_URL="http://127.0.0.1:$PORT2/hook" RUSTDESK_ALERT_LOG="$TMP/hook2.log" \
  RUSTDESK_ALERT_STATE_DIR="$TMP/hook-state2" bash "$SCRIPT" --input "$TMP/special.log" >/dev/null 2>&1
expect_contains "$TMP/hook2.log" "delivery failed" "an answer with status 500 is logged as a failed delivery"
kill "$webhook_pid2" 2>/dev/null

echo
echo "passed: $passed, failed: $failed"
[ "$failed" -eq 0 ]
