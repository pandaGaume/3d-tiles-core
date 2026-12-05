// A caching proxy in front of a tile service, with a fixed link: every run sees the same network.
// node proxy.mjs --upstream <base URL> --port 8899 --latency 150 --mibps 0.7
// Tiles are the real ones: fetched once from the service, kept on disk, then served from there.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const option = (name, fallback) => {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
};
const upstream = option("upstream").replace(/\/+$/, "");
const port = Number(option("port", "8899"));
const cache = join(dirname(fileURLToPath(import.meta.url)), "tile-cache");
mkdirSync(cache, { recursive: true });

// The link, changed between runs with GET /__link?latency=150&mibps=0.7 (mibps=0: no bandwidth limit).
let latency = Number(option("latency", "150"));
let bytesPerSecond = Number(option("mibps", "0.7")) * 1048576;
// One queue for the whole link: bytes leave in order of arrival of their chunks, at the bandwidth of the link.
let linkFreeAt = 0;
const CHUNK = 16384;
let served = 0;
let misses = 0;

async function body(path) {
    const file = join(cache, createHash("sha1").update(path).digest("hex"));
    if (existsSync(file)) {
        const meta = JSON.parse(readFileSync(`${file}.json`, "utf8"));
        return { ...meta, bytes: meta.status === 200 ? readFileSync(file) : Buffer.alloc(0) };
    }
    misses++;
    const response = await fetch(`${upstream}${path}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const meta = { status: response.status, type: response.headers.get("content-type") ?? "application/octet-stream" };
    if (response.status === 200 || response.status === 404) {
        writeFileSync(file, response.status === 200 ? bytes : Buffer.alloc(0));
        writeFileSync(`${file}.json`, JSON.stringify(meta));
    }
    return { ...meta, bytes };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/__link") {
        if (url.searchParams.has("latency")) latency = Number(url.searchParams.get("latency"));
        if (url.searchParams.has("mibps")) bytesPerSecond = Number(url.searchParams.get("mibps")) * 1048576;
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ latency, mibps: bytesPerSecond / 1048576, served, misses }));
        served = 0;
        misses = 0;
        return;
    }
    try {
        const arrived = Date.now();
        const { status, type, bytes } = await body(url.pathname);
        served++;
        const wait = latency - (Date.now() - arrived);
        if (wait > 0) await sleep(wait);
        response.writeHead(status, {
            "content-type": type,
            "content-length": bytes.length,
            "access-control-allow-origin": "*",
            "cache-control": "no-store",
        });
        if (bytesPerSecond <= 0) {
            response.end(bytes);
            return;
        }
        for (let offset = 0; offset < bytes.length; offset += CHUNK) {
            const chunk = bytes.subarray(offset, offset + CHUNK);
            const start = Math.max(Date.now(), linkFreeAt);
            linkFreeAt = start + (chunk.length / bytesPerSecond) * 1000;
            const delay = linkFreeAt - Date.now();
            if (delay > 0) await sleep(delay);
            if (response.destroyed) return;
            response.write(chunk);
        }
        response.end();
    } catch (error) {
        response.writeHead(502, { "access-control-allow-origin": "*" });
        response.end(String(error));
    }
}).listen(port, "127.0.0.1", () => console.log(`proxy on http://127.0.0.1:${port} -> ${upstream}, latency ${latency} ms, ${bytesPerSecond / 1048576} MiB/s`));
