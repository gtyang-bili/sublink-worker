import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

// Uploaded rule files (e.g. a sing-box config) name groups Google/Microsoft/etc.,
// which collide with built-in outboundNames translations. The generated group
// must carry the translated name the route rules point at, in every format.
const app = createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});
const NODE = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&sni=example.com#TestNode';
const CUSTOM_RULES = JSON.stringify([
    { name: 'Google', site: 'google', outbound: 'Google' },
    { name: 'Telegram', site: 'telegram', outbound: 'Telegram' }
]);
const url = (format) =>
    `http://localhost/${format}?config=${encodeURIComponent(NODE)}&customRules=${encodeURIComponent(CUSTOM_RULES)}`;

describe('custom rule named like a built-in outbound', () => {
    it('singbox route rules point at existing outbounds', async () => {
        const res = await app.request(url('singbox'));
        expect(res.status).toBe(200);
        const config = JSON.parse(await res.text());
        const tags = new Set(config.outbounds.map((o) => o.tag));
        for (const rule of config.route.rules) {
            if (rule.outbound) expect(tags.has(rule.outbound)).toBe(true);
        }
        expect(tags.has('🔍 谷歌服务')).toBe(true);
        expect(tags.has('📲 电报消息')).toBe(true);
    });

    it('surge rules point at existing proxy groups', async () => {
        const res = await app.request(url('surge'));
        expect(res.status).toBe(200);
        const body = await res.text();
        expect(body).toContain('🔍 谷歌服务 = select');
        expect(body).toContain('📲 电报消息 = select');
    });
});
