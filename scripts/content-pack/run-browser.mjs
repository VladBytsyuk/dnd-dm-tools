import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { audioArgs } from "./tone.mjs";

const chromePath = process.argv[2];
if (!chromePath) throw new Error("Usage: node scripts/content-pack/run-browser.mjs /path/to/chrome");

const scratch = mkdtempSync(join(tmpdir(), "dndpack-browser-"));
const js = join(scratch, "benchmark.js");
const html = join(scratch, "benchmark.html");
const audio = join(scratch, "tone.mp3");

function devTools(browser) {
    let id = 0;
    let input = "";
    const pending = new Map();

    function abort(error) {
        for (const { reject } of pending.values()) reject(error);
        pending.clear();
    }

    browser.on("error", abort);
    browser.stdio[3].on("error", abort);
    browser.on("exit", (code, signal) => abort(new Error(`Chrome quit: ${code ?? signal}`)));
    browser.stdio[4].setEncoding("utf8");
    browser.stdio[4].on("data", chunk => {
        input += chunk;
        let end;
        while ((end = input.indexOf("\0")) !== -1) {
            const { id, result, error } = JSON.parse(input.slice(0, end));
            input = input.slice(end + 1);
            const request = pending.get(id);
            if (!request) continue;
            pending.delete(id);
            if (error) request.reject(new Error(error.message));
            else request.resolve(result);
        }
    });

    return (method, params = {}, sessionId) => {
        const requestId = ++id;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                pending.delete(requestId);
                reject(new Error(`Timed out: ${method}`));
            }, 180_000);
            pending.set(requestId, {
                resolve(result) {
                    clearTimeout(timeout);
                    resolve(result);
                },
                reject(error) {
                    clearTimeout(timeout);
                    reject(error);
                },
            });
            browser.stdio[3].write(JSON.stringify({ id: requestId, method, params, sessionId }) + "\0");
        });
    };
}

async function check(mode, corpus, base64) {
    const browser = spawn(chromePath, [
        "--headless", "--disable-gpu", "--no-first-run", "--disable-background-networking", `--user-data-dir=${join(scratch, "profile")}`,
        "--remote-debugging-pipe", "about:blank",
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    const send = devTools(browser);

    try {
        const { product, userAgent } = await send("Browser.getVersion");
        const { targetId } = await send("Target.createTarget", { url: "about:blank" });
        const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
        if (mode === "mobile-emulation") {
            await send("Emulation.setDeviceMetricsOverride", {
                mobile: true, width: 393, height: 852, deviceScaleFactor: 2,
            }, sessionId);
            await send("Emulation.setTouchEmulationEnabled", { enabled: true }, sessionId);
            const chromium = userAgent.match(/(?:Chrome|Chromium)\/([\d.]+)/)?.[1];
            await send("Emulation.setUserAgentOverride", {
                userAgent: `Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromium} Mobile Safari/537.36`,
            }, sessionId);
        }

        await send("Page.navigate", { url: pathToFileURL(html).href }, sessionId);
        for (let attempt = 0; attempt < 100; attempt++) {
            const { result } = await send("Runtime.evaluate", { expression: 'typeof window.runPackBenchmark === "function"' }, sessionId);
            if (result.value) break;
            if (attempt === 99) throw new Error("Browser benchmark entry point did not load");
            await new Promise(resolve => setTimeout(resolve, 50));
        }

        const { result, exceptionDetails } = await send("Runtime.evaluate", {
            expression: `window.runPackBenchmark(${JSON.stringify(corpus)}, ${JSON.stringify(base64)})`,
            awaitPromise: true,
            returnByValue: true,
        }, sessionId);
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        const { processInfo } = await send("SystemInfo.getProcessInfo");
        const peaks = processInfo.filter(({ type }) => type === "renderer").flatMap(({ id }) => {
            if (process.platform !== "linux") return [];
            try {
                const status = readFileSync(`/proc/${id}/status`, "utf8");
                const peak = /^VmHWM:\s+(\d+) kB$/m.exec(status)?.[1];
                return peak === undefined ? [] : [Number(peak) / 1024];
            } catch (error) {
                if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) return [];
                throw error;
            }
        });
        const rendererRssMiB = peaks.length ? Number(Math.max(...peaks).toFixed(1)) : undefined;
        console.log(JSON.stringify({ mode, browser: product, ...result.value, rendererRssMiB }));
    } finally {
        if (browser.exitCode === null && browser.signalCode === null && browser.pid !== undefined) {
            const exited = once(browser, "exit");
            browser.kill();
            await exited;
        }
    }
}

try {
    await build({ bundle: true, entryPoints: ["scripts/content-pack/browser.ts"], outfile: js, platform: "browser" });
    writeFileSync(html, '<!doctype html><meta charset="utf-8"><script src="benchmark.js"></script>');
    execFileSync("ffmpeg", [...audioArgs, audio], { stdio: "inherit" });
    const base64 = readFileSync(audio).toString("base64");
    for (const corpus of ["book", "campaign", "small-assets"]) {
        for (const mode of ["desktop", "mobile-emulation"]) {
            await check(mode, corpus, corpus === "campaign" ? base64 : "");
        }
    }
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
