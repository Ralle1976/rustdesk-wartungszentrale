import type { Modifier } from './commands';
import type { KeyDef } from './keyboard';

export type DeviceStatus = 'online' | 'warn' | 'alarm' | 'offline';
export type DeviceFilter = 'all' | 'online' | 'alert' | 'offline';
export type QuickActionId = 'ctrl-alt-del' | 'lock' | 'disconnect';
export type PanelId = 'center' | 'left' | 'right' | 'desk';
export type CameraPresetId = 'overview' | 'center' | 'devices' | 'audit' | 'keyboard';
export type MonitorView = number | 'all';

export type CommandCenterDevice = {
  id: string;
  hostname: string;
  role: string;
  os: string;
  zone: string;
  status: DeviceStatus;
  latencyMs: number;
  fps: number;
  cpuPct: number;
  ramPct: number;
  diskPct: number;
  sessionReason: string;
  activeService: string;
  alerts: number;
  terminalLines: readonly string[];
};

export type AuditEntry = {
  id: string;
  timestamp: string;
  deviceId: string;
  action: string;
  hash: string;
  level: 'ok' | 'warn' | 'info';
};

export type HitAction =
  | { kind: 'select-monitor'; monitor: MonitorView; label: string }
  | { kind: 'select-device'; deviceId: string; label: string }
  | { kind: 'set-filter'; filter: DeviceFilter; label: string }
  | { kind: 'quick-action'; action: QuickActionId; label: string }
  | { kind: 'press-key'; key: KeyDef; label: string }
  | { kind: 'toggle-modifier'; modifier: Modifier; label: string }
  | { kind: 'trackpad-button'; button: 'left' | 'right' | 'scroll-up' | 'scroll-down'; label: string }
  | { kind: 'trackpad-surface'; label: string };

export type HitRegion = {
  id: string;
  panel: PanelId;
  x: number;
  y: number;
  w: number;
  h: number;
  action: HitAction;
};

export type QuickActionSpec = {
  id: QuickActionId;
  label: string;
  icon: string;
  tone: 'accent' | 'warn' | 'danger' | 'neutral';
};

export type CameraPresetSpec = {
  id: CameraPresetId;
  label: string;
  position: readonly [number, number, number];
  target: readonly [number, number, number];
};

export const DARK_STUDIO = {
  bg: '#0B0F17',
  panel: '#111827',
  surface: '#162033',
  surfaceElevated: '#1C2A40',
  border: '#1E293B',
  borderBright: '#334155',
  accent: '#22D3EE',
  accentSoft: '#0E3A54',
  ok: '#10B981',
  okSoft: '#0D3B2E',
  warn: '#F59E0B',
  warnSoft: '#452A08',
  // A light red: the pure signal red of the palette did not reach 4.5:1 on any surface of the panels.
  alarm: '#FF8A8A',
  alarmSoft: '#4A1219',
  textStrong: '#F8FAFC',
  text: '#E2E8F0',
  textMuted: '#94A3B8',
} as const;

// Only commands the desk really sends stand here: a button that would only log its own click would read as a
// control that does nothing.
export const QUICK_ACTIONS: readonly QuickActionSpec[] = [
  { id: 'ctrl-alt-del', label: 'Strg+Alt+Entf', icon: '⚡', tone: 'accent' },
  { id: 'lock', label: 'Sperren', icon: '⛨', tone: 'neutral' },
  { id: 'disconnect', label: 'Trennen', icon: '✕', tone: 'danger' },
];

export const CAMERA_PRESETS: readonly CameraPresetSpec[] = [
  // The overall view stands far enough that the wings of the room stand whole inside the frame: closer, the
  // canvas cut their outer edge and took the first letter of their title with it ("Geräte" read as "eräte").
  // The distance is set so that the outermost corner of a wing keeps a margin of a hand's width inside the
  // picture, and the writing of the panels stays as large as the frame allows.
  { id: 'overview', label: 'Gesamtansicht', position: [0, 0.1, 1.78], target: [0, -0.05, -0.18] },
  { id: 'center', label: 'Mitte', position: [0, 0.25, 0.72], target: [0, 0.24, -0.26] },
  { id: 'devices', label: 'Geräte', position: [-0.36, 0.24, 0.76], target: [-0.94, 0.24, -0.04] },
  { id: 'audit', label: 'Telemetrie', position: [0.36, 0.24, 0.76], target: [0.94, 0.24, -0.04] },
  { id: 'keyboard', label: 'Tastatur', position: [0, 0.14, 1.04], target: [0, -0.39, 0.26] },
];

