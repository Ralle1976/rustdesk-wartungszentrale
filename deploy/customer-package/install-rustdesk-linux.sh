#!/usr/bin/env bash
# Installs RustDesk 1.5.3 on Linux and connects it to our own server.
# Parity with deploy/customer-package/install-rustdesk.ps1:
# - workstation: BSI OPS.1.2.5 A2 consent at the device (approve-mode=click)
# - server: unattended password access (approve-mode=password, allow-linux-headless=Y)
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

VERSION="1.5.3"
DOWNLOAD_BASE="https://github.com/rustdesk/rustdesk/releases/download/${VERSION}"
# The server address and its public key are written in when the package is built; they are
# not part of the source. Without them the script stops: a client that points at a wrong
# server is worse than no client at all.
SERVER="${RUSTDESK_SERVER:-__RUSTDESK_SERVER__}"
KEY="${RUSTDESK_KEY:-__RUSTDESK_KEY__}"
API_SERVER="${RUSTDESK_API_SERVER:-__RUSTDESK_API_SERVER__}"
RELAY_SERVER="${RUSTDESK_RELAY_SERVER:-__RUSTDESK_RELAY_SERVER__}"

DEVICE_TYPE="workstation"
DRY_RUN=false
WAYLAND_UNATTENDED=false
DISTRO_OVERRIDE=""
ARCH_OVERRIDE_CLI=""
OUTPUT_FILE="${SCRIPT_DIR}/new-device.txt"
BIN_DIR="${SCRIPT_DIR}/bin"

WAIT_RETRIES="${RUSTDESK_WAIT_RETRIES:-15}"
WAIT_INTERVAL="${RUSTDESK_WAIT_INTERVAL:-1}"

die() {
  printf 'ABGEBROCHEN: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Verwendung: install-rustdesk-linux.sh [OPTIONEN]

Richtet RustDesk 1.5.3 auf Linux gehaertet fuer unseren eigenen Server ein.

Optionen:
  --type <workstation|server>   Geraetetyp (Standard: workstation)
  --dry-run                     Trockenlauf ohne Systemaenderungen und ohne Root
  --wayland-unattended          Unbeaufsichtigtes Wayland-Paket (nur Debian/Ubuntu x86_64)
  --distro <name>               Distro erzwingen: debian|ubuntu|fedora|rhel|suse|arch
  --arch <arch>                 Architektur erzwingen: x86_64|aarch64
  --output <pfad>               Ausgabedatei (Standard: <script-dir>/new-device.txt)
  --bin-dir <pfad>              Paketverzeichnis (Standard: <script-dir>/bin)
  --server <host>               Rendezvous-Server ueberschreiben
  --key <pubkey>                Public-Key ueberschreiben
  --api-server <url>            Optionalen API-Server setzen (vollstaendige https-Adresse)
  --relay-server <host>         Optionalen Relay-Server ueberschreiben
  -h, --help                    Diese Hilfe anzeigen
EOF
}

