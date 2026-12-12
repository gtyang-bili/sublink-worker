import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

const createTestApp = () => createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});

const SAMPLE_YAML = `proxies:
  - name: HK Node
    type: vless
    server: example.com
    port: 443
    uuid: 11111111-2222-3333-4444-555555555555
proxy-groups:
  - name: Proxy
    type: select
    proxies:
      - HK Node
rules:
  - MATCH,Proxy
`;

const postYaml = (app, body) => app.request('http://localhost/yaml', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
});

describe('POST /yaml + GET /yaml/:id', () => {
    it('saves YAML and returns the original text verbatim', async () => {
        const app = createTestApp();
        const res = await postYaml(app, { content: SAMPLE_YAML, name: 'my-config' });
        expect(res.status).toBe(200);
        const { id, url } = await res.json();
        expect(id).toMatch(/^yaml_.{8}$/);
        expect(url).toBe(`http://localhost/yaml/${id}`);

        const getRes = await app.request(url);
        expect(getRes.status).toBe(200);
        expect(getRes.headers.get('content-type')).toContain('text/yaml');
        expect(await getRes.text()).toBe(SAMPLE_YAML);
    });

    it('accepts a list document and a missing name', async () => {
        const app = createTestApp();
        const res = await postYaml(app, { content: '- name: a\n  type: ss\n' });
        expect(res.status).toBe(200);
        const { url } = await res.json();
        const getRes = await app.request(url);
        expect(await getRes.text()).toBe('- name: a\n  type: ss\n');
    });

    it('rejects invalid YAML with 400', async () => {
        const app = createTestApp();
        const res = await postYaml(app, { content: 'proxies: [unclosed\n  - bad: :' });
        expect(res.status).toBe(400);
        expect(await res.text()).toContain('Invalid YAML');
    });

    it('rejects empty and scalar content with 400', async () => {
        const app = createTestApp();
        expect((await postYaml(app, { content: '   ' })).status).toBe(400);
        expect((await postYaml(app, {})).status).toBe(400);
        expect((await postYaml(app, { content: 'just a string' })).status).toBe(400);
    });

    it('returns 404 for an unknown id', async () => {
        const app = createTestApp();
        const res = await app.request('http://localhost/yaml/yaml_notfound');
        expect(res.status).toBe(404);
    });

    it('adds a download header with the saved name', async () => {
        const app = createTestApp();
        const { url } = await (await postYaml(app, { content: SAMPLE_YAML, name: 'my-config' })).json();
        const res = await app.request(`${url}?download=1`);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-disposition')).toContain('attachment');
        expect(res.headers.get('content-disposition')).toContain('my-config.yaml');
    });

    it('falls back to the id as download filename without a name', async () => {
        const app = createTestApp();
        const { id, url } = await (await postYaml(app, { content: SAMPLE_YAML })).json();
        const res = await app.request(`${url}?download=1`);
        expect(res.headers.get('content-disposition')).toContain(`${id}.yaml`);
    });
});
