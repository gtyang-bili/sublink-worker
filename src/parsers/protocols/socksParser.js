function decodeComponent(value) {
    try {
        return decodeURIComponent(value);
    } catch (_) {
        return value;
    }
}

// Only socks5:// gets a parser: http:// is already claimed by subscription
// fetching, so HTTP proxy nodes can only arrive via YAML/sing-box input.
export function parseSocks(url) {
    const parsedUrl = new URL(url);
    const protocol = parsedUrl.protocol.toLowerCase();
    if (protocol !== 'socks5:' && protocol !== 'socks:') {
        return undefined;
    }

    const server = parsedUrl.hostname.startsWith('[') && parsedUrl.hostname.endsWith(']')
        ? parsedUrl.hostname.slice(1, -1)
        : parsedUrl.hostname;
    const port = parsedUrl.port ? parseInt(parsedUrl.port) : 1080;
    const fragment = decodeComponent(parsedUrl.hash.slice(1));
    const defaultTagServer = server.includes(':') ? `[${server}]` : server;

    return {
        tag: fragment || `SOCKS5 ${defaultTagServer}:${port}`,
        type: 'socks',
        server,
        server_port: port,
        ...(parsedUrl.username ? { username: decodeComponent(parsedUrl.username) } : {}),
        ...(parsedUrl.password ? { password: decodeComponent(parsedUrl.password) } : {})
    };
}
