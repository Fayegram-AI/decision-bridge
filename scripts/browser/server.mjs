import { once } from 'node:events';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { endpoint, nativeResult } from './consumer/fixture.mjs';

/** Serve only the production bundle and the synthetic extraction endpoint. */
export async function serveBundle(dist) {
    const assets = new Map();
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
    for (const name of readdirSync(dist, { recursive: true })) {
        const path = join(dist, name);
        if (statSync(path).isFile()) assets.set('/' + name.split(sep).join('/'), {
            type: types[extname(name)] ?? 'application/octet-stream', bytes: readFileSync(path),
        });
    }
    let requests = 0;
    const server = createServer((request, response) => {
        const { pathname: path, searchParams } = new URL(request.url, 'http://localhost');
        if (request.method === 'POST' && path === endpoint) {
            requests++;
            request.resume();
            if (searchParams.has('redirect')) {
                response.writeHead(307, { location: endpoint });
                response.end();
                return;
            }
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ success: true, result: nativeResult }));
            return;
        }
        const asset = assets.get(path === '/' ? '/index.html' : path);
        if (request.method === 'GET' && asset) {
            response.writeHead(200, { 'content-type': asset.type });
            response.end(asset.bytes);
        } else {
            response.writeHead(404);
            response.end();
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
        origin: 'http://127.0.0.1:' + server.address().port,
        requests: () => requests,
        async close() {
            const closed = new Promise(resolve => server.close(resolve));
            server.closeAllConnections();
            await closed;
        },
    };
}
