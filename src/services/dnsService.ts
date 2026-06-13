/**
 * DNS lookup service — all business logic for URL ↔ IP resolution.
 *
 * Runs entirely in the browser using free public APIs:
 * - Cloudflare, Google, Quad9 (DNS-over-HTTPS)
 * - HackerTarget (reverse IP → domains)
 * - crt.sh (certificate transparency)
 */

/** A single DNS record returned from a provider lookup. */
export interface DnsRecord {
  type: string;
  value: string;
  provider: string;
}

/** One hop in the DNS resolution chain (hostname → CNAME → IP). */
export interface ResolutionStep {
  type: 'hostname' | 'cname' | 'ip';
  value: string;
}

/** Result of looking up a URL / hostname. */
export interface UrlLookupResponse {
  url: string;
  hostname: string;
  ipAddresses: string[];
  resolutionPath: ResolutionStep[];
  records: DnsRecord[];
  providers: string[];
}

/** Result of looking up an IP address. */
export interface IpLookupResponse {
  ipAddress: string;
  reverseDnsHostnames: string[];
  relatedUrls: string[];
  providers: string[];
}

interface DnsJsonAnswer {
  data: string;
}

interface DnsJsonResponse {
  Status: number;
  Answer?: DnsJsonAnswer[];
}

interface CrtShEntry {
  name_value: string;
}

type DnsRecordType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'NS' | 'TXT' | 'PTR';

interface DnsProviderConfig {
  id: string;
  label: string;
  url: string;
}

/** Record types queried when resolving a URL. */
const URL_RECORD_TYPES: DnsRecordType[] = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT'];

/** Free DNS-over-HTTPS providers used for forward and PTR lookups. */
const DNS_PROVIDERS: DnsProviderConfig[] = [
  { id: 'cloudflare', label: 'Cloudflare', url: 'https://cloudflare-dns.com/dns-query' },
  { id: 'google', label: 'Google', url: 'https://dns.google/resolve' },
  { id: 'quad9', label: 'Quad9', url: 'https://dns.quad9.net/dns-query' }
];

const REVERSE_IP_LOOKUP_URL = 'https://api.hackertarget.com/reverseiplookup/';

/** In-memory cache: IP → hostnames looked up in this browser session. */
const urlToIps = new Map<string, Set<string>>();

/**
 * Resolve a URL or hostname to DNS records and IP addresses.
 *
 * Queries A, AAAA, CNAME, MX, NS, and TXT from all configured providers in parallel,
 * merges results, and caches URL→IP mappings for later IP lookups.
 *
 * @param url - Full URL (https://example.com) or hostname (example.com)
 * @throws Error if input is invalid or no records are found
 */
export async function lookupUrl(url: string): Promise<UrlLookupResponse> {
  const hostname = normalizeHostname(url);

  const queries = URL_RECORD_TYPES.flatMap((type) =>
    DNS_PROVIDERS.map(async (provider) => {
      const values = await queryProvider(provider, hostname, type);
      return { type, values, provider: provider.label };
    })
  );

  const [results, resolutionPath] = await Promise.all([
    Promise.all(queries),
    buildResolutionPath(hostname)
  ]);
  const records: DnsRecord[] = [];
  const ipSet = new Set<string>();
  const activeProviders = new Set<string>();

  for (const result of results) {
    if (result.values.length === 0) {
      continue;
    }

    activeProviders.add(result.provider);

    for (const value of result.values) {
      records.push({ type: result.type, value, provider: result.provider });

      if (result.type === 'A' || result.type === 'AAAA') {
        ipSet.add(value);
      }
    }
  }

  const ipAddresses = [...ipSet].sort((a, b) => a.localeCompare(b));
  if (ipAddresses.length === 0 && records.length === 0) {
    throw new Error(`No DNS records found for '${hostname}'.`);
  }

  if (ipAddresses.length > 0) {
    rememberUrlIps(hostname, ipAddresses);
  }

  return {
    url: hostname,
    hostname,
    ipAddresses,
    resolutionPath,
    records: dedupeRecords(records),
    providers: [...activeProviders].sort((a, b) => a.localeCompare(b))
  };
}

/**
 * Follow CNAME records from a hostname to the final A/AAAA IP address(es).
 *
 * @example admin.example.com → cdn.example.net → 1.2.3.4
 */
async function buildResolutionPath(hostname: string): Promise<ResolutionStep[]> {
  const path: ResolutionStep[] = [{ type: 'hostname', value: hostname }];
  const visited = new Set<string>([hostname]);
  const provider = DNS_PROVIDERS[0];
  let current = hostname;

  for (let depth = 0; depth < 10; depth++) {
    const cnames = await queryProvider(provider, current, 'CNAME');
    const nextHost = [...new Set(cnames.map((value) => value.toLowerCase()))].sort((a, b) =>
      a.localeCompare(b)
    )[0];

    if (nextHost && !visited.has(nextHost)) {
      path.push({ type: 'cname', value: nextHost });
      visited.add(nextHost);
      current = nextHost;
      continue;
    }

    const [aRecords, aaaaRecords] = await Promise.all([
      queryProvider(provider, current, 'A'),
      queryProvider(provider, current, 'AAAA')
    ]);
    const ips = [...new Set([...aRecords, ...aaaaRecords])].sort((a, b) => a.localeCompare(b));

    for (const ip of ips) {
      path.push({ type: 'ip', value: ip });
    }

    break;
  }

  return path;
}

