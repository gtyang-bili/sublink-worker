import { encodeBase64 } from '../../utils.js';

// Reverse of the protocol parsers: IR proxy -> share link, for the generic
// (base64) subscription format. Format details matter because strict client
// parsers silently drop nodes over them: no "/" before "?", Trojan/AnyTLS
// must state security explicitly, IPv6 hosts need brackets.

const enc = (value) => encodeURIComponent(String(value ?? ''));

function hostForLink(server) {
    const host = String(server ?? '');
    return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function buildLink(scheme, userinfo, proxy, params) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
            query.set(key, String(value));
        }
    });
    const queryString = query.toString();
    const authority = `${userinfo ? `${userinfo}@` : ''}${hostForLink(proxy.server)}:${proxy.server_port}`;
    return `${scheme}://${authority}${queryString ? `?${queryString}` : ''}#${enc(proxy.tag)}`;
}

function transportParams(proxy) {
    const transport = proxy.transport;
    if (!transport?.type || transport.type === 'tcp') return {};
    const params = { type: transport.type };
    if (transport.path) params.path = transport.path;
    const host = transport.headers?.host ?? transport.headers?.Host;
    if (host) params.host = Array.isArray(host) ? host.join(',') : host;
    if (transport.type === 'grpc' && transport.service_name) {
        params.serviceName = transport.service_name;
    }
    if (transport.type === 'xhttp' && transport.mode) {
        params.mode = transport.mode;
    }
    return params;
}

function realityParams(tls) {
    if (!tls?.reality?.enabled || !tls.reality.public_key) return null;
    return {
        security: 'reality',
        pbk: tls.reality.public_key,
        sid: tls.reality.short_id,
        // Default on so regenerated links keep MLKEM support; explicit false wins.
        ...(tls.reality.support_x25519mlkem768 !== false
            ? { 'support-x25519mlkem768': 'true' }
            : {})
    };
}

function alpnParam(proxy) {
    const alpn = proxy.tls?.alpn ?? proxy.alpn;
    if (!alpn) return undefined;
    return Array.isArray(alpn) ? alpn.join(',') : String(alpn);
}

function ssPluginParam(proxy) {
    if (!proxy.plugin) return undefined;
    const opts = proxy.plugin_opts || {};
    if (proxy.plugin === 'obfs') {
        // SIP003 spelling, because that is what ss:// parsers expect; the IR
        // stores Clash's name/opts shape.
        const parts = ['obfs-local', `obfs=${opts.mode || 'http'}`];
        if (opts.host) parts.push(`obfs-host=${opts.host}`);
        return parts.join(';');
    }
    const parts = [proxy.plugin];
    Object.entries(opts).forEach(([key, value]) => {
        if (value === undefined || value === null) return;
        parts.push(value === true ? key : `${key}=${value}`);
    });
    return parts.join(';');
}

function vmessLink(proxy) {
    const transport = proxy.transport;
    const net = transport?.type || proxy.network || 'tcp';
    const hostHeader = transport?.headers?.host ?? transport?.headers?.Host;
    const config = {
        v: '2',
        ps: proxy.tag,
        add: proxy.server,
        port: String(proxy.server_port),
        id: proxy.uuid,
        aid: String(proxy.alter_id ?? 0),
        scy: proxy.security || 'auto',
        net,
        type: 'none',
        host: '',
        path: '',
        tls: '',
        sni: ''
    };
    if (net === 'ws') {
        config.path = transport.path || '/';
        config.host = Array.isArray(hostHeader) ? hostHeader[0] : (hostHeader || '');
    } else if (net === 'grpc') {
        config.path = transport.service_name || '';
    } else if (net === 'http' || net === 'h2') {
        config.path = Array.isArray(transport.path) ? transport.path[0] : (transport.path || '/');
        const host = transport.host ?? hostHeader;
        config.host = Array.isArray(host) ? host.join(',') : (host || '');
    }
    if (proxy.tls?.enabled) {
        config.tls = 'tls';
        config.sni = proxy.tls.server_name || config.host || '';
        if (proxy.tls.utls?.fingerprint) config.fp = proxy.tls.utls.fingerprint;
        const alpn = alpnParam(proxy);
        if (alpn) config.alpn = alpn;
    }
    return `vmess://${encodeBase64(JSON.stringify(config))}#${enc(proxy.tag)}`;
}

