import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';
import { generateRules } from '../src/config/ruleGenerators.js';

// Uploaded rule files are order-sensitive (AdBlock first, FCM/YouTube before
// Google). generateRules must not mutate its input: the Clash/Surge routes
// call formatConfig() twice for one request, so an in-place reverse flipped
// the emitted order on the second pass.
const app = createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});
const NODE = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&sni=example.com#TestNode';
const CUSTOM_RULES = [
    { name: 'AdBlock', site: 'category-ads-all', outbound: 'AdBlock' },
    { name: 'FCM', site: 'googlefcm', outbound: 'FCM' },
    { name: 'YouTube', site: 'youtube', outbound: 'YouTube' },
    { name: 'Google', site: 'google', outbound: 'Google' }
];
const url = (format) =>
    `http://localhost/${format}?config=${encodeURIComponent(NODE)}&customRules=${encodeURIComponent(JSON.stringify(CUSTOM_RULES))}&selectedRules=${encodeURIComponent(JSON.stringify(['Non-China']))}`;

describe('custom rule order', () => {
    it('generateRules does not mutate its input and is idempotent', () => {
        const input = CUSTOM_RULES.map((r) => ({ ...r }));
        const first = generateRules(['Non-China'], input).map((r) => r.outbound);
        const second = generateRules(['Non-China'], input).map((r) => r.outbound);
        expect(input.map((r) => r.name)).toEqual(['AdBlock', 'FCM', 'YouTube', 'Google']);
        expect(first.slice(0, 4)).toEqual(['AdBlock', 'FCM', 'YouTube', 'Google']);
        expect(second).toEqual(first);
    });

    it('clash keeps uploaded order', async () => {
        const res = await app.request(url('clash'));
        expect(res.status).toBe(200);
        const config = yaml.load(await res.text());
        const siteRules = config.rules.filter((r) => r.startsWith('RULE-SET,'));
        expect(siteRules.slice(0, 4)).toEqual([
            'RULE-SET,category-ads-all,AdBlock',
            'RULE-SET,googlefcm,FCM',
            'RULE-SET,youtube,YouTube',
            expect.stringContaining('RULE-SET,google,')
        ]);
    });

    it('surge keeps uploaded order', async () => {
        const res = await app.request(url('surge'));
        expect(res.status).toBe(200);
        const lines = (await res.text()).split('\n').filter((l) => l.startsWith('RULE-SET,'));
        expect(lines[0]).toContain('category-ads-all');
        expect(lines[1]).toContain('googlefcm');
        expect(lines[2]).toContain('youtube');
        expect(lines[3]).toContain('geosite/google');
    });

    it('singbox keeps uploaded order', async () => {
        const res = await app.request(url('singbox'));
        expect(res.status).toBe(200);
        const config = JSON.parse(await res.text());
        const sets = config.route.rules.filter((r) => r.rule_set).map((r) => r.rule_set[0]);
        expect(sets.slice(0, 4)).toEqual(['category-ads-all', 'googlefcm', 'youtube', 'google']);
    });
});
