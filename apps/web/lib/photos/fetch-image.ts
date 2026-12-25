/**
 * Downloads an image from a link someone else chose (the connector's
 * `add_photo`). The server sits on a private network next to other services,
 * so a link must not be able to reach them: only public addresses are
 * connected to. The check runs on the address the socket is about to use, not
 * on a separate lookup before it, so a name that resolves differently the
 * second time gets nowhere, and it runs again for every redirect.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { RESEARCH_USER_AGENT } from '@ancstra/research';
import { PHOTO_ACCEPT } from './constants';

/** More than an upload may carry: nothing here passes through a request body. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;

/** The link can't be used. The message is safe to show: it never says what an address resolved to. */
export class ImageLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageLinkError';
  }
}

const NOT_PUBLIC = 'The link does not lead to a public website.';

const blockedV4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedV4.addSubnet(net, prefix, 'ipv4');

// IPv6 the other way round: only global unicast is public. That leaves out
// loopback, private (fc00::/7), link-local and IPv4 written as IPv6.
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) blockedV6.addSubnet(net, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !blockedV4.check(address, 'ipv4');
  if (version === 6) return publicV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
  return false;
}

export interface FetchImageOptions {
  /** Tests serve images from this machine, which is not a public address. */
  isAllowedAddress?: (address: string) => boolean;
  maxBytes?: number;
  timeoutMs?: number;
}

export async function fetchImage(link: string, options: FetchImageOptions = {}): Promise<Buffer> {
  const { isAllowedAddress = isPublicAddress, maxBytes = MAX_DOWNLOAD_BYTES, timeoutMs = TIMEOUT_MS } = options;
  const signal = AbortSignal.timeout(timeoutMs);
  let url = parseLink(link, isAllowedAddress);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await open(url, isAllowedAddress, signal);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      url = parseLink(res.headers.location, isAllowedAddress, url);
      continue;
    }
    if (status !== 200) {
      res.destroy();
      throw new ImageLinkError(`The site answered ${status} instead of the image.`);
    }
    if (/^text\/html\b/i.test(res.headers['content-type'] ?? '')) {
      res.destroy();
      throw new ImageLinkError('The link opens a web page, not an image. Use the address of the picture itself.');
    }
    return readBody(res, maxBytes, signal);
  }
  throw new ImageLinkError('The link redirects too many times.');
}

function parseLink(link: string, isAllowedAddress: (address: string) => boolean, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(link, base);
  } catch {
    throw new ImageLinkError('That is not a valid link.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ImageLinkError('The link must start with https:// or http://.');
  if (url.username || url.password) throw new ImageLinkError('The link must not contain a user name or password.');
  // An address in place of a name is connected to directly, without the lookup below.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isAllowedAddress(host)) throw new ImageLinkError(NOT_PUBLIC);
  return url;
}

function open(url: URL, isAllowedAddress: (address: string) => boolean, signal: AbortSignal): Promise<http.IncomingMessage> {
  const lookup: LookupFunction = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      if (addresses.length === 0 || !addresses.every((a) => isAllowedAddress(a.address))) {
        return callback(new ImageLinkError(NOT_PUBLIC), '', 0);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      lookup,
      signal,
      // A connection of its own: a pooled one would skip the lookup.
      agent: false,
      headers: { 'User-Agent': RESEARCH_USER_AGENT, Accept: PHOTO_ACCEPT },
    }, resolve);
    request.on('error', (err) => reject(asLinkError(err, signal)));
  });
}

async function readBody(res: http.IncomingMessage, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const tooLarge = () => new ImageLinkError(`The image is larger than ${Math.floor(maxBytes / 1024 / 1024)} MB.`);
  if (Number(res.headers['content-length']) > maxBytes) {
    res.destroy();
    throw tooLarge();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of res as AsyncIterable<Buffer>) {
      size += chunk.length;
      // Leaving the loop closes the connection.
      if (size > maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
  } catch (err) {
    throw asLinkError(err, signal);
  }
  return Buffer.concat(chunks);
}

function asLinkError(err: unknown, signal: AbortSignal): ImageLinkError {
  if (err instanceof ImageLinkError) return err;
  if (signal.aborted) return new ImageLinkError('The site took too long to answer.');
  return new ImageLinkError('The image could not be downloaded.');
}