const LINK_BUILDERS = {
    shadowsocks: (proxy) => buildLink(
        'ss',
        encodeBase64(`${proxy.method}:${proxy.password}`)
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
        proxy,
        { plugin: ssPluginParam(proxy) }
    ),
    vmess: vmessLink,
    vless: (proxy) => buildLink('vless', enc(proxy.uuid), proxy, {
        ...transportParams(proxy),
        encryption: proxy.encryption || 'none',
        flow: proxy.flow,
        // State plain transport explicitly: strict parsers drop bare
        // no-TLS WS nodes when security is absent instead of defaulting.
        ...(realityParams(proxy.tls) ?? { security: proxy.tls?.enabled ? 'tls' : 'none' }),
        sni: proxy.tls?.server_name,
        fp: proxy.tls?.utls?.fingerprint,
        alpn: alpnParam(proxy),
        allowInsecure: proxy.tls?.insecure ? '1' : undefined
    }),
    trojan: (proxy) => buildLink('trojan', enc(proxy.password), proxy, {
        ...transportParams(proxy),
        // Some parsers default Trojan to plain TCP when security is absent.
        ...(realityParams(proxy.tls) ?? { security: 'tls' }),
        sni: proxy.tls?.server_name,
        fp: proxy.tls?.utls?.fingerprint,
        alpn: alpnParam(proxy),
        allowInsecure: proxy.tls?.insecure ? '1' : undefined,
        flow: proxy.flow
    }),
    anytls: (proxy) => buildLink('anytls', enc(proxy.password), proxy, {
        ...(realityParams(proxy.tls) ?? { security: 'tls' }),
        sni: proxy.tls?.server_name,
        fp: proxy.tls?.utls?.fingerprint,
        alpn: alpnParam(proxy),
        insecure: proxy.tls?.insecure ? '1' : undefined,
        'idle-session-check-interval': proxy['idle-session-check-interval'] ?? proxy.idle_session_check_interval,
        'idle-session-timeout': proxy['idle-session-timeout'] ?? proxy.idle_session_timeout,
        'min-idle-session': proxy['min-idle-session'] ?? proxy.min_idle_session
    }),
    hysteria2: (proxy) => buildLink('hysteria2', enc(proxy.password), proxy, {
        sni: proxy.tls?.server_name,
        insecure: proxy.tls?.insecure ? '1' : undefined,
        alpn: alpnParam(proxy),
        obfs: proxy.obfs?.type,
        'obfs-password': proxy.obfs?.password,
        mport: proxy.ports
    }),
    tuic: (proxy) => buildLink(
        'tuic',
        `${enc(proxy.uuid)}:${enc(proxy.password)}`,
        proxy,
        {
            sni: proxy.tls?.server_name,
            alpn: alpnParam(proxy),
            congestion_control: proxy.congestion_control,
            udp_relay_mode: proxy.udp_relay_mode,
            allowInsecure: proxy.tls?.insecure ? '1' : undefined
        }
    ),
    snell: (proxy) => buildLink('snell', enc(proxy.psk), proxy, {
        version: proxy.version ?? 4,
        obfs: proxy.obfs_opts?.mode,
        'obfs-host': proxy.obfs_opts?.host,
        udp: proxy.udp ? 'true' : undefined
    }),
    socks: (proxy) => buildLink(
        'socks5',
        proxy.username ? `${enc(proxy.username)}${proxy.password ? `:${enc(proxy.password)}` : ''}` : '',
        proxy,
        {}
    ),
    http: (proxy) => buildLink(
        proxy.tls?.enabled ? 'https' : 'http',
        proxy.username ? `${enc(proxy.username)}${proxy.password ? `:${enc(proxy.password)}` : ''}` : '',
        proxy,
        {}
    )
};

export function proxyToLink(proxy) {
    if (!proxy?.server || !proxy?.server_port) return null;
    const builder = LINK_BUILDERS[String(proxy.type || '').toLowerCase()];
    if (!builder) return null;
    try {
        return builder(proxy);
    } catch (_) {
        return null;
    }
}

// Skipped nodes are reported, never silently dropped: a subscription that
// quietly loses nodes is indistinguishable from a broken server.
export function buildSubscriptionLinks(proxies) {
    const links = [];
    const skipped = [];
    (proxies || []).forEach(proxy => {
        const link = proxyToLink(proxy);
        if (link) {
            links.push(link);
        } else {
            skipped.push({ tag: proxy?.tag || '(unnamed)', type: proxy?.type || 'unknown' });
        }
    });
    return { links, skipped };
}
