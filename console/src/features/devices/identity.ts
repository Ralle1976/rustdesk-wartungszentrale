// A device is pending until an admin assigns it (active). Switching it off comes with the interface.
export type DeviceState = 'pending' | 'active' | 'disabled';

export type TenantKind = 'customer' | 'internal';
