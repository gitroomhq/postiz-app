import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { URL } from 'node:url';
import dns from 'node:dns/promises';
import net from 'node:net';

const blockedIPv4Ranges: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3], // multicast/reserved
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay anycast (deprecated)
  // public-looking addresses a cloud platform only routes internally
  ['34.118.224.0', 20], // GKE Services
  ['168.63.129.16', 32], // Azure platform endpoint
];

// BlockList matches an IPv4 rule against the address in any notation,
// including IPv4-mapped IPv6 like ::ffff:7f00:1 (what the URL parser turns
// [::ffff:127.0.0.1] into), so the addresses are never compared as strings.
const blockedIps = new net.BlockList();

for (const [address, prefix] of blockedIPv4Ranges) {
  blockedIps.addSubnet(address, prefix, 'ipv4');

  // the same IPv4 range embedded in NAT64 (64:ff9b::/96) and 6to4 (2002::/16)
  const [a, b, c, d] = address.split('.').map(Number);
  const high = ((a << 8) | b).toString(16);
  const low = ((c << 8) | d).toString(16);
  blockedIps.addSubnet(`64:ff9b::${high}:${low}`, 96 + prefix, 'ipv6');
  blockedIps.addSubnet(`2002:${high}:${low}::`, 16 + prefix, 'ipv6');
}

blockedIps.addSubnet('2001::', 23, 'ipv6'); // IETF protocol assignments, Teredo
blockedIps.addSubnet('2001:db8::', 32, 'ipv6'); // documentation
blockedIps.addSubnet('3fff::', 20, 'ipv6'); // documentation
blockedIps.addSubnet('3ffe::', 16, 'ipv6'); // 6bone (deprecated)
blockedIps.addSubnet('2600:2d00:0:4::', 64, 'ipv6'); // GKE Services

// IPv6 is allow-listed: only these ranges can reach a host on the internet.
// Loopback, link-local, site-local, unique local, multicast, SIIT, local-use
// NAT64 and anything else outside them is refused without a rule of its own.
const routableIPv6 = new net.BlockList();

routableIPv6.addSubnet('2000::', 3, 'ipv6'); // global unicast
routableIPv6.addSubnet('::ffff:0:0', 96, 'ipv6'); // IPv4-mapped
routableIPv6.addSubnet('64:ff9b::', 96, 'ipv6'); // NAT64

export function isBlockedIPv4(ip: string): boolean {
  return net.isIPv4(ip) ? blockedIps.check(ip, 'ipv4') : true;
}

export function isBlockedIPv6(ip: string): boolean {
  return net.isIPv6(ip)
    ? !routableIPv6.check(ip, 'ipv6') || blockedIps.check(ip, 'ipv6')
    : true;
}

export function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    return isBlockedIPv4(ip);
  }
  if (version === 6) {
    return isBlockedIPv6(ip);
  }
  return true;
}

export async function isSafePublicHttpsUrl(value: unknown): Promise<boolean> {
  if (typeof value !== 'string' || !value.trim()) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }

  if (!parsed.hostname) {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (hostname === 'localhost') {
    return false;
  }

  // If user supplied a literal IP directly, validate it immediately
  const literalIpVersion = net.isIP(hostname);
  if (literalIpVersion) {
    return !isBlockedIp(hostname);
  }

  try {
    const records = await dns.lookup(hostname, { all: true });

    if (!records.length) {
      return false;
    }

    for (const record of records) {
      if (isBlockedIp(record.address)) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

// The addresses this Postiz answers on. Exact hosts (with their port) and not
// the whole domain: self-hosters run n8n and the like next to Postiz.
export function isOwnUrl(value: unknown): boolean {
  const host = (url?: unknown) => {
    try {
      const parsed = new URL(String(url));
      return `${parsed.hostname.replace(/\.$/, '')}:${parsed.port}`;
    } catch {
      return undefined;
    }
  };

  const target = host(value);
  return (
    !!target &&
    [
      process.env.FRONTEND_URL,
      process.env.NEXT_PUBLIC_BACKEND_URL,
      process.env.MCP_URL,
    ].some((url) => host(url) === target)
  );
}

@ValidatorConstraint({ name: 'IsSafeWebhookUrl', async: true })
export class IsSafeWebhookUrlConstraint implements ValidatorConstraintInterface {
  async validate(value: unknown, _args: ValidationArguments): Promise<boolean> {
    return isSafePublicHttpsUrl(value);
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'URL must be a public HTTPS URL and must not resolve to localhost, private, loopback, or link-local addresses';
  }
}

export function IsSafeWebhookUrl(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: IsSafeWebhookUrlConstraint,
    });
  };
}

@ValidatorConstraint({ name: 'IsNotOwnUrl' })
export class IsNotOwnUrlConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, _args: ValidationArguments): boolean {
    return !isOwnUrl(value);
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'URL cannot be an address of Postiz itself';
  }
}

export function IsNotOwnUrl(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: IsNotOwnUrlConstraint,
    });
  };
}
