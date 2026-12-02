#!/usr/bin/env node
// Zero-dependency battle3d check for the WAR TABLE e2e (P0.6).
//
// Launches headless Edge/Chrome over CDP, loads one BFF replay page and asserts:
//   - __b3dReady, zero __b3dErrors / JS exceptions;
//   - scenario / units / frames match the battle just played;
//   - checkRendered() has draw calls and lit pixels (WebGL actually rendered);
//   - seeking to the last frame still renders;
//   - optional mid-battle screenshot for evidence.
//
// Usage:
//   node e2e/battle3d_check.mjs --base http://127.0.0.1:18080 --battle 900031 \
//        --frames 101 --screenshot build/e2e/900031.png
//
// Exit: 0 = PASS, 1 = assertion failure, 2 = no browser (SKIP).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

const argv = process.argv.slice(2);
const arg = (name, def) => {
    const i = argv.indexOf("--" + name);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};

const base = String(arg("base", "http://127.0.0.1:18080")).replace(/\/+$/, "");
const battleId = Number(arg("battle", 0));
const expectFrames = Number(arg("frames", 0));
const expectUnits = Number(arg("units", 6));
const screenshot = arg("screenshot", "");
const readyTimeoutMs = Number(arg("timeout", 60000));

const BROWSERS = [
    process.env.WT_BROWSER,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/microsoft-edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].filter(Boolean);
const browser = BROWSERS.find((p) => existsSync(p));
if (!browser) {
    console.error("[B3D-CHECK] SKIP no Edge/Chrome found (set WT_BROWSER)");
    process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9500 + Math.floor(Math.random() * 300);
const userDir = mkdtempSync(resolve(tmpdir(), "wt-b3d-"));
const problems = [];
const ok = (m) => console.log("  ok  " + m);
const fail = (m) => {
    problems.push(m);
    console.error("  ERR " + m);
};

const pageUrl = `${base}/art/experiments/battle3d/index.html?battle=0&t=${Date.now()}`;
const child = spawn(browser, [
    "--headless=new", "--no-sandbox",
    "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
    `--remote-debugging-port=${port}`,
    "--window-size=1360,860",
    `--user-data-dir=${userDir}`,
    pageUrl,
], { stdio: "ignore", windowsHide: true });

function cleanup(code) {
    try { child.kill(); } catch { /* ignore */ }
    try { rmSync(userDir, { recursive: true, force: true }); } catch { /* ignore */ }
    process.exit(code);
}

let ws = null;
let seq = 0;
const pending = new Map();
const pageErrors = [];
const badResources = [];

function send(method, params = {}) {
    return new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
    });
}

async function evaluate(expression, awaitPromise = false) {
    const r = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise,
    });
    if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.text || JSON.stringify(r.exceptionDetails));
    }
    return r.result ? r.result.value : undefined;
}

async function findTarget() {
    for (let i = 0; i < 80; i++) {
        try {
            const res = await fetch(`http://127.0.0.1:${port}/json/list`);
            const list = await res.json();
            const t = list.find((x) => x.type === "page" && String(x.url).includes("battle3d/index.html"));
            if (t && t.webSocketDebuggerUrl) return t;
        } catch { /* not up yet */ }
        await sleep(250);
    }
    throw new Error("CDP target not available (browser launch failed?)");
}

