import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

// Uploaded rule files (e.g. the MyClash full sing-box config) reference
// geosite ids containing `!` such as category-ai-!cn. The custom-rule id
// sanitizer must keep them, or the AI group is generated with no rule
// pointing at it and AI traffic silently falls through to the default.
const app = createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});
const NODE = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&sni=example.com#TestNode';
const CUSTOM_RULES = JSON.stringify([
    { name: 'AI', site: 'category-ai-!cn', outbound: 'AI' },
    { name: 'Evil', site: '../secret', outbound: 'Evil' }
]);
const url = (format) =>
    `http://localhost/${format}?config=${encodeURIComponent(NODE)}&customRules=${encodeURIComponent(CUSTOM_RULES)}&selectedRules=${encodeURIComponent(JSON.stringify(['Non-China']))}`;

describe('custom rule with ! in site id', () => {
    it('clash keeps the AI rule and its provider', async () => {
        const res = await app.request(url('clash'));
        expect(res.status).toBe(200);
        const config = yaml.load(await res.text());
        expect(config.rules.some((r) => r.includes('category-ai-!cn'))).toBe(true);
        expect(config['rule-providers']['category-ai-!cn']).toBeDefined();
        expect(JSON.stringify(config)).not.toContain('../secret');
    });

    it('singbox keeps the AI route rule and rule-set', async () => {
        const res = await app.request(url('singbox'));
        expect(res.status).toBe(200);
        const config = JSON.parse(await res.text());
        expect(config.route.rules.some((r) => (r.rule_set || []).includes('category-ai-!cn'))).toBe(true);
        expect(config.route.rule_set.some((r) => r.tag === 'category-ai-!cn')).toBe(true);
        expect(JSON.stringify(config)).not.toContain('../secret');
    });

    it('surge keeps the AI rule line', async () => {
        const res = await app.request(url('surge'));
        expect(res.status).toBe(200);
        const body = await res.text();
        const ruleLines = body.split('\n').filter((l) => !l.startsWith('#!'));
        expect(ruleLines.some((l) => l.includes('category-ai-!cn'))).toBe(true);
    });
});
