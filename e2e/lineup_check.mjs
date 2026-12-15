#!/usr/bin/env node
// Zero-dependency lineup (P0.5) browser check over CDP.
//
// Loads the BFF lineup page and asserts the real chain:
//   profile -> start battle -> result (frames/units) -> battle3d iframe -> claim.
//
// Usage:
//   node e2e/lineup_check.mjs --base http://127.0.0.1:18080 \
//        --screenshot build/e2e/lineup.png
//   node e2e/lineup_check.mjs --measure      # 额外采 battle3d + HUD 同屏帧成本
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
const screenshot = arg("screenshot", "");
const jsonOut = arg("json-out", "");
const logPath = arg("log", "");
const timeoutMs = Number(arg("timeout", 120000));
const MEASURE = argv.includes("--measure");
const DEBUG_UI = !argv.includes("--no-debug");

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
    console.error("[WT-LINEUP] SKIP no Edge/Chrome found (set WT_BROWSER)");
    process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9800 + Math.floor(Math.random() * 300);
const userDir = mkdtempSync(resolve(tmpdir(), "wt-lineup-"));
const problems = [];
const logLines = [];
const say = (line) => {
    logLines.push(line);
    console.log(line);
};
const ok = (m) => say("  ok  " + m);
const fail = (m) => {
    problems.push(m);
    const line = "  ERR " + m;
    logLines.push(line);
    console.error(line);
};

const child = spawn(browser, [
    "--headless=new", "--no-sandbox",
    `--remote-debugging-port=${port}`,
    "--window-size=1360,860",
    `--user-data-dir=${userDir}`,
    `${base}/lineup.html${DEBUG_UI ? "?debug=1&t=" : "?t="}${Date.now()}`,
], { stdio: "ignore", windowsHide: true });

function cleanup(code) {
    if (logPath) {
        try {
            mkdirSync(dirname(resolve(logPath)), { recursive: true });
            writeFileSync(resolve(logPath), logLines.join("\n") + "\n", "utf8");
        } catch { /* ignore */ }
    }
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

async function evaluate(expression) {
    const r = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
    });
    if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.text || JSON.stringify(r.exceptionDetails));
    }
    return r.result ? r.result.value : undefined;
}

async function waitFor(expr, what, timeout = timeoutMs) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        try {
            if ((await evaluate(expr)) === true) return;
        } catch { /* page still loading */ }
        await sleep(500);
    }
    fail(`${what} 未在 ${timeout}ms 内满足（${expr}）`);
    throw new Error("wait failed: " + what);
}

