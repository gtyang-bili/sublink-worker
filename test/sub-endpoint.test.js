import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';
import { ProxyParser } from '../src/parsers/ProxyParser.js';
import { parseSnell } from '../src/parsers/protocols/snellParser.js';
import { parseAnytls } from '../src/parsers/protocols/anytlsParser.js';
import { convertYamlProxyToObject } from '../src/parsers/convertYamlProxyToObject.js';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { SurgeConfigBuilder } from '../src/builders/SurgeConfigBuilder.js';
import { SingboxConfigBuilder } from '../src/builders/SingboxConfigBuilder.js';
import { proxyToLink, buildSubscriptionLinks } from '../src/builders/helpers/proxyToLink.js';
import { decodeBase64, encodeBase64 } from '../src/utils.js';

const createTestApp = () => createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});

const VLESS_REALITY = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?type=tcp&encryption=none&flow=xtls-rprx-vision&sni=www.example.com&fp=chrome&security=reality&pbk=TESTPUBKEYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd1234&support-x25519mlkem768=true#HK%20Node';
const TROJAN = 'trojan://testpass@example.com:8443?sni=www.example.com#Trojan-Test';
const ANYTLS_REALITY = 'anytls://testpass@example.com:8443?sni=www.example.com&fp=chrome&security=reality&pbk=TESTPUBKEYBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB&sid=ef567890&support-x25519mlkem768=true#AnyTLS-Test';
const SNELL = 'snell://testpsk@example.com:443?version=4&obfs=http&obfs-host=www.example.com#Snell-Test';

describe('GET /sub generic subscription output', () => {
    it('returns base64 link list by default', async () => {
        const app = createTestApp();
        const config = [VLESS_REALITY, TROJAN].join('\n');
        const res = await app.request(`http://localhost/sub?config=${encodeURIComponent(config)}`);
        expect(res.status).toBe(200);
        const decoded = decodeBase64(await res.text());
        const lines = decoded.split('\n');
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain('vless://');
        expect(lines[1]).toContain('trojan://');
    });

    it('returns plain links with plain=1 and keeps format details', async () => {
        const app = createTestApp();
        const config = [VLESS_REALITY, TROJAN, ANYTLS_REALITY, SNELL].join('\n');
        const res = await app.request(`http://localhost/sub?plain=1&config=${encodeURIComponent(config)}`);
        expect(res.status).toBe(200);
        const text = await res.text();
        // Reality + MLKEM params survive, and no "/" before "?"
        expect(text).toContain('security=reality');
        expect(text).toContain('pbk=TESTPUBKEYA');
        expect(text).toContain('support-x25519mlkem768=true');
        expect(text).not.toContain(':443/?');
        expect(text).not.toContain(':8443/?');
        // Trojan/AnyTLS state TLS explicitly (AnyTLS here is Reality-fronted)
        expect(text).toMatch(/trojan:\/\/[^#]*security=tls/);
        expect(text).toMatch(/anytls:\/\/[^#]*security=reality/);
        expect(text).toContain('snell://testpsk@example.com:443?version=4');
    });

    it('converts Clash YAML input to links', async () => {
        const app = createTestApp();
        const config = [
            'proxies:',
            '  - name: YAML Trojan',
            '    type: trojan',
            '    server: example.com',
            '    port: 8443',
            '    password: testpass',
            '    sni: www.example.com'
        ].join('\n');
        const res = await app.request(`http://localhost/sub?plain=1&config=${encodeURIComponent(config)}`);
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text).toContain('trojan://testpass@example.com:8443?');
        expect(text).toContain('security=tls');
    });

    it('reports skipped nodes instead of dropping them silently', async () => {
        const app = createTestApp();
        const config = JSON.stringify({
            outbounds: [
                { type: 'wireguard', tag: 'WG Node', server: 'example.com', server_port: 51820 },
                { type: 'trojan', tag: 'OK Node', server: 'example.com', server_port: 8443, password: 'testpass', tls: { enabled: true, server_name: 'www.example.com' } }
            ]
        });
        const res = await app.request(`http://localhost/sub?plain=1&config=${encodeURIComponent(config)}`);
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text).toContain('# skipped: WG Node (wireguard)');
        expect(text).toContain('trojan://');
        expect(decodeURIComponent(res.headers.get('x-skipped-proxies'))).toContain('WG Node');
    });

    it('rejects missing config', async () => {
        const app = createTestApp();
        const res = await app.request('http://localhost/sub');
        expect(res.status).toBe(400);
    });

    it('resolves /u/:code short links to /sub', async () => {
        const app = createTestApp();
        const shortenRes = await app.request('http://localhost/shorten-v2', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: `http://localhost/sub?config=${encodeURIComponent(TROJAN)}`, shortCode: 'testsub1' })
        });
        expect(shortenRes.status).toBe(200);
        const res = await app.request('http://localhost/u/testsub1', { redirect: 'manual' });
        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toContain('/sub?config=');
    });
});