async function main() {
    const target = await findTarget();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = () => rej(new Error("CDP websocket error"));
    });
    ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.id && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p.rej(new Error(msg.error.message));
            else p.res(msg.result);
            return;
        }
        if (msg.method === "Runtime.exceptionThrown") {
            const d = msg.params.exceptionDetails;
            pageErrors.push("JS 异常: " + (d.text || "") +
                String((d.exception && d.exception.description) || "").slice(0, 200));
        }
        if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
            pageErrors.push("console.error: " + msg.params.entry.text);
        }
        if (msg.method === "Network.responseReceived") {
            const res = msg.params.response || {};
            if (Number(res.status) >= 400) {
                badResources.push(`${res.status} ${res.url}`);
            }
        }
    };
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Network.enable");
    await send("Page.enable");

    let ready = false;
    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
        try {
            ready = (await evaluate("window.__b3dReady === true")) === true;
            if (ready) break;
            const errs = await evaluate("(window.__b3dErrors||[]).join(' ;; ')");
            if (errs) {
                fail("初始化报错：" + errs);
                return;
            }
        } catch { /* page still loading */ }
        await sleep(500);
    }
    if (!ready) {
        fail(`battle3d 未在 ${readyTimeoutMs}ms 内初始化`);
        return;
    }
    ok("页面初始化完成");

    const state = JSON.parse(String(await evaluate("JSON.stringify(window.__b3d.state)") || "{}"));
    if (!state.loaded) fail("回放未载入");
    if (Number(state.units) !== expectUnits) fail(`units=${state.units}，期望 ${expectUnits}`);
    if (expectFrames > 0 && Number(state.frames) !== expectFrames) {
        fail(`frames=${state.frames}，期望 ${expectFrames}`);
    }
    if (battleId > 0 && String(state.scenario || "") !== `go-battle-${battleId}`) {
        fail(`scenario=${state.scenario}，期望 go-battle-${battleId}`);
    }
    if (!problems.length) {
        ok(`battle=${battleId} units=${state.units} frames=${state.frames}`);
    }

    const readyErrs = JSON.parse(String(await evaluate("JSON.stringify(window.__b3dErrors||[])") || "[]"));
    if (readyErrs.length) fail("__b3dErrors: " + readyErrs.join(" ;; "));

    const check = JSON.parse(String(await evaluate("JSON.stringify(window.__b3d.checkRendered())") || "{}"));
    if (!(check.draws > 0)) fail(`checkRendered().draws=${check.draws}`);
    if (!(check.lit > 0)) fail(`checkRendered().lit=${check.lit}`);
    if (!(check.total > 0)) fail(`checkRendered().total=${check.total}`);
    if (check.lit > 0) ok(`渲染 draws=${check.draws} lit=${check.lit}/${check.total}`);

    const frames = Number(state.frames) || 0;
    if (frames > 1) {
        const last = frames - 1;
        await evaluate(`window.__b3d.setFrame(${last})`);
        await sleep(400);
        const tail = JSON.parse(String(await evaluate("JSON.stringify(window.__b3d.checkRendered())") || "{}"));
        const tailState = JSON.parse(String(await evaluate("JSON.stringify(window.__b3d.state)") || "{}"));
        if (Number(tailState.idx) !== last) fail(`末帧 seek idx=${tailState.idx}，期望 ${last}`);
        if (!(tail.lit > 0)) fail(`末帧 lit=${tail.lit}`);
        else ok(`末帧 ${last} 可渲染 lit=${tail.lit}`);
    }

    const realErrors = pageErrors.filter((e) => !/Failed to load resource/.test(e));
    if (realErrors.length) {
        for (const e of realErrors) fail(e);
    } else {
        ok("console/异常为零");
    }
    const realBad = badResources.filter((r) => !/favicon\.ico/.test(r));
    if (realBad.length) {
        fail("资源加载失败: " + realBad.join("; "));
    } else {
        ok("资源加载无 4xx/5xx（favicon 除外）");
    }

    if (!problems.length && screenshot) {
        const mid = Math.max(0, Math.floor(frames * 0.6));
        await evaluate(`window.__b3d.setFrame(${mid})`);
        await sleep(500);
        const shot = await send("Page.captureScreenshot", { format: "png" });
        mkdirSync(dirname(resolve(screenshot)), { recursive: true });
        writeFileSync(resolve(screenshot), Buffer.from(shot.data, "base64"));
        ok(`截图 ${resolve(screenshot)}`);
    }
}

try {
    await main();
} catch (err) {
    fail(String((err && err.message) || err));
} finally {
    if (ws) {
        try { ws.close(); } catch { /* ignore */ }
    }
}

if (problems.length) {
    console.error("[B3D-CHECK] FAIL " + problems.join("; "));
    cleanup(1);
}
console.log("[B3D-CHECK] PASS");
cleanup(0);
