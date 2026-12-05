// Cold start of a body example in headless Chrome on the GPU of the machine, with a fresh profile (no HTTP cache).
// node run.mjs --url <address> --out <file.json> [--heavy] [--holes] [--shots <folder>] [--integrity <page-probe.js>] [--timeout <s>]
import { execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const option = (name) => {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : undefined;
};
const flag = (name) => process.argv.includes(`--${name}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const url = option("url");
const out = option("out");
const shots = option("shots");
const timeoutSeconds = Number(option("timeout") ?? 240);
const probe = readFileSync(join(here, "probe.js"), "utf8")
    .replace("/*HEAVY*/ false", flag("heavy") ? "true" : "false")
    .replace("/*HOLES*/ false", flag("holes") ? "true" : "false")
    .replace("/*VARIANT*/", option("variant") ?? "");

const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(here, "profile-"));
const browser = spawn(
    chrome,
    [
        "--headless=new",
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        "--window-size=1200,860",
        "--force-device-scale-factor=1",
        "--use-angle=d3d11",
        "--ignore-gpu-blocklist",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--no-first-run",
        "about:blank",
    ],
    { stdio: "ignore" },
);
const stop = () => {
    try {
        execSync(`taskkill /PID ${browser.pid} /T /F`, { stdio: "ignore" });
    } catch {
        // Already gone.
    }
};

async function connect() {
    for (let attempt = 0; attempt < 50; attempt++) {
        await sleep(200);
        const version = await fetch(`http://127.0.0.1:${port}/json/version`)
            .then((response) => response.json())
            .catch(() => undefined);
        if (version) return version.webSocketDebuggerUrl;
    }
    throw new Error("The browser did not start.");
}

async function main() {
    const socket = new WebSocket(await connect());
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    let nextId = 1;
    const pending = new Map();
    let onEvent;
    socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data));
        const waiting = pending.get(message.id);
        if (waiting) {
            pending.delete(message.id);
            if (message.error) waiting.reject(new Error(JSON.stringify(message.error)));
            else waiting.resolve(message.result);
        } else onEvent?.(message);
    };
    const send = (method, params = {}, sessionId) =>
        new Promise((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject });
            socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        });

    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: probe }, sessionId);

    const origin = new URL(url).origin;
    const requests = new Map();
    const consoleErrors = [];
    onEvent = (message) => {
        if (message.sessionId !== sessionId) return;
        const p = message.params;
        switch (message.method) {
            case "Network.requestWillBeSent":
                if (!p.request.url.startsWith("http") || p.request.url.startsWith(origin)) return;
                requests.set(p.requestId, { url: p.request.url, ts: p.timestamp, wall: p.wallTime });
                break;
            case "Network.responseReceived": {
                const r = requests.get(p.requestId);
                if (!r) return;
                r.status = p.response.status;
                r.protocol = p.response.protocol;
                r.fromDiskCache = p.response.fromDiskCache;
                r.tsResponse = p.timestamp;
                r.timing = p.response.timing;
                r.reused = p.response.connectionReused;
                break;
            }
            case "Network.loadingFinished": {
                const r = requests.get(p.requestId);
                if (!r) return;
                r.tsEnd = p.timestamp;
                r.bytes = p.encodedDataLength;
                break;
            }
            case "Network.loadingFailed": {
                const r = requests.get(p.requestId);
                if (!r) return;
                r.tsEnd = p.timestamp;
                r.failed = p.errorText;
                r.canceled = p.canceled;
                break;
            }
            case "Runtime.exceptionThrown":
                consoleErrors.push(String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text).slice(0, 300));
                break;
            case "Runtime.consoleAPICalled":
                if (p.type === "error")
                    consoleErrors.push(
                        (p.args ?? [])
                            .map((a) => a.value ?? a.description)
                            .join(" ")
                            .slice(0, 300),
                    );
                break;
        }
    };
    const evaluate = async (expression) => {
        const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 800));
        return result.result.value;
    };
    const capture = async (file) => {
        const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId);
        writeFileSync(file, Buffer.from(data, "base64"));
    };

    if (shots) mkdirSync(shots, { recursive: true });
    const shotTimes = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96];
    const taken = [];
    const navigateWall = Date.now();
    await send("Page.navigate", { url }, sessionId);
    let idleSince;
    let state;
    let installWall;
    for (;;) {
        await sleep(200);
        state = await evaluate("window.__PROBE__ ? window.__PROBE__.state() : { installed: false }").catch(() => ({ installed: false }));
        const elapsed = (Date.now() - navigateWall) / 1000;
        if (state.installed && installWall === undefined) installWall = Date.now();
        if (shots && installWall !== undefined) {
            const since = (Date.now() - installWall) / 1000;
            while (shotTimes.length && since >= shotTimes[0]) {
                const at = shotTimes.shift();
                await capture(join(shots, `t${String(at).padStart(3, "0")}.png`));
                taken.push([at, state.t]);
            }
        }
        const quiet =
            state.installed && state.pending === 0 && !state.work && state.imageryPending === 0 && !state.imageryWork && state.t - state.tLast > 3000;
        if (quiet) {
            idleSince ??= Date.now();
            if (Date.now() - idleSince > 2000) break;
        } else idleSince = undefined;
        if (elapsed > timeoutSeconds) {
            console.error(`Timeout after ${timeoutSeconds} s: ${JSON.stringify(state)}`);
            break;
        }
    }
    const exported = JSON.parse(await evaluate("window.__PROBE__.export()"));
    if (shots) await capture(join(shots, "final.png"));
    let integrity;
    const integrityProbe = option("integrity");
    if (integrityProbe) {
        await evaluate(readFileSync(integrityProbe, "utf8"));
        integrity = await evaluate(`window.__TERRAIN_BENCH__.integrityPass(${option("integrity-path") ?? "{}"}, ${Number(option("integrity-seconds") ?? 1)})`).catch((error) => ({ error: String(error) }));
    }
    const network = [...requests.values()].map((r) => ({
        url: r.url,
        // Page clock, in milliseconds since its time origin.
        start: Math.round((r.wall * 1000 - exported.timeOrigin) * 10) / 10,
        response: r.tsResponse === undefined ? undefined : Math.round((r.wall + (r.tsResponse - r.ts)) * 1e4 - exported.timeOrigin * 10) / 10,
        end: r.tsEnd === undefined ? undefined : Math.round((r.wall + (r.tsEnd - r.ts)) * 1e4 - exported.timeOrigin * 10) / 10,
        status: r.status,
        bytes: r.bytes,
        protocol: r.protocol,
        fromDiskCache: r.fromDiskCache,
        reused: r.reused,
        timing: r.timing,
        failed: r.failed,
        canceled: r.canceled,
    }));
    writeFileSync(out, JSON.stringify({ url, date: new Date().toISOString(), probe: exported, network, consoleErrors, integrity, shots: taken }));
    console.log(
        `${out}: ${exported.frames.length} runtime frames, ${Object.keys(exported.tiles).length} tiles seen, ${network.length} requests, ${exported.final.length} selected, ${consoleErrors.length} console errors`,
    );
    await send("Target.closeTarget", { targetId }).catch(() => undefined);
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        stop();
        await sleep(500);
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        process.exit();
    });