async function findTarget() {
    for (let i = 0; i < 80; i++) {
        try {
            const res = await fetch(`http://127.0.0.1:${port}/json/list`);
            const list = await res.json();
            const t = list.find((x) => x.type === "page" && String(x.url).includes("/lineup.html"));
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

    // 静态结构与 profile（锚点用契约的 data-ui，不再依赖产品页手写的 id）
    await waitFor("document.querySelectorAll('[data-ui=\"lineup.board\"] button[data-cell]').length === 81", "9x9 棋盘 81 格");
    ok("棋盘 81 格");
    await waitFor("document.querySelectorAll('[data-ui=\"lineup.roster\"] button[data-hero]').length === 3", "3 张英雄卡");
    ok("英雄卡 3 张");
    await waitFor("document.querySelector('[data-ui=\"lineup.profile.gold\"]').textContent !== '—'", "档案加载（/api/profile）", 30000);
    ok("档案加载 " + (await evaluate("document.querySelector('[data-ui=\"lineup.profile.role\"]').textContent")));
    if (DEBUG_UI) {
        await waitFor(
            `(() => {
              const el = document.querySelector('[data-ui="wt.debug"]');
              if (!el || el.hidden) return false;
              return /timings/.test(el.textContent) && /params/.test(el.textContent) && /errors/.test(el.textContent);
            })()`,
            "布阵页调试覆盖层",
            10000,
        );
        ok("布阵页调试覆盖层已渲染");
    }

    // 开战（默认 3 个单位已上阵）
    await waitFor("document.querySelector('[data-ui=\"lineup.engage.start\"]') && !document.querySelector('[data-ui=\"lineup.engage.start\"]').disabled", "开战按钮可用", 15000);
    await evaluate("document.querySelector('[data-ui=\"lineup.engage.start\"]').click()");
    ok("点击开战");
    await waitFor(
        "window.__lineup && window.__lineup.audio && window.__lineup.audio.stats().played > 0",
        "音效层已触发",
        10000,
    );
    ok("音效层已触发 " + (await evaluate("JSON.stringify(window.__lineup.audio.stats())")));
    await waitFor(
        "!document.querySelector('[data-ui=\"lineup.result\"]').hidden && document.querySelector('[data-ui=\"lineup.result.verdict\"]').textContent !== '—'",
        "开战返回战报",
        120000,
    );

    const verdict = await evaluate("document.querySelector('[data-ui=\"lineup.result.verdict\"]').textContent");
    const battle = await evaluate("document.querySelector('[data-ui=\"lineup.result.battle\"]').textContent");
    const frames = Number(await evaluate("document.querySelector('[data-ui=\"lineup.result.frames\"]').textContent"));
    const units = Number(await evaluate("document.querySelector('[data-ui=\"lineup.result.units\"]').textContent"));
    const alive = Number(await evaluate("document.querySelector('[data-ui=\"lineup.result.alive\"]').textContent"));
    const reward = await evaluate("document.querySelector('[data-ui=\"lineup.result.reward\"]').textContent");
    ok(`${battle} verdict=${verdict} frames=${frames} units=${units} alive=${alive} reward=${reward}`);
    if (!verdict.includes("评级")) fail(`战报缺少评级：${verdict}`);
    if (!(frames > 0)) fail(`frames=${frames}`);
    if (units !== 6) fail(`units=${units}（期望 6）`);
    if (!/(?:battle|战报)\s*\d+/.test(battle)) fail(`battleId 缺失：${battle}`);

    await waitFor(
        "(() => { const s = document.querySelector('[data-ui=\"lineup.replay.stage\"]').getAttribute('src') || ''; return s.includes('/art/experiments/battle3d/index.html'); })()",
        "battle3d 回放嵌入",
        15000,
    );
    ok("battle3d iframe 已嵌入");

    // 领奖（幂等）
    await evaluate("document.querySelector('[data-ui=\"lineup.result.claim\"]').click()");
    await waitFor("document.querySelector('[data-ui=\"lineup.result.claim\"]').textContent === '已领取'", "领奖完成", 30000);
    const claimMsg = await evaluate("document.querySelector('[data-ui=\"lineup.result.claimMsg\"]').textContent");
    if (!claimMsg || /失败/.test(claimMsg)) fail(`claimMsg="${claimMsg}"`);
    ok("领奖 " + claimMsg);

    const timings = DEBUG_UI ? JSON.parse(await evaluate("JSON.stringify(window.__lineup.timings)")) : null;
    if (timings) {
        for (const name of ["page_start", "params_loaded", "ready", "profile_loaded", "report", "claim_done"]) {
            if (!(name in (timings.stages || {}))) fail(`布阵页阶段时间戳缺失：${name}`);
        }
        ok(`布阵页阶段耗时 total=${timings.elapsedMs}ms wait=${timings.waitMs}ms battle=${timings.waits.battleMs}ms claim=${timings.waits.claimMs}ms`);
        if (!(timings.elapsedMs > 0 && timings.elapsedMs <= 180000)) fail(`布阵页耗时超阈值：${timings.elapsedMs}`);
        if (!(timings.waits && timings.waits.battleMs > 0)) fail(`布阵页 battle 等待未记录：${JSON.stringify(timings.waits)}`);
    }

    const realErrors = pageErrors.filter((e) => !/Failed to load resource/.test(e));
    if (realErrors.length) for (const e of realErrors) fail(e);
    else ok("console/异常为零");
    const realBad = badResources.filter((r) => !/favicon\.ico/.test(r));
    if (realBad.length) fail("资源加载失败: " + realBad.join("; "));
    else ok("资源加载无 4xx/5xx（favicon 除外）");

    // 同屏整帧：battle3d 播放期间，用父页面 rAF 采帧；播放结束即停
    let frame = null;
    if (MEASURE) {
        await waitFor(
            "(() => { const w = document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow; return !!(w && w.__b3dReady); })()",
            "battle3d 就绪",
            30000,
        );
        const hasPlay = await evaluate("!!document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow.document.getElementById('play')");
        if (!hasPlay) fail("battle3d 缺 #play，无法重播");
        else {
            await evaluate("document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow.__b3d.setFrame(0)");
            await evaluate("document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow.document.getElementById('play').click()");
            ok("battle3d 从 frame 0 播放");
        }
        await waitFor(
            "(() => { const w = document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow; return !!(w && w.__b3d && w.__b3d.runtime.playing); })()",
            "battle3d 播放中",
            15000,
        );
        ok("battle3d 播放中，开始同屏采样");
        const deltas = await evaluate(`new Promise((resolve) => {
            const w = document.querySelector('[data-ui="lineup.replay.stage"]').contentWindow;
            const d = [];
            let last = performance.now();
            function tick(now) {
                d.push(now - last);
                last = now;
                if (!w.__b3d || !w.__b3d.runtime.playing || d.length >= 360) resolve(d);
                else requestAnimationFrame(tick);
            }
            requestAnimationFrame(tick);
        })`);
        if (!Array.isArray(deltas) || deltas.length < 20) {
            fail(`同屏采样帧不足：${Array.isArray(deltas) ? deltas.length : 0}`);
        } else {
            const samples = deltas.slice(10).sort((a, b) => a - b);
            const pct = (p) => samples[Math.min(samples.length - 1, Math.max(0, Math.ceil(samples.length * p) - 1))];
            const median = Number(pct(0.5).toFixed(2));
            const p95 = Number(pct(0.95).toFixed(2));
            const fps = Number((1000 / median).toFixed(1));
            const dropped = samples.filter((d) => d > 20).length;
            const state = JSON.parse(String(await evaluate("JSON.stringify(document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow.__b3d.state)")));
            const check = JSON.parse(String(await evaluate("JSON.stringify(document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow.__b3d.checkRendered())")));
            const errs = JSON.parse(String(await evaluate("JSON.stringify(document.querySelector('[data-ui=\"lineup.replay.stage\"]').contentWindow.__b3dErrors || [])")));
            const renderer = await evaluate(`(() => {
                const w = document.querySelector('[data-ui="lineup.replay.stage"]').contentWindow;
                const c = w.document.querySelector("canvas");
                const gl = c && (c.getContext("webgl2") || c.getContext("webgl"));
                const e = gl && gl.getExtension("WEBGL_debug_renderer_info");
                return e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : "unknown";
            })()`);
            frame = {
                fps,
                medianMs: median,
                p95Ms: p95,
                dropped,
                samples: samples.length,
                renderer,
                hardware: !/swiftshader|software|llvmpipe/i.test(renderer),
                idx: state.idx,
                totalFrames: state.frames,
                draws: check.draws,
                lit: check.lit,
            };
            ok(`同屏 ${fps}fps · p95 ${p95}ms · dropped ${dropped} · idx ${state.idx}/${state.frames} · ${renderer}`);
            if (!frame.hardware) fail(`软件渲染：${renderer}`);
            if (fps < 58) fail(`同屏 fps ${fps} < 58`);
            if (p95 > 20) fail(`同屏 frame p95 ${p95} > 20ms`);
            if (errs.length) fail(`battle3d 错误：${errs.join("; ")}`);
            if (!(check.draws > 0)) fail(`battle3d checkRendered().draws=${check.draws}`);
        }
    }

    if (!problems.length && screenshot) {
        const shot = await send("Page.captureScreenshot", { format: "png" });
        mkdirSync(dirname(resolve(screenshot)), { recursive: true });
        writeFileSync(resolve(screenshot), Buffer.from(shot.data, "base64"));
        ok(`截图 ${resolve(screenshot)}`);
    }

    if (jsonOut) {
        const summary = {
            battleId: Number(String(battle).replace(/\D+/g, "")),
            verdict,
            frames,
            units,
            alive,
            reward,
            claim: claimMsg,
            frame,
            timings,
            debug: DEBUG_UI,
            screenshot: screenshot || "",
            ok: problems.length === 0,
        };
        mkdirSync(dirname(resolve(jsonOut)), { recursive: true });
        writeFileSync(resolve(jsonOut), JSON.stringify(summary, null, 2) + "\n");
        ok(`摘要 ${resolve(jsonOut)}`);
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
    logLines.push("[WT-LINEUP] FAIL " + problems.join("; "));
    console.error("[WT-LINEUP] FAIL " + problems.join("; "));
    cleanup(1);
}
say("[WT-LINEUP] PASS");
cleanup(0);
