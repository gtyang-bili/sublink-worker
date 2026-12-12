import yaml from 'js-yaml';
import { generateWebPath } from '../utils.js';
import { InvalidPayloadError, MissingDependencyError } from './errors.js';

// Saved YAML documents are user-owned subscription sources, unlike base
// configs which are conversion templates; they are stored verbatim so the
// returned link can be used directly as a Clash subscription or fed back
// into the converter as an input source.
export class YamlStorageService {
    constructor(kv) {
        this.kv = kv;
    }

    ensureKv() {
        if (!this.kv) {
            throw new MissingDependencyError('YAML storage requires a KV store');
        }
        return this.kv;
    }

    async saveYaml(content, name) {
        if (typeof content !== 'string' || !content.trim()) {
            throw new InvalidPayloadError('Missing YAML content');
        }

        let parsed;
        try {
            parsed = yaml.load(content);
        } catch (error) {
            throw new InvalidPayloadError(`Invalid YAML: ${error.message}`);
        }
        // A scalar or empty document parses fine but is never a usable
        // config, so reject it here instead of storing a dead link.
        if (!parsed || typeof parsed !== 'object') {
            throw new InvalidPayloadError('Invalid YAML: expected a mapping or list document');
        }

        const kv = this.ensureKv();
        const id = `yaml_${generateWebPath(8)}`;
        const record = {
            name: typeof name === 'string' && name.trim() ? name.trim() : null,
            content,
            createdAt: new Date().toISOString()
        };
        // No TTL: users keep the link as a long-lived subscription source,
        // so expiring it would silently break their client.
        await kv.put(id, JSON.stringify(record));
        return id;
    }

    async getYaml(id) {
        const kv = this.ensureKv();
        // Accept the bare suffix too, since users may paste only the random
        // part when rebuilding the link by hand.
        const key = id.startsWith('yaml_') ? id : `yaml_${id}`;
        const stored = await kv.get(key);
        if (!stored) return null;
        try {
            return { id: key, ...JSON.parse(stored) };
        } catch {
            throw new InvalidPayloadError('Stored YAML record is not valid JSON');
        }
    }
}