require_arg_value() {
  local flag="$1"
  local remaining="$2"
  if [[ "$remaining" -lt 2 ]]; then
    die "Option '$flag' benoetigt einen Wert."
  fi
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --type)
        require_arg_value "$1" "$#"
        DEVICE_TYPE="$2"
        shift 2
        ;;
      --dry-run)
        DRY_RUN=true
        shift
        ;;
      --wayland-unattended)
        WAYLAND_UNATTENDED=true
        shift
        ;;
      --distro)
        require_arg_value "$1" "$#"
        DISTRO_OVERRIDE="$2"
        shift 2
        ;;
      --arch)
        require_arg_value "$1" "$#"
        ARCH_OVERRIDE_CLI="$2"
        shift 2
        ;;
      --output)
        require_arg_value "$1" "$#"
        OUTPUT_FILE="$2"
        shift 2
        ;;
      --bin-dir)
        require_arg_value "$1" "$#"
        BIN_DIR="$2"
        shift 2
        ;;
      --server)
        require_arg_value "$1" "$#"
        SERVER="$2"
        shift 2
        ;;
      --key)
        require_arg_value "$1" "$#"
        KEY="$2"
        shift 2
        ;;
      --api-server)
        require_arg_value "$1" "$#"
        API_SERVER="$2"
        shift 2
        ;;
      --relay-server)
        require_arg_value "$1" "$#"
        RELAY_SERVER="$2"
        shift 2
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        die "Unbekanntes Argument: '$1'. Siehe --help."
        ;;
    esac
  done

  case "$DEVICE_TYPE" in
    workstation|server) ;;
    *)
      die "Ungueltiger Wert fuer --type: '$DEVICE_TYPE' (erlaubt: workstation, server)."
      ;;
  esac

  # The server address and the public key must not carry a comma: the RustDesk configuration
  # is a comma separated list of key=value pairs, and a comma would add a pair of its own.
  if [[ "$SERVER" =~ ^__RUSTDESK_[A-Z]+__$ ]] || [[ "$KEY" =~ ^__RUSTDESK_[A-Z]+__$ ]]; then
    die "Serveradresse oder oeffentlicher Schluessel fehlen. Bitte das fertige Kundenpaket verwenden."
  fi
  if [[ ! "$SERVER" =~ ^[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] && [[ ! "$SERVER" =~ ^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$ ]]; then
    die "Ungueltige Serveradresse: '$SERVER'. Erlaubt sind Hostname oder IP-Adresse, optional mit Port."
  fi
  if [[ ! "$KEY" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
    die "Ungueltiger oeffentlicher Schluessel: erwartet werden 44 Zeichen Base64 (43 Zeichen plus '=')."
  fi
  # Placeholders of an unpackaged source count as not set.
  if [[ "$API_SERVER" =~ ^__RUSTDESK_[A-Z_]+__$ ]]; then
    API_SERVER=""
  fi
  if [[ "$RELAY_SERVER" =~ ^__RUSTDESK_[A-Z_]+__$ ]]; then
    RELAY_SERVER=""
  fi
  # The client uses the api-server value unchanged as the base of its heartbeat and sysinfo
  # URLs: only a full https address reaches the console. A bare host would build an address
  # the client cannot call, and the device would never appear in the console.
  if [[ -n "$API_SERVER" ]]; then
    if [[ ! "$API_SERVER" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] && [[ ! "$API_SERVER" =~ ^https://\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$ ]]; then
      die "Ungueltige API-Serveradresse: '$API_SERVER'. Erlaubt ist nur eine vollstaendige https-Adresse (https://host[:port])."
    fi
  fi
  if [[ -n "$RELAY_SERVER" ]]; then
    if [[ ! "$RELAY_SERVER" =~ ^[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] && [[ ! "$RELAY_SERVER" =~ ^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$ ]]; then
      die "Ungueltige Relay-Serveradresse: '$RELAY_SERVER'. Erlaubt sind Hostname oder IP-Adresse, optional mit Port."
    fi
  fi

  if [[ -n "$DISTRO_OVERRIDE" ]]; then
    case "$DISTRO_OVERRIDE" in
      debian|ubuntu|fedora|rhel|suse|arch) ;;
      *)
        die "Ungueltiger Wert fuer --distro: '$DISTRO_OVERRIDE' (erlaubt: debian, ubuntu, fedora, rhel, suse, arch)."
        ;;
    esac
  fi

  if [[ -n "$ARCH_OVERRIDE_CLI" ]]; then
    case "$ARCH_OVERRIDE_CLI" in
      x86_64|aarch64) ;;
      *)
        die "Ungueltiger Wert fuer --arch: '$ARCH_OVERRIDE_CLI' (erlaubt: x86_64, aarch64)."
        ;;
    esac
  fi
}

to_abs_path() {
  local p="$1"
  if [[ "$p" == /* ]] || [[ "$p" =~ ^[A-Za-z]:[/\\] ]]; then
    printf '%s' "$p"
  else
    printf '%s/%s' "$PWD" "$p"
  fi
}

trim_ws() {
  local s="$1"
  s="${s//$'\r'/}"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

read_os_release_field() {
  local file="$1"
  local field="$2"
  local line
  line="$(grep -E "^${field}=" "$file" | head -n 1 || true)"
  line="${line#${field}=}"
  line="${line%\"}"
  line="${line#\"}"
  line="${line%\'}"
  line="${line#\'}"
  printf '%s' "$line" | tr '[:upper:]' '[:lower:]'
}

map_distro_token() {
  local token="$1"
  case "$token" in
    ubuntu|pop|linuxmint|elementary|zorin) printf 'ubuntu' ;;
    debian|raspbian|kali) printf 'debian' ;;
    fedora) printf 'fedora' ;;
    rhel|centos|rocky|almalinux|ol) printf 'rhel' ;;
    opensuse*|sles|suse) printf 'suse' ;;
    arch|manjaro|endeavouros|cachyos|garuda) printf 'arch' ;;
    *) return 1 ;;
  esac
}

detect_distro() {
  if [[ -n "$DISTRO_OVERRIDE" ]]; then
    printf '%s' "$DISTRO_OVERRIDE"
    return
  fi

  local os_file="${OS_RELEASE_FILE:-/etc/os-release}"
  [[ -r "$os_file" ]] || die "Kann Betriebssystem nicht erkennen ($os_file nicht lesbar). Nutze --distro."

  local id id_like mapped tok
  id="$(read_os_release_field "$os_file" "ID")"
  id_like="$(read_os_release_field "$os_file" "ID_LIKE")"

  if mapped="$(map_distro_token "$id" 2>/dev/null)"; then
    printf '%s' "$mapped"
    return
  fi

  for tok in $id_like; do
    if mapped="$(map_distro_token "$tok" 2>/dev/null)"; then
      printf '%s' "$mapped"
      return
    fi
  done

  die "Nicht unterstuetzte Linux-Distribution (ID='$id', ID_LIKE='$id_like'). Nutze --distro."
}

detect_arch() {
  local raw="${ARCH_OVERRIDE_CLI:-${ARCH_OVERRIDE:-$(uname -m)}}"
  raw="$(printf '%s' "$raw" | tr '[:upper:]' '[:lower:]')"
  case "$raw" in
    x86_64|amd64) printf 'x86_64' ;;
    aarch64|arm64) printf 'aarch64' ;;
    *) die "Nicht unterstuetzte CPU-Architektur: '$raw' (unterstuetzt: x86_64, aarch64)." ;;
  esac
}

resolve_package() {
  local distro="$1"
  local arch="$2"

  if [[ "$WAYLAND_UNATTENDED" == "true" ]]; then
    if [[ ( "$distro" == "debian" || "$distro" == "ubuntu" ) && "$arch" == "x86_64" ]]; then
      PKG_FILE="rustdesk-unattended-wayland-${VERSION}-x86_64.deb"
      PKG_SHA256="708f390c46c453352255ed6a1560da644c8381c51dd9b108cbf2a3ceca733e0d"
      return
    fi
    die "--wayland-unattended wird nur fuer Debian/Ubuntu x86_64 unterstuetzt (aktuell: ${distro}/${arch})."
  fi

  case "${distro}:${arch}" in
    debian:x86_64|ubuntu:x86_64)
      PKG_FILE="rustdesk-${VERSION}-x86_64.deb"
      PKG_SHA256="81096d2f65fd43352540c351bca15bb0712a2a6f9efa4c95e9fff25cb97b3b81"
      ;;
    debian:aarch64|ubuntu:aarch64)
      PKG_FILE="rustdesk-${VERSION}-aarch64.deb"
      PKG_SHA256="fa85e8d3ccd45e2e303c2d1359af5dc51aa93d880e39ba47c9b04bfabd82ae19"
      ;;
    fedora:x86_64|rhel:x86_64)
      PKG_FILE="rustdesk-${VERSION}-0.x86_64.rpm"
      PKG_SHA256="bd5d036392ba6197ece89232c52e71c570e1160f9ac3c1a895c8383ac5911c70"
      ;;
    fedora:aarch64|rhel:aarch64)
      PKG_FILE="rustdesk-${VERSION}-0.aarch64.rpm"
      PKG_SHA256="a36cb8ff424896ffd10df9e9cd8d73b6a00a70128202ac2b550169ff84dd6868"
      ;;
    suse:x86_64)
      PKG_FILE="rustdesk-${VERSION}-0.x86_64-suse.rpm"
      PKG_SHA256="3693a17c52682c453feb1cf300278b7a4baedb6e6c92a6ad5da0621cf46231e2"
      ;;
    suse:aarch64)
      PKG_FILE="rustdesk-${VERSION}-0.aarch64-suse.rpm"
      PKG_SHA256="4871d3867e424ecbf4a998ee487be85de928a22b0e096a7159b1927562bd3d93"
      ;;
    arch:x86_64)
      PKG_FILE="rustdesk-${VERSION}-0-x86_64.pkg.tar.zst"
      PKG_SHA256="e880bc2c3dfb5e22a4a9418945fbe963453f7579bc5692237f24cb59eb1a278f"
      ;;
    *)
      die "Keine unterstuetzte Paket-Zuordnung fuer Distribution '${distro}' und Architektur '${arch}'."
      ;;
  esac
}

verify_sha256() {
  local file="$1"
  local expected="$2"
  command -v sha256sum >/dev/null 2>&1 || die "sha256sum ist nicht installiert."
  local actual
  actual="$(sha256sum "$file" | awk '{print tolower($1)}')"
  if [[ "$actual" != "$expected" ]]; then
    return 1
  fi
  return 0
}

download_and_verify_package() {
  local pkg_path="$1"
  local url="$2"
  local expected_sha="$3"

  if [[ -f "$pkg_path" ]]; then
    printf 'Paket gefunden: %s\n' "$pkg_path"
    if ! verify_sha256 "$pkg_path" "$expected_sha"; then
      local actual
      actual="$(sha256sum "$pkg_path" | awk '{print tolower($1)}')"
      die "Pruefsumme von ${PKG_FILE} stimmt nicht (erwartet ${expected_sha}, gefunden ${actual}). Nichts wurde installiert."
    fi
    return 0
  fi

  mkdir -p "$BIN_DIR"
  local tmp_pkg="${BIN_DIR}/.${PKG_FILE}.tmp.$$"
  rm -f "$tmp_pkg"

  printf 'Paket nicht vorhanden, lade %s\n' "$url"
  if command -v curl >/dev/null 2>&1; then
    if ! curl -fsSL -o "$tmp_pkg" "$url"; then
      rm -f "$tmp_pkg"
      die "Download fehlgeschlagen: $url"
    fi
  elif command -v wget >/dev/null 2>&1; then
    if ! wget -qO "$tmp_pkg" "$url"; then
      rm -f "$tmp_pkg"
      die "Download fehlgeschlagen: $url"
    fi
  else
    die "Weder curl noch wget verfuegbar fuer den Download von $url."
  fi

  if ! verify_sha256 "$tmp_pkg" "$expected_sha"; then
    local actual
    actual="$(sha256sum "$tmp_pkg" | awk '{print tolower($1)}')"
    rm -f "$tmp_pkg"
    die "Pruefsumme der heruntergeladenen Datei ${PKG_FILE} stimmt nicht (erwartet ${expected_sha}, gefunden ${actual}). Temp-Datei entfernt, nichts installiert."
  fi

  mv -f "$tmp_pkg" "$pkg_path"
}

install_distro_package() {
  local distro="$1"
  local pkg_path="$2"

  case "$distro" in
    debian|ubuntu)
      if command -v apt-get >/dev/null 2>&1; then
        DEBIAN_FRONTEND=noninteractive apt-get install -y "$pkg_path"
      elif command -v dpkg >/dev/null 2>&1; then
        dpkg -i "$pkg_path"
      else
        die "Weder apt-get noch dpkg verfuegbar."
      fi
      ;;
    fedora|rhel)
      if command -v dnf >/dev/null 2>&1; then
        dnf install -y "$pkg_path"
      elif command -v rpm >/dev/null 2>&1; then
        rpm -Uvh "$pkg_path"
      else
        die "Weder dnf noch rpm verfuegbar."
      fi
      ;;
    suse)
      command -v zypper >/dev/null 2>&1 || die "zypper ist nicht verfuegbar."
      zypper --non-interactive install "$pkg_path"
      ;;
    arch)
      command -v pacman >/dev/null 2>&1 || die "pacman ist nicht verfuegbar."
      pacman -U --noconfirm "$pkg_path"
      ;;
    *)
      die "Unbekannte Distribution bei Paketinstallation: $distro"
      ;;
  esac

  hash -r
  command -v rustdesk >/dev/null 2>&1 || die "rustdesk-Binary nach Paketinstallation nicht im PATH gefunden."
}

start_and_wait_service() {
  command -v systemctl >/dev/null 2>&1 || die "systemctl nicht gefunden (systemd erforderlich)."
  printf 'Aktiviere und starte systemd-Dienst rustdesk.service\n'
  systemctl enable --now rustdesk.service

  local attempt=1
  while [[ "$attempt" -le "$WAIT_RETRIES" ]]; do
    if systemctl is-active --quiet rustdesk.service; then
      if [[ "$WAIT_INTERVAL" -gt 0 ]]; then
        sleep "$WAIT_INTERVAL"
      fi
      return 0
    fi
    if [[ "$WAIT_INTERVAL" -gt 0 ]]; then
      sleep "$WAIT_INTERVAL"
    fi
    attempt=$((attempt + 1))
  done

  die "systemd-Dienst rustdesk.service wurde nicht rechtzeitig aktiv."
}

invoke_rustdesk() {
  local out rc=0
  out="$(rustdesk "$@" 2>&1)" || rc=$?
  out="$(trim_ws "$out")"
  # rustdesk reports refused settings only in its output, not in the exit code.
  if [[ "$rc" -ne 0 ]] || [[ "$out" =~ (required!|disabled!|Cannot ) ]]; then
    die "rustdesk ${1:-} fehlgeschlagen (Exit $rc): $out"
  fi
  printf '%s' "$out"
}

generate_password() {
  local alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
  local pw="" chunk=""
  while [[ "${#pw}" -lt 20 ]]; do
    if [[ -r /dev/urandom ]]; then
      # Read fixed chunk so no downstream reader triggers SIGPIPE under pipefail.
      chunk="$(head -c 256 /dev/urandom | LC_ALL=C tr -dc "$alphabet" || true)"
    elif command -v openssl >/dev/null 2>&1; then
      chunk="$(openssl rand 256 | LC_ALL=C tr -dc "$alphabet" || true)"
    else
      die "Weder /dev/urandom noch openssl fuer kryptographische Passwortgenerierung verfuegbar."
    fi
    pw="${pw}${chunk}"
  done
  printf '%s' "${pw:0:20}"
}

verify_option_with_retry() {
  local opt_name="$1"
  local expected="$2"
  local attempt=1
  local actual=""

  while [[ "$attempt" -le "$WAIT_RETRIES" ]]; do
    actual="$(invoke_rustdesk --option "$opt_name")"
    if [[ "$actual" == "$expected" ]]; then
      return 0
    fi
    if [[ "$attempt" -lt "$WAIT_RETRIES" ]] && [[ "$WAIT_INTERVAL" -gt 0 ]]; then
      sleep "$WAIT_INTERVAL"
    fi
    attempt=$((attempt + 1))
  done

  die "Einstellung '${opt_name}' hat den Wert '${actual}' statt '${expected}'."
}

print_session_compatibility_note() {
  local session_type="${XDG_SESSION_TYPE:-}"
  if [[ "$DEVICE_TYPE" == "server" ]]; then
    if [[ "$session_type" == "wayland" ]]; then
      printf 'Hinweis (Server/Wayland): XDG_SESSION_TYPE=wayland erkannt. Unbeaufsichtigter Wayland-Zugriff erfordert DRM/KMS-Capture oder --wayland-unattended (Debian/Ubuntu x86_64) bzw. X11-Sitzung.\n'
    elif [[ "$session_type" == "x11" ]]; then
      printf 'Hinweis (Server/X11): XDG_SESSION_TYPE=x11 erkannt — kompatibel mit unbeaufsichtigtem Server-Zugriff (allow-linux-headless=Y).\n'
    else
      printf 'Hinweis (Server/Headless): XDG_SESSION_TYPE=%s — fuer physischen/virtuellen Desktop ohne Monitor pruefen Sie X11/Dummy-Display oder DRM-Capture.\n' "${session_type:-<unset>}"
    fi
  elif [[ "$session_type" == "wayland" ]]; then
    printf 'Hinweis (Arbeitsplatz/Wayland): XDG_SESSION_TYPE=wayland erkannt; fuer reine Anzeige ohne Freigabe-Dialog siehe --wayland-unattended (nur Debian/Ubuntu x86_64).\n'
  fi
}

check_output_target_safe() {
  local target="$1"
  local parent
  parent="$(dirname -- "$target")"

  if [[ -L "$target" ]]; then
    die "Ausgabeziel darf kein Symlink sein: $target"
  fi
  if [[ -L "$parent" ]]; then
    die "Ausgabeverzeichnis darf kein Symlink sein: $parent"
  fi
  if [[ -e "$target" ]] && [[ ! -f "$target" ]]; then
    die "Ausgabeziel existiert und ist keine regulaere Datei: $target"
  fi
}

write_device_report() {
  local target="$1"
  local id="$2"
  local password="$3"
  local device_label="$4"
  local timestamp
  timestamp="$(date '+%Y-%m-%d %H:%M')"

  check_output_target_safe "$target"
  mkdir -p -- "$(dirname -- "$target")"

  local report
  report="$(printf 'RustDesk-ID: %s\nGeraetetyp: %s\nPasswort: %s\nServer: %s' \
    "$id" "$device_label" "$password" "$SERVER")"
  # Command substitution strips the trailing newline, so every appended line carries its own
  # separator: the api and relay lines appear only when the package carries the addresses.
  if [[ -n "$API_SERVER" ]]; then
    report="${report}"$'\n'"API-Server: ${API_SERVER}"
  fi
  if [[ -n "$RELAY_SERVER" ]]; then
    report="${report}"$'\n'"Relay-Server: ${RELAY_SERVER}"
  fi
  report="${report}"$'\n'"Eingerichtet: ${timestamp}"

  (
    umask 077
    printf '%s\n' "$report" > "$target"
  )
  chmod 600 "$target"

  printf '\n%s\n\n' "$report"
  printf 'Steht auch in: %s (Berechtigung 600)\n' "$target"
  printf 'ID und Passwort notieren (Passwortmanager), danach die Datei loeschen.\n'
}

main() {
  parse_args "$@"

  OUTPUT_FILE="$(to_abs_path "$OUTPUT_FILE")"
  BIN_DIR="$(to_abs_path "$BIN_DIR")"

  local distro arch approve_mode device_label
  distro="$(detect_distro)"
  arch="$(detect_arch)"
  resolve_package "$distro" "$arch"

  if [[ "$DEVICE_TYPE" == "server" ]]; then
    approve_mode="password"
    device_label="Server"
  else
    approve_mode="click"
    device_label="Workstation"
  fi

  local pkg_url="${DOWNLOAD_BASE}/${PKG_FILE}"
  local pkg_path="${BIN_DIR}/${PKG_FILE}"

  if [[ "$DRY_RUN" == "true" ]]; then
    printf '[Trockenlauf] Geraetetyp: %s (%s)\n' "$DEVICE_TYPE" "$device_label"
    printf '[Trockenlauf] System: distro=%s, arch=%s, wayland-unattended=%s\n' "$distro" "$arch" "$WAYLAND_UNATTENDED"
    printf '[Trockenlauf] Paket: %s\n' "$PKG_FILE"
    printf '[Trockenlauf] Paket-Pfad: %s\n' "$pkg_path"
    printf '[Trockenlauf] Download-URL: %s\n' "$pkg_url"
    printf '[Trockenlauf] Erwartete SHA-256: %s\n' "$PKG_SHA256"
    printf '[Trockenlauf] systemd-Dienst: systemctl enable --now rustdesk.service\n'
    printf '[Trockenlauf] Server: %s (Public-Key konfiguriert)\n' "$SERVER"
    if [[ -n "$API_SERVER" ]]; then
      printf '[Trockenlauf] API-Server: %s\n' "$API_SERVER"
    fi
    if [[ -n "$RELAY_SERVER" ]]; then
      printf '[Trockenlauf] Relay-Server: %s\n' "$RELAY_SERVER"
    fi
    printf '[Trockenlauf] Ziel-Optionen:\n'
    printf '[Trockenlauf]   custom-rendezvous-server=%s\n' "$SERVER"
    printf '[Trockenlauf]   key=<konfiguriert>\n'
    printf '[Trockenlauf]   approve-mode=%s\n' "$approve_mode"
    printf '[Trockenlauf]   verification-method=use-permanent-password\n'
    printf '[Trockenlauf]   enable-lan-discovery=N\n'
    printf '[Trockenlauf]   direct-server=N\n'
    printf '[Trockenlauf]   allow-remote-config-modification=N\n'
    printf '[Trockenlauf]   allow-auto-disconnect=Y\n'
    if [[ "$DEVICE_TYPE" == "server" ]]; then
      printf '[Trockenlauf]   allow-linux-headless=Y\n'
    fi
    printf '[Trockenlauf] Passwort: 20 Zeichen (im Trockenlauf nicht generiert/gesetzt)\n'
    printf '[Trockenlauf] Ausgabedatei: %s (chmod 600)\n' "$OUTPUT_FILE"
    print_session_compatibility_note
    printf '[Trockenlauf] Es wurde nichts geaendert.\n'
    exit 0
  fi

  if [[ "${RUSTDESK_SKIP_ROOT_CHECK:-0}" != "1" ]]; then
    if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
      die "Dieses Skript benoetigt Root-Rechte. Starte es mit sudo oder ueber die Linux-Wrapper."
    fi
  fi

  if command -v rustdesk >/dev/null 2>&1; then
    printf 'RustDesk ist bereits installiert, Paket-Installation wird uebersprungen. Einstellungen werden erneut gesetzt.\n'
  else
    download_and_verify_package "$pkg_path" "$pkg_url" "$PKG_SHA256"
    printf 'Installiere RustDesk %s (%s/%s)\n' "$VERSION" "$distro" "$arch"
    install_distro_package "$distro" "$pkg_path"
  fi

  start_and_wait_service

  printf 'Server eintragen: %s\n' "$SERVER"
  invoke_rustdesk --config "host=${SERVER},key=${KEY}" >/dev/null

  # --config writes all four server fields of the client and clears the ones it does not
  # carry, so the api and relay addresses go in afterwards or the client loses them again.
  if [[ -n "$API_SERVER" ]]; then
    printf 'API-Server eintragen: %s\n' "$API_SERVER"
    invoke_rustdesk --option api-server "$API_SERVER" >/dev/null
  fi
  if [[ -n "$RELAY_SERVER" ]]; then
    printf 'Relay-Server eintragen: %s\n' "$RELAY_SERVER"
    invoke_rustdesk --option relay-server "$RELAY_SERVER" >/dev/null
  fi

  # BSI OPS.1.2.5 A2: access to a user's desktop needs that user's consent. A server has no user.
  printf 'Zustimmung: %s (approve-mode=%s)\n' "$device_label" "$approve_mode"
  invoke_rustdesk --option approve-mode "$approve_mode" >/dev/null
  invoke_rustdesk --option verification-method use-permanent-password >/dev/null

  if [[ "$DEVICE_TYPE" == "server" ]]; then
    invoke_rustdesk --option allow-linux-headless Y >/dev/null
  fi
  print_session_compatibility_note

  # LAN discovery is on by default and answers ID, host name and user name to the local network.
  printf 'Geraet haerten: keine LAN-Suche, kein direkter Zugriff, Einstellungen gesperrt, Abbau bei Untaetigkeit\n'
  invoke_rustdesk --option enable-lan-discovery N >/dev/null
  invoke_rustdesk --option direct-server N >/dev/null
  invoke_rustdesk --option allow-remote-config-modification N >/dev/null
  invoke_rustdesk --option allow-auto-disconnect Y >/dev/null

  local password pw_result
  password="$(generate_password)"
  printf 'Dauerhaftes Passwort setzen\n'
  pw_result="$(invoke_rustdesk --password "$password")"
  if [[ "$pw_result" != *Done* ]]; then
    die "Passwort konnte nicht gesetzt werden: $pw_result"
  fi

  printf 'Einstellungen vom Dienst zuruecklesen\n'
  verify_option_with_retry "custom-rendezvous-server" "$SERVER"
  verify_option_with_retry "key" "$KEY"
  verify_option_with_retry "approve-mode" "$approve_mode"
  verify_option_with_retry "verification-method" "use-permanent-password"
  verify_option_with_retry "enable-lan-discovery" "N"
  verify_option_with_retry "direct-server" "N"
  verify_option_with_retry "allow-remote-config-modification" "N"
  verify_option_with_retry "allow-auto-disconnect" "Y"
  if [[ "$DEVICE_TYPE" == "server" ]]; then
    verify_option_with_retry "allow-linux-headless" "Y"
  fi
  if [[ -n "$API_SERVER" ]]; then
    verify_option_with_retry "api-server" "$API_SERVER"
  fi
  if [[ -n "$RELAY_SERVER" ]]; then
    verify_option_with_retry "relay-server" "$RELAY_SERVER"
  fi

  local id
  printf 'ID auslesen\n'
  id="$(invoke_rustdesk --get-id)"
  if [[ ! "$id" =~ ^[0-9]{4,}$ ]]; then
    die "Keine gueltige RustDesk-ID erhalten: '${id}'"
  fi

  write_device_report "$OUTPUT_FILE" "$id" "$password" "$device_label"
}

main "$@"