// `label` is the short form of the HTML readout, `word` the German name the panels of the room spell out.
export const STATUS_META: Record<DeviceStatus, { shape: string; label: string; word: string; color: string; bg: string }> = {
  online: { shape: '●', label: 'ONLINE', word: 'Online', color: DARK_STUDIO.ok, bg: DARK_STUDIO.okSoft },
  warn: { shape: '▲', label: 'WARN', word: 'Warnung', color: DARK_STUDIO.warn, bg: DARK_STUDIO.warnSoft },
  alarm: { shape: '◆', label: 'ALARM', word: 'Alarm', color: DARK_STUDIO.alarm, bg: DARK_STUDIO.alarmSoft },
  offline: { shape: '○', label: 'OFFLINE', word: 'Offline', color: DARK_STUDIO.textMuted, bg: '#1B2434' },
};

export const DEFAULT_DEVICES: readonly CommandCenterDevice[] = [
  {
    id: 'srv-prod-01',
    hostname: 'srv-prod-01',
    role: 'Applikationsserver',
    os: 'Debian 12.8',
    zone: 'intern',
    status: 'online',
    latencyMs: 12,
    fps: 60,
    cpuPct: 34,
    ramPct: 61,
    diskPct: 48,
    sessionReason: 'Ticket #WZ-408 · Patch-Freigabe',
    activeService: 'wartung-agent.service',
    alerts: 0,
    terminalLines: [
      'root@srv-prod-01:~# systemctl status wartung-agent',
      '● wartung-agent.service - RustDesk Relay Daemon (active)',
      '  Memory: 142.4M  CPU: 1.8%  TLS: mTLS-1.3 verified',
      'root@srv-prod-01:~# journalctl -u wartung-agent -n\u00a03',
      '10:18:04 tunnel-ok peer=gw-eu1 rtt=12ms cipher=chacha20',
      '10:19:42 protokoll-abgleich folge=48192 status=geprüft',
    ],
  },
  {
    id: 'ws-buchhaltung-04',
    hostname: 'ws-buchhaltung-04',
    role: 'Finanz-Workstation',
    os: 'Windows 11 Pro',
    zone: 'kunden',
    status: 'warn',
    latencyMs: 28,
    fps: 54,
    cpuPct: 86,
    ramPct: 79,
    diskPct: 64,
    sessionReason: 'Ticket #WZ-411 · DATEV-Spooler',
    activeService: 'Spooler / DatevSync',
    alerts: 1,
    terminalLines: [
      'PS C:\\Ops> Get-Service Spooler, DatevSync',
      'Status   Name         DisplayName',
      'Running  Spooler      Druckwarteschlange (CPU 44%)',
      'Warning  DatevSync    Sync-Queue 18 Jobs verzögert',
      'PS C:\\Ops> Test-NetConnection gw-rustdesk-eu1 -Port 21116',
      'TcpTestSucceeded : True  RoundTripTime : 28ms',
    ],
  },
  {
    id: 'srv-db-replica-02',
    hostname: 'srv-db-replica-02',
    role: 'PostgreSQL Replikat',
    os: 'Ubuntu 24.04 LTS',
    zone: 'intern',
    status: 'alarm',
    latencyMs: 19,
    fps: 58,
    cpuPct: 72,
    ramPct: 88,
    diskPct: 94,
    sessionReason: 'Alarm #AL-09 · WAL-Volume >90%',
    activeService: 'postgresql@16-main',
    alerts: 2,
    terminalLines: [
      'ops@srv-db-replica-02:~$ df -h /var/lib/postgresql',
      '/dev/nvme0n1p2  500G  470G   30G  94%  [ALARM]',
      'ops@srv-db-replica-02:~$ psql -c "SELECT pg_is_in_recovery();"',
      ' pg_is_in_recovery: t  |  replay_lag: 00:00:00.412',
      '[WARN] archive_command backlog: 142 WAL segments',
      'Wartung oder Dienst-Neustart steht aus.',
    ],
  },
  {
    id: 'ws-cad-atelier-07',
    hostname: 'ws-cad-atelier-07',
    role: 'CAD-Arbeitsplatz',
    os: 'Windows 11 Workst.',
    zone: 'kunden',
    status: 'online',
    latencyMs: 22,
    fps: 60,
    cpuPct: 41,
    ramPct: 55,
    diskPct: 52,
    sessionReason: 'Ticket #WZ-402 · GPU-Treibercheck',
    activeService: 'NVDisplay.Container',
    alerts: 0,
    terminalLines: [
      'PS C:\\CAD> nvidia-smi --query-gpu=name,utilization.gpu',
      'RTX 4000 Ada Generation, 29 %',
      'PS C:\\CAD> Get-CimInstance Win32_VideoController',
      'DriverVersion : 566.14  Status : OK',
      'Lizenzserver  : lic-cad-01.intern (22ms)',
    ],
  },
  {
    id: 'gw-rustdesk-eu1',
    hostname: 'gw-rustdesk-eu1',
    role: 'Relay-Gateway',
    os: 'Debian 12 Hardened',
    zone: 'dmz',
    status: 'online',
    latencyMs: 8,
    fps: 60,
    cpuPct: 21,
    ramPct: 38,
    diskPct: 29,
    sessionReason: 'Routine-Audit · Tunnel-Telemetrie',
    activeService: 'hbbr.service',
    alerts: 0,
    terminalLines: [
      'admin@gw-rustdesk-eu1:~$ ss -s',
      'TCP: 412 estab  UDP: 189 active relay tunnels',
      'hbbs.service: active (running)  hbbr.service: active',
      'Throughput: 42.6 MB/s  PacketLoss: 0.00%',
      'mTLS Cert valid: 184 Tage verbleibend',
    ],
  },
  {
    id: 'nas-archiv-03',
    hostname: 'nas-archiv-03',
    role: 'Backup-Tresor',
    os: 'TrueNAS SCALE',
    zone: 'intern',
    status: 'offline',
    latencyMs: 0,
    fps: 0,
    cpuPct: 0,
    ramPct: 0,
    diskPct: 71,
    sessionReason: 'Wartungsfenster · Neustart ausstehend',
    activeService: 'zfs-zed.service',
    alerts: 0,
    terminalLines: [
      '[OFFLINE] Letzter Heartbeat vor 14 Min.',
      'IPMI / Out-of-Band bereit für Wake-on-LAN.',
      'ZFS Pool tank-archiv: ONLINE (letzter Scrub 0 Errors)',
    ],
  },
];

// Starts empty: nothing in this view may look like an entry the ledger on the server wrote.
export const INITIAL_AUDIT_ENTRIES: readonly AuditEntry[] = [];

export function auditHashFor(sequence: number, deviceId: string, action: string): string {
  const input = `${sequence}|${deviceId}|${action}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `#${(hash >>> 0).toString(16).padStart(6, '0').slice(0, 6)}`;
}

export function formatAuditTime(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function filterDevices(
  devices: readonly CommandCenterDevice[],
  filter: DeviceFilter,
): readonly CommandCenterDevice[] {
  switch (filter) {
    case 'all':
      return devices;
    case 'online':
      return devices.filter((device) => device.status === 'online');
    case 'alert':
      return devices.filter((device) => device.status === 'warn' || device.status === 'alarm');
    case 'offline':
      return devices.filter((device) => device.status === 'offline');
  }
}

export function countAlerts(devices: readonly CommandCenterDevice[]): number {
  return devices.reduce((sum, device) => sum + (device.status === 'warn' || device.status === 'alarm' ? Math.max(1, device.alerts) : 0), 0);
}
