import { parseBool, parseMaybeNumber } from '../../utils.js';

function decodeComponent(value) {
    try {
        return decodeURIComponent(value);
    } catch (_) {
        return value;
    }
}

// Snell has no official URI scheme; this follows the shape other converters
// emit (snell://psk@host:port?version=4&obfs=http&obfs-host=...#name) so links
// round-trip through /sub instead of being dropped on import.
export function parseSnell(url) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol.toLowerCase() !== 'snell:') {
        return undefined;
    }

    const server = parsedUrl.hostname.startsWith('[') && parsedUrl.hostname.endsWith(']')
        ? parsedUrl.hostname.slice(1, -1)
        : parsedUrl.hostname;
    const port = parsedUrl.port ? parseInt(parsedUrl.port) : 443;
    const psk = decodeComponent(parsedUrl.username);
    const fragment = decodeComponent(parsedUrl.hash.slice(1));
    const defaultTagServer = server.includes(':') ? `[${server}]` : server;
    const params = parsedUrl.searchParams;

    const version = parseMaybeNumber(params.get('version')) ?? 4;
    const obfsMode = params.get('obfs');
    const obfsHost = params.get('obfs-host') || params.get('host');
    const udp = parseBool(params.get('udp'));

    return {
        tag: fragment || `Snell ${defaultTagServer}:${port}`,
        type: 'snell',
        server,
        server_port: port,
        psk,
        version,
        ...(obfsMode ? { obfs_opts: { mode: obfsMode, ...(obfsHost ? { host: obfsHost } : {}) } } : {}),
        ...(udp !== undefined ? { udp } : {})
    };
}
