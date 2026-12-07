#!/usr/bin/env bash
# Sends relay requests with a wrong key to test the alert. The server only logs
# "Relay authentication failed" and closes. Usage: send-bad-relay-request.sh <host> [count] [port]
host=${1:?usage: send-bad-relay-request.sh <host> [count] [port]}
count=${2:-6}
port=${3:-21117}
# Over TCP every message starts with a little-endian length header whose low two bits give the
# header length. For 14 payload bytes that header is the single byte 0x38.
# protobuf: RendezvousMessage.request_relay (18) { RequestRelay.licence_key (6) = "wrong-key" }
for _ in $(seq 1 "$count"); do
  if exec 3<>/dev/tcp/"$host"/"$port"; then
    printf '\x38\x92\x01\x0b\x32\x09wrong-key' >&3
    exec 3>&-
  fi
  sleep 1
done
echo "sent $count relay requests with a wrong key to $host:$port"