/**
 * Look up an IP address to find related domains and reverse DNS hostnames.
 *
 * Uses PTR records (reverse DNS), HackerTarget reverse-IP API, crt.sh certificates,
 * and any URLs cached from prior URL lookups in this session.
 *
 * @param ipAddress - IPv4 or IPv6 address string
 * @throws Error if the IP format is invalid
 */
export async function lookupIp(ipAddress: string): Promise<IpLookupResponse> {
  const normalizedIp = parseIpAddress(ipAddress);

  const ptrQueries = DNS_PROVIDERS.map(async (provider) => {
    const values = await reverseDnsFromProvider(provider, normalizedIp);
    return { values, provider: provider.label };
  });

  const [ptrResults, hackerTargetDomains, crtShDomains] = await Promise.all([
    Promise.all(ptrQueries),
    reverseIpFromHackerTarget(normalizedIp),
    reverseIpFromCrtSh(normalizedIp)
  ]);

  const providers = new Set<string>();
  const reverseDnsHostnames = new Set<string>();
  const relatedUrls = new Set<string>();

  for (const result of ptrResults) {
    if (result.values.length > 0) {
      providers.add(result.provider);
    }
    for (const host of result.values) {
      reverseDnsHostnames.add(host);
    }
  }

  if (hackerTargetDomains.length > 0) {
    providers.add('HackerTarget');
  }
  if (crtShDomains.length > 0) {
    providers.add('crt.sh');
  }

  for (const domain of [...hackerTargetDomains, ...crtShDomains, ...getCachedUrls(normalizedIp)]) {
    if (!reverseDnsHostnames.has(domain)) {
      relatedUrls.add(domain);
    }
  }

  return {
    ipAddress: normalizedIp,
    reverseDnsHostnames: [...reverseDnsHostnames].sort((a, b) => a.localeCompare(b)),
    relatedUrls: [...relatedUrls].sort((a, b) => a.localeCompare(b)),
    providers: [...providers].sort((a, b) => a.localeCompare(b))
  };
}

/**
 * Group DNS records by their type (A, AAAA, MX, etc.).
 *
 * @param records - Flat list of DNS records
 * @returns Map keyed by record type
 */
export function groupRecordsByType(records: DnsRecord[]): Map<string, DnsRecord[]> {
  const grouped = new Map<string, DnsRecord[]>();

  for (const record of records) {
    const list = grouped.get(record.type) ?? [];
    list.push(record);
    grouped.set(record.type, list);
  }

  return grouped;
}

/**
 * Group records by type in a fixed display order for the UI.
 *
 * @param records - Flat list of DNS records
 * @returns Ordered array of { key, value } pairs for template rendering
 */
export function groupedRecordList(records: DnsRecord[]): { key: string; value: DnsRecord[] }[] {
  const displayOrder = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT'];
  const grouped = groupRecordsByType(records);

  return displayOrder
    .filter((type) => grouped.has(type))
    .map((type) => ({ key: type, value: grouped.get(type)! }));
}

/**
 * Query a single DNS provider for one record type via DNS-over-HTTPS (JSON).
 *
 * @returns Record values, or empty array on failure (provider errors are silent)
 */
async function queryProvider(
  provider: DnsProviderConfig,
  name: string,
  type: DnsRecordType
): Promise<string[]> {
  try {
    const response = await fetch(
      `${provider.url}?name=${encodeURIComponent(name)}&type=${type}`,
      { headers: { Accept: 'application/dns-json' } }
    );

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as DnsJsonResponse;
    return parseDnsAnswers(data);
  } catch {
    return [];
  }
}

/**
 * Perform reverse DNS (PTR) lookup for an IP using a DNS provider.
 *
 * Converts the IP to in-addr.arpa / ip6.arpa form, then queries PTR records.
 */
async function reverseDnsFromProvider(
  provider: DnsProviderConfig,
  ipAddress: string
): Promise<string[]> {
  const ptrName = toPtrName(ipAddress);
  if (!ptrName) {
    return [];
  }

  const hostnames = await queryProvider(provider, ptrName, 'PTR');
  return [...new Set(hostnames.map((name) => name.toLowerCase()))].sort((a, b) => a.localeCompare(b));
}

/**
 * Find domains hosted on an IP using HackerTarget's free reverse-IP API.
 * Falls back to allorigins.win proxy if direct browser request is blocked by CORS.
 */
async function reverseIpFromHackerTarget(ipAddress: string): Promise<string[]> {
  const targetUrl = `${REVERSE_IP_LOOKUP_URL}?q=${encodeURIComponent(ipAddress)}`;

  try {
    const response = await fetch(targetUrl);
    if (response.ok) {
      return parseLineList(await response.text());
    }
  } catch {
    // CORS or network error — try proxy below
  }

  try {
    const proxyResponse = await fetch(
      `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`
    );

    if (!proxyResponse.ok) {
      return [];
    }

    const data = (await proxyResponse.json()) as { contents: string };
    return parseLineList(data.contents);
  } catch {
    return [];
  }
}

