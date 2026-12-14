import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

// An uploaded sing-box config (e.g. the MyClash full-rules file) ends with
// geosite-cn/geoip-cn -> direct. That rule used to be dropped entirely, so
// domestic traffic (WeChat long.weixin.qq.com) fell through to Fall Back and
// went via proxy. The rule must survive as DIRECT, without a same-named
// proxy group (which loops with Node Select).
const app = createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});
const NODE = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&sni=example.com#TestNode';
const CUSTOM_RULES = JSON.stringify([
    { name: 'Google', site: 'google', outbound: 'Google' },
    { name: 'direct', site: 'cn', ip: 'cn', outbound: 'direct' }
]);
const url = (format) =>
    `http://localhost/${format}?config=${encodeURIComponent(NODE)}&customRules=${encodeURIComponent(CUSTOM_RULES)}`;

describe('custom rule pointing at built-in DIRECT', () => {
    it('clash emits RULE-SET,cn,DIRECT and no DIRECT group', async () => {
        const res = await app.request(url('clash'));
        expect(res.status).toBe(200);
        const body = await res.text();
        expect(body).toContain('RULE-SET,cn,DIRECT');
        expect(body).toContain('RULE-SET,cn-ip,DIRECT,no-resolve');
        expect(body).not.toMatch(/name:\s*DIRECT\b/);
        // Domestic direct must precede the MATCH fallback.
        expect(body.indexOf('RULE-SET,cn,DIRECT')).toBeLessThan(body.indexOf('MATCH,'));
    });

    it('singbox routes cn rule-sets to the DIRECT outbound', async () => {
        const res = await app.request(url('singbox'));
        expect(res.status).toBe(200);
        const config = JSON.parse(await res.text());
        const tags = new Set(config.outbounds.map((o) => o.tag));
        expect(tags.has('DIRECT')).toBe(true);
        const directRules = config.route.rules.filter((r) => r.outbound === 'DIRECT');
        expect(directRules.some((r) => (r.rule_set || []).includes('cn'))).toBe(true);
        expect(directRules.some((r) => (r.rule_set || []).includes('cn-ip'))).toBe(true);
        for (const rule of config.route.rules) {
            if (rule.outbound) expect(tags.has(rule.outbound)).toBe(true);
        }
    });

    it('surge emits cn rules to DIRECT without a DIRECT group', async () => {
        const res = await app.request(url('surge'));
        expect(res.status).toBe(200);
        const body = await res.text();
        expect(body).toMatch(/,DIRECT(\n|$)/);
        expect(body).not.toContain('DIRECT = select');
    });

    it('subconverter emits ruleset=DIRECT without a DIRECT group', async () => {
        const res = await app.request(
            `http://localhost/subconverter?customRules=${encodeURIComponent(CUSTOM_RULES)}`
        );
        expect(res.status).toBe(200);
        const body = await res.text();
        expect(body).toContain('ruleset=DIRECT,[]GEOSITE,cn');
        expect(body).not.toContain('custom_proxy_group=DIRECT');
    });
});
