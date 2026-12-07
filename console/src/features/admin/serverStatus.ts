import type { Context } from '../auth/context';
import { onlineStatus } from '../devices/status';
import { readHead } from '../ledger/ledger';
import { getSsoPublicStatus, readSsoOff, type SsoOff, type SsoPublicStatus } from '../sso/config';
import { readZoneHosts, type Zone } from '../../lib/zones';

export type ZoneHealth = {
  zone: Zone;
  label: string;
  hosts: string[];
  totalDevices: number;
  onlineDevices: number;
  pendingDevices: number;
  offlineDevices: number;
  disabledDevices: number;
  heartbeatsLast2Min: number;
  heartbeatsLast24h: number;
  lastHeartbeatAt: string | null;
};

export type ServerOverviewData = {
  consoleOrigin: string;
  requireHardwareKey: boolean;
  gatewayConfigured: boolean;
  sso: SsoPublicStatus;
  // Why the domain sign-in is off; null while it works.
  ssoOff: SsoOff | null;
  ledger: {
    headSeq: string;
    headHash: string;
    totalEntries: number;
    anchorSeq: string | null;
    anchorCreatedAt: string | null;
  };
  zones: ZoneHealth[];
  customerPackage: {
    version: string;
    archiveName: string;
    platforms: string[];
    installerSha256: string;
    buildCommand: string;
    qrCommand: string;
  };
};

export async function readServerOverview(
  ctx: Pick<Context, 'prisma' | 'pool' | 'anchors' | 'console'>,
  now: Date = new Date(),
): Promise<ServerOverviewData> {
  const [devices, head, newestAnchor] = await Promise.all([
    ctx.prisma.device.findMany({ select: { zone: true, state: true, last_seen_at: true } }),
    readHead(ctx.pool),
    ctx.anchors.newest().catch(() => null),
  ]);

  let hostMap: ReadonlyMap<string, Zone> = new Map();
  try {
    hostMap = readZoneHosts();
  } catch {
    hostMap = new Map();
  }

  const hostsByZone: Record<Zone, string[]> = { kunden: [], intern: [] };
  for (const [host, zone] of hostMap) {
    hostsByZone[zone].push(host);
  }

  const nowMs = now.getTime();
  const buildZone = (zone: Zone, label: string): ZoneHealth => {
    const inZone = devices.filter((d) => d.zone === zone);
    let lastMs = 0;
    let hb2m = 0;
    let hb24h = 0;
    let online = 0;
    let pending = 0;
    let offline = 0;
    let disabled = 0;

    for (const d of inZone) {
      if (d.last_seen_at) {
        const ms = d.last_seen_at.getTime();
        if (ms > lastMs) lastMs = ms;
        const age = nowMs - ms;
        if (age <= 2 * 60_000) hb2m += 1;
        if (age <= 24 * 3_600_000) hb24h += 1;
      }
      if (d.state === 'pending') pending += 1;
      else if (d.state === 'disabled') disabled += 1;
      else if (onlineStatus(d.last_seen_at, now) === 'online') online += 1;
      else offline += 1;
    }

    return {
      zone,
      label,
      hosts: hostsByZone[zone],
      totalDevices: inZone.length,
      onlineDevices: online,
      pendingDevices: pending,
      offlineDevices: offline,
      disabledDevices: disabled,
      heartbeatsLast2Min: hb2m,
      heartbeatsLast24h: hb24h,
      lastHeartbeatAt: lastMs > 0 ? new Date(lastMs).toISOString() : null,
    };
  };

  return {
    consoleOrigin: ctx.console.origin,
    requireHardwareKey: ctx.console.requireHardwareKey,
    gatewayConfigured: Boolean(process.env.RUSTDESK_GATEWAY_URL?.trim()),
    sso: getSsoPublicStatus(),
    ssoOff: readSsoOff(),
    ledger: {
      headSeq: head.seq.toString(),
      headHash: head.hash,
      totalEntries: head.count,
      anchorSeq: newestAnchor ? newestAnchor.seq.toString() : null,
      anchorCreatedAt: newestAnchor ? newestAnchor.createdAt : null,
    },
    zones: [
      buildZone('kunden', 'Kunden-Zone (hbbs / hbbr)'),
      buildZone('intern', 'Interne Zone (hbbs / hbbr)'),
    ],
    customerPackage: {
      version: '1.5.3',
      archiveName: 'RustDesk-Kundenpaket-Win-Linux-1.5.3.zip',
      platforms: ['Windows (x64 Workstation & Server)', 'Linux (Workstation & Server)'],
      installerSha256: '523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249',
      buildCommand: 'node deploy/customer-package/build-combined-package.mjs',
      qrCommand: 'node deploy/client-setup/make-setup-qr.mjs --host <zone-host> --key <pub-key>',
    },
  };
}