/**
 * Find domains associated with an IP via certificate transparency logs (crt.sh).
 */
async function reverseIpFromCrtSh(ipAddress: string): Promise<string[]> {
  try {
    const response = await fetch(
      `https://crt.sh/?q=${encodeURIComponent(ipAddress)}&output=json`
    );

    if (!response.ok) {
      return [];
    }

    const entries = (await response.json()) as CrtShEntry[];
    const domains = new Set<string>();

    for (const entry of entries) {
      for (const name of entry.name_value.split('\n')) {
        const normalized = name.trim().replace(/^\*\./, '').toLowerCase();
        if (normalized && !normalized.includes(' ')) {
          domains.add(normalized);
        }
      }
    }

    return [...domains].sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/** Extract record values from a DNS-over-HTTPS JSON response. */
function parseDnsAnswers(response: DnsJsonResponse): string[] {
  if (response.Status !== 0 || !response.Answer?.length) {
    return [];
  }

  return response.Answer.map((answer) => answer.data.replace(/\.$/, ''));
}

/** Parse newline-separated domain list from HackerTarget plain-text response. */
function parseLineList(body: string): string[] {
  const text = body.trim();
  if (
    !text ||
    text.toLowerCase().includes('error') ||
    text.toLowerCase().includes('api count exceeded')
  ) {
    return [];
  }

  return [...new Set(text.split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b)
  );
}

/** Remove duplicate records (same type + value + provider). */
function dedupeRecords(records: DnsRecord[]): DnsRecord[] {
  const seen = new Set<string>();

  return records.filter((record) => {
    const key = `${record.type}|${record.value.toLowerCase()}|${record.provider}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** Store URL→IP mapping in session cache for bidirectional lookup. */
function rememberUrlIps(url: string, ipAddresses: string[]): void {
  for (const ip of ipAddresses) {
    const urls = urlToIps.get(ip) ?? new Set<string>();
    urls.add(url);
    urlToIps.set(ip, urls);
  }
}

/** Retrieve hostnames previously resolved to this IP in the current session. */
function getCachedUrls(ipAddress: string): string[] {
  return [...(urlToIps.get(ipAddress) ?? [])].sort((a, b) => a.localeCompare(b));
}

/**
 * Extract and normalize a hostname from a URL or plain hostname string.
 *
 * @example normalizeHostname('https://Admin.Example.com/path') → 'admin.example.com'
 */
function normalizeHostname(input: string): string {
  const value = input.trim();
  if (!value) {
    throw new Error('URL or hostname is required.');
  }

  if (value.includes('://')) {
    let uri: URL;
    try {
      uri = new URL(value);
    } catch {
      throw new Error('Invalid URL format.');
    }

    if (!uri.hostname) {
      throw new Error('Invalid URL format.');
    }

    return uri.hostname.toLowerCase();
  }

  const host = value.split('/')[0].split(':')[0];
  if (!host) {
    throw new Error('Invalid URL or hostname.');
  }

  return host.toLowerCase();
}

/**
 * Validate and return a trimmed IP address string.
 * @throws Error if format is not valid IPv4 or IPv6
 */
function parseIpAddress(input: string): string {
  const value = input.trim();
  if (!isValidIp(value)) {
    throw new Error('Invalid IP address format.');
  }
  return value;
}

/** Check if a string is a valid IPv4 or IPv6 address. */
function isValidIp(value: string): boolean {
  return isValidIpv4(value) || isValidIpv6(value);
}

/** Validate dotted-decimal IPv4 (each octet 0–255). */
function isValidIpv4(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) {
    return false;
  }

  return parts.every((part) => {
    if (!/^\d+$/.test(part)) {
      return false;
    }
    const number = Number(part);
    return number >= 0 && number <= 255;
  });
}

/** Basic IPv6 format check (contains colons and hex digits). */
function isValidIpv6(value: string): boolean {
  return /^[\da-f:]+$/i.test(value) && value.includes(':');
}

/**
 * Convert an IP address to the DNS name used for PTR (reverse DNS) lookups.
 *
 * @example toPtrName('8.8.8.8') → '8.8.8.8.in-addr.arpa'
 */
function toPtrName(ipAddress: string): string | null {
  if (isValidIpv4(ipAddress)) {
    return `${ipAddress.split('.').reverse().join('.')}.in-addr.arpa`;
  }

  if (isValidIpv6(ipAddress)) {
    const expanded = expandIpv6(ipAddress);
    return `${expanded.split('').reverse().join('')}.ip6.arpa`;
  }

  return null;
}

/** Expand compressed IPv6 (::) notation to full 32-character hex string. */
function expandIpv6(ipAddress: string): string {
  const [head, tail = ''] = ipAddress.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const missing = 8 - headParts.length - tailParts.length;
  const parts = [...headParts, ...Array(missing).fill('0'), ...tailParts];

  return parts.map((part) => part.padStart(4, '0')).join('');
}
