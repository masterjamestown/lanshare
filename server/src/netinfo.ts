import os from 'node:os';

export interface ServerAddress {
  interface: string;
  address: string;
  netmask: string;
  linkLocal: boolean;
}

export function lanAddresses(bindHost: string): ServerAddress[] {
  const out: ServerAddress[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (bindHost !== '0.0.0.0' && bindHost !== a.address) continue;
      out.push({ interface: name, address: a.address, netmask: a.netmask, linkLocal: a.address.startsWith('169.254.') });
    }
  }
  return out;
}
