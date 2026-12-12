import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

const createTestApp = () => createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});

const NODE_LINK = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&sni=example.com#TestNode';
const clashUrl = (extra = '') =>
    `http://localhost/clash?config=${encodeURIComponent(NODE_LINK)}${extra}`;

describe('GET /clash download', () => {
    it('adds attachment disposition with download=1 and still returns YAML', async () => {
        const app = createTestApp();
        const res = await app.request(clashUrl('&download=1'));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/yaml');
        const disposition = res.headers.get('content-disposition');
        expect(disposition).toContain('attachment');
        expect(disposition).toContain('filename="sublink.yaml"');
        const body = await res.text();
        expect(body).toContain('proxies:');
        expect(body).toContain('TestNode');
    });

    it('accepts download=true', async () => {
        const app = createTestApp();
        const res = await app.request(clashUrl('&download=true'));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-disposition')).toContain('attachment');
    });

    it('omits the disposition header without the download flag', async () => {
        const app = createTestApp();
        const res = await app.request(clashUrl());
        expect(res.status).toBe(200);
        expect(res.headers.get('content-disposition')).toBeNull();
        expect(await res.text()).toContain('proxies:');
    });
});