describe('proxyToLink format details', () => {
    it('brackets IPv6 servers and keeps ws transport', async () => {
        const proxy = await ProxyParser.parse(
            'vless://11111111-2222-3333-4444-555555555555@[2404:3881:115:2007::1]:8443?type=ws&path=%2Fws&host=cdn.example.com&security=tls&sni=cdn.example.com#V6-WS'
        );
        const link = proxyToLink(proxy);
        expect(link).toContain('@[2404:3881:115:2007::1]:8443?');
        expect(link).toContain('type=ws');
        expect(link).toContain('path=%2Fws');
        expect(link).toContain('host=cdn.example.com');
    });

    it('states security=none explicitly for no-TLS ws vless', async () => {
        const proxy = await ProxyParser.parse(
            'vless://11111111-2222-3333-4444-555555555555@47.106.90.6:8446?encryption=none&security=none&type=ws&path=%2Fws#IX-WS'
        );
        const link = proxyToLink(proxy);
        expect(link).toContain('security=none');
        expect(link).toContain('type=ws');
        expect(link).toContain('path=%2Fws');
        expect(link).not.toContain('host=');
    });

    it('emits vmess with a name fragment', async () => {
        const vmessJson = encodeBase64(JSON.stringify({
            v: '2', ps: 'VMess Test', add: 'example.com', port: '443',
            id: '11111111-2222-3333-4444-555555555555', aid: '0', scy: 'auto',
            net: 'ws', type: 'none', host: 'cdn.example.com', path: '/ws', tls: 'tls', sni: 'cdn.example.com'
        }));
        const proxy = await ProxyParser.parse(`vmess://${vmessJson}`);
        const link = proxyToLink(proxy);
        expect(link.startsWith('vmess://')).toBe(true);
        expect(link).toContain('#VMess%20Test');
        const roundTrip = await ProxyParser.parse(link);
        expect(roundTrip.tag).toBe('VMess Test');
        expect(roundTrip.transport.type).toBe('ws');
    });

    it('keeps ss plugin, hy2 obfs and tuic congestion control', async () => {
        const ssUser = encodeBase64('aes-128-gcm:testpass');
        const proxies = await Promise.all([
            ProxyParser.parse(`ss://${ssUser}@example.com:8388?plugin=${encodeURIComponent('obfs-local;obfs=http;obfs-host=www.example.com')}#SS-Test`),
            ProxyParser.parse('hysteria2://testpass@example.com:443?sni=www.example.com&obfs=salamander&obfs-password=obfspass#HY2-Test'),
            ProxyParser.parse('tuic://11111111-2222-3333-4444-555555555555:testpass@example.com:443?sni=www.example.com&congestion_control=bbr#TUIC-Test')
        ]);
        const { links, skipped } = buildSubscriptionLinks(proxies);
        expect(skipped).toHaveLength(0);
        expect(decodeURIComponent(links[0])).toContain('plugin=obfs-local;obfs=http;obfs-host=www.example.com');
        expect(links[1]).toContain('obfs=salamander');
        expect(links[1]).toContain('obfs-password=obfspass');
        expect(links[2]).toContain('congestion_control=bbr');
    });

    it('builds socks5 and http links from YAML nodes', () => {
        const socks = convertYamlProxyToObject({
            name: 'Socks Node', type: 'socks5', server: 'example.com', port: 1080,
            username: 'user', password: 'pass'
        });
        expect(proxyToLink(socks)).toBe('socks5://user:pass@example.com:1080#Socks%20Node');
        const http = convertYamlProxyToObject({
            name: 'HTTP Node', type: 'http', server: 'example.com', port: 8080,
            username: 'user', password: 'pass', tls: true
        });
        expect(proxyToLink(http)).toBe('https://user:pass@example.com:8080#HTTP%20Node');
    });
});

