import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchImage, isPublicAddress } from '@/lib/photos/fetch-image';

/** A real server on this machine; `allowLocal` stands in for "that address is public". */
const allowLocal = { isAllowedAddress: (a: string) => a === '127.0.0.1' };
const hits: string[] = [];
let origin = '';
const server = http.createServer((req, res) => {
  hits.push(req.url!);
  switch (req.url) {
    case '/image': return void res.writeHead(200, { 'content-type': 'image/jpeg' }).end('bytes');
    case '/page': return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<html>');
    case '/moved': return void res.writeHead(302, { location: '/image' }).end();
    case '/loop': return void res.writeHead(302, { location: '/loop' }).end();
    case '/inside': return void res.writeHead(302, { location: 'http://127.0.0.2/image' }).end();
    case '/file': return void res.writeHead(302, { location: 'file:///etc/passwd' }).end();
    case '/declared-big': return void res.writeHead(200, { 'content-length': '5000' }).end(Buffer.alloc(5000));
    case '/big': res.writeHead(200); for (let i = 0; i < 5; i++) res.write(Buffer.alloc(1000)); return void res.end();
    case '/silent': return;
    case '/stalls': return void res.writeHead(200).write('some');
    default: return void res.writeHead(404).end();
  }
});
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001::1', '2001:db8::1', '2002:7f00:1::1',
    '', 'localhost', '127.1',
  ])('refuses %s', (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(['8.8.8.8', '100.128.0.1', '172.32.0.1', '193.0.0.1', '2606:4700::1111', '2a00:1450:4001::1'])('allows %s', (address) =>
    expect(isPublicAddress(address)).toBe(true));
});

describe('fetchImage', () => {
  it('returns the bytes, following a redirect', async () => {
    expect((await fetchImage(`${origin}/image`, allowLocal)).toString()).toBe('bytes');
    expect((await fetchImage(`${origin}/moved`, allowLocal)).toString()).toBe('bytes');
  });

  it('never connects to an address that is not public, however it is written', async () => {
    const { port } = new URL(origin);
    const before = hits.length;
    for (const host of ['127.0.0.1', 'localhost', '127.1', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]']) {
      await expect(fetchImage(`http://${host}:${port}/image`), host).rejects.toThrow('does not lead to a public website');
    }
    expect(hits.length).toBe(before);
  });

  it('checks every redirect the same way', async () => {
    await expect(fetchImage(`${origin}/inside`, allowLocal)).rejects.toThrow('does not lead to a public website');
    await expect(fetchImage(`${origin}/file`, allowLocal)).rejects.toThrow('must start with https://');
    await expect(fetchImage(`${origin}/loop`, allowLocal)).rejects.toThrow('redirects too many times');
  });

  it.each([
    ['nonsense', 'not a valid link'],
    ['ftp://example.org/a.jpg', 'must start with https://'],
    ['https://user:secret@example.org/a.jpg', 'user name or password'],
  ])('refuses the link %s', async (link, message) => {
    await expect(fetchImage(link)).rejects.toThrow(message);
  });

  it('says what went wrong on the site', async () => {
    await expect(fetchImage(`${origin}/page`, allowLocal)).rejects.toThrow('opens a web page, not an image');
    await expect(fetchImage(`${origin}/none`, allowLocal)).rejects.toThrow('answered 404');
    await expect(fetchImage('http://127.0.0.1:1/image', allowLocal)).rejects.toThrow('could not be downloaded');
  });

  it('stops at the size limit, whether or not the size was declared', async () => {
    await expect(fetchImage(`${origin}/declared-big`, { ...allowLocal, maxBytes: 4000 })).rejects.toThrow('larger than');
    await expect(fetchImage(`${origin}/big`, { ...allowLocal, maxBytes: 4000 })).rejects.toThrow('larger than');
    expect(await fetchImage(`${origin}/big`, { ...allowLocal, maxBytes: 5000 })).toHaveLength(5000);
  });

  it.each(['/silent', '/stalls'])('gives up when the site takes too long (%s)', async (path) => {
    await expect(fetchImage(origin + path, { ...allowLocal, timeoutMs: 200 })).rejects.toThrow('took too long');
  });
});
