import { readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';

/**
 * Independent count of a process's connections (TD-1412, E5): established TCP sockets owned by `pid` whose remote
 * end is one of `addresses` on `port`. Reads /proc only; never touches the sockets.
 */
export function establishedSockets(pid: number, addresses: Set<string>, port = 443): number {
  const inodes = new Set<string>();
  let fds: string[];
  try {
    fds = readdirSync(`/proc/${pid}/fd`);
  } catch {
    return 0;
  }
  for (const fd of fds) {
    try {
      const target = readlinkSync(`/proc/${pid}/fd/${fd}`);
      const match = /^socket:\[(\d+)\]$/.exec(target);
      if (match?.[1]) inodes.add(match[1]);
    } catch {
      // fd closed while listing
    }
  }
  let count = 0;
  for (const table of ['tcp', 'tcp6']) {
    let text: string;
    try {
      text = readFileSync(`/proc/${pid}/net/${table}`, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n').slice(1)) {
      const [, , remote = '', state = '', , , , , , inode = ''] = line.trim().split(/\s+/);
      const [remHex = '', portHex = ''] = remote.split(':');
      if (state !== '01' || Number.parseInt(portHex, 16) !== port) continue;
      if (!inodes.has(inode)) continue;
      if (addresses.has(decodeAddress(remHex))) count += 1;
    }
  }
  return count;
}

/** /proc/net/tcp{,6} addresses are little-endian per 32-bit word. IPv4-mapped IPv6 addresses are returned as IPv4. */
export function decodeAddress(hex: string): string {
  if (hex.length === 8) return hexWordToIPv4(hex);
  const words = hex.match(/.{8}/g) ?? [];
  if (words.slice(0, 2).every((w) => w === '00000000') && words[2] === 'FFFF0000') return hexWordToIPv4(words[3] ?? '');
  const bytes = words.flatMap((w) => (w.match(/../g) ?? []).reverse());
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(Number.parseInt(`${bytes[i] ?? '00'}${bytes[i + 1] ?? '00'}`, 16).toString(16));
  return groups.join(':');
}

function hexWordToIPv4(word: string): string {
  return (word.match(/../g) ?? [])
    .reverse()
    .map((b) => Number.parseInt(b, 16))
    .join('.');
}

/** Every address `host` resolves to (IPv6 in the uncompressed-group form decodeAddress produces). */
export async function resolveAll(host: string): Promise<Set<string>> {
  const results = await lookup(host, { all: true });
  return new Set(results.map((r) => (isIPv4(r.address) ? r.address : expandIPv6(r.address))));
}

function expandIPv6(address: string): string {
  const [head, tail = ''] = address.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.map((g) => Number.parseInt(g, 16).toString(16)).join(':');
}