describe('Snell protocol support', () => {
    it('parses snell:// links and registers in ProxyParser', async () => {
        expect(parseSnell(SNELL)).toEqual({
            tag: 'Snell-Test',
            type: 'snell',
            server: 'example.com',
            server_port: 443,
            psk: 'testpsk',
            version: 4,
            obfs_opts: { mode: 'http', host: 'www.example.com' }
        });
        const viaParser = await ProxyParser.parse(SNELL);
        expect(viaParser.type).toBe('snell');
    });

    it('outputs snell in Clash and Surge, skips it in sing-box', async () => {
        const clash = new ClashConfigBuilder(SNELL, [], [], undefined, 'zh-CN', 'test');
        await clash.build();
        const clashConfig = yaml.load(clash.formatConfig());
        const snellProxy = clashConfig.proxies.find(p => p.type === 'snell');
        expect(snellProxy).toMatchObject({
            name: 'Snell-Test',
            server: 'example.com',
            port: 443,
            psk: 'testpsk',
            version: 4,
            'obfs-opts': { mode: 'http', host: 'www.example.com' }
        });

        const surge = new SurgeConfigBuilder(SNELL, [], [], undefined, 'zh-CN', 'test');
        await surge.build();
        expect(surge.formatConfig()).toContain(
            'Snell-Test = snell, example.com, 443, psk=testpsk, version=4, obfs=http, obfs-host=www.example.com'
        );

        const singbox = new SingboxConfigBuilder(SNELL, [], [], undefined, 'zh-CN', 'test');
        await singbox.build();
        expect(singbox.config.outbounds.some(o => o.type === 'snell')).toBe(false);
    });

    it('accepts snell nodes from Clash YAML input', () => {
        const proxy = convertYamlProxyToObject({
            name: 'YAML Snell', type: 'snell', server: 'example.com', port: 443,
            psk: 'testpsk', version: 4, udp: true,
            'obfs-opts': { mode: 'http', host: 'www.example.com' }
        });
        expect(proxy).toMatchObject({
            tag: 'YAML Snell', type: 'snell', psk: 'testpsk', version: 4,
            obfs_opts: { mode: 'http', host: 'www.example.com' }
        });
        expect(proxyToLink(proxy)).toContain('snell://testpsk@example.com:443?version=4');
    });
});

describe('AnyTLS Reality preservation', () => {
    it('parses pbk/sid/mlkem from anytls:// links', () => {
        const proxy = parseAnytls(ANYTLS_REALITY);
        expect(proxy.tls.reality).toEqual({
            enabled: true,
            public_key: 'TESTPUBKEYBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
            short_id: 'ef567890',
            support_x25519mlkem768: true
        });
    });

    it('outputs reality-opts in Clash and round-trips to a link', async () => {
        const clash = new ClashConfigBuilder(ANYTLS_REALITY, [], [], undefined, 'zh-CN', 'test');
        await clash.build();
        const clashConfig = yaml.load(clash.formatConfig());
        const anytlsProxy = clashConfig.proxies.find(p => p.type === 'anytls');
        expect(anytlsProxy['reality-opts']).toMatchObject({
            'public-key': 'TESTPUBKEYBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
            'short-id': 'ef567890',
            'support-x25519mlkem768': true
        });

        const fromYaml = convertYamlProxyToObject({
            name: 'YAML AnyTLS', type: 'anytls', server: 'example.com', port: 8443,
            password: 'testpass', sni: 'www.example.com',
            'reality-opts': {
                'public-key': 'TESTPUBKEYBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
                'short-id': 'ef567890',
                'support-x25519mlkem768': true
            }
        });
        const link = proxyToLink(fromYaml);
        expect(link).toContain('security=reality');
        expect(link).toContain('pbk=TESTPUBKEYB');
        expect(link).toContain('support-x25519mlkem768=true');
    });
});
