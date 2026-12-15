#!/usr/bin/env node
// Zero-dependency war-table (P1.3) browser check over CDP.
//
// Launches headless Edge/Chrome, loads the BFF war table page and asserts:
//   - __wt.ready, zero JS exceptions / console errors;
//   - world stream connected, entities classified (army/city/npc/garrison);
//   - canvas actually rendered (readPixels probe lit > 0);
//   - scripted loop: select army -> march to the stage -> arrive -> engage
//     panel appears -> engage -> result + battle3d iframe -> claim (idempotent).
//
// Usage:
//   node e2e/table_check.mjs --base http://127.0.0.1:18080 \
//        --stage-x 2600 --stage-y 2000 --screenshot build/e2e/table.png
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
const stageX = Number(arg("stage-x", 2600));
const stageY = Number(arg("stage-y", 2000));
const screenshot = arg("screenshot", "");
const jsonOut = arg("json-out", "");
// UTF-8 log copy for callers whose console decoding is unreliable (e.g. WinPS 5.1
// piping node stdout: multi-byte chars can split across read chunks).
const logPath = arg("log", "");
const timeoutMs = Number(arg("timeout", 90000));
// D2 auto screenshot hook: capture at stage timestamps into this dir.
const shotsDir = arg("shots-dir", "");
// Debug overlay/hotkeys are part of the D2 gate; --no-debug loads player mode.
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
    console.error("[WT-TABLE] SKIP no Edge/Chrome found (set WT_BROWSER)");
    process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9800 + Math.floor(Math.random() * 300);
const userDir = mkdtempSync(resolve(tmpdir(), "wt-table-"));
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
    "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
    `--remote-debugging-port=${port}`,
    "--window-size=1360,860",
    `--user-data-dir=${userDir}`,
    `${base}/table.html${DEBUG_UI ? "?debug=1&t=" : "?t="}${Date.now()}`,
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

async function dispatchKey(code) {
    await evaluate(
        `window.dispatchEvent(new KeyboardEvent("keydown", { code: ${JSON.stringify(code)}, key: ${JSON.stringify(code)}, bubbles: true, cancelable: true }))`,
    );
}

const shots = [];
async function captureStage(name) {
    if (!shotsDir) return;
    const shot = await send("Page.captureScreenshot", { format: "png" });
    const file = resolve(shotsDir, `${String(shots.length + 1).padStart(2, "0")}-${name}.png`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    const at = await evaluate(
        `(window.__wt.timings && window.__wt.timings.stages && window.__wt.timings.stages[${JSON.stringify(name)}]) ?? null`,
    );
    shots.push({ name, file, at });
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
            const t = list.find((x) => x.type === "page" && String(x.url).includes("/table.html"));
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

    await waitFor("window.__wt && window.__wt.ready === true", "战争桌初始化", 30000);
    ok("页面初始化完成（__wt.ready）");
    if (DEBUG_UI) {
        await waitFor(
            `(() => {
              const el = document.querySelector('[data-ui="wt.debug"]');
              if (!el || el.hidden) return false;
              const t = el.textContent;
              return /FPS/.test(t) && /entities/.test(t) && /L1/.test(t) && /timings/.test(t) && /errors/.test(t);
            })()`,
            "调试覆盖层（FPS/帧时/实体/L1/耗时/错误）",
            15000,
        );
        ok("调试覆盖层已渲染");
    }

    // 登录 + 世界流 + 实体分类
    await waitFor(
        "window.__wt.state.roleId > 0 && window.__wt.state.connected === true",
        "BFF 登录 + world 流连接",
    );
    ok("登录 + world 流已连接");
    await waitFor(
        "window.__wt.state.frames > 0",
        "world 流收到帧",
    );
    await waitFor(
        `(() => { const m = window.__wt.meshes; let a=0,c=0,n=0,g=0;
          for (const [, r] of m) { if (r.cls === 'army') a++; else if (r.cls === 'city') c++;
            else if (r.cls === 'npc') n++; else if (r.cls === 'garrison') g++; }
          return a >= 1 && c >= 1 && n >= 1 && g >= 1; })()`,
        "实体分类（army/city/npc/garrison）",
    );
    const counts = await evaluate(
        `(() => { const m = window.__wt.meshes; const o = {army:0,city:0,npc:0,garrison:0,other:0,total:0};
          for (const [, r] of m) { o[r.cls] = (o[r.cls]||0)+1; o.total++; } return JSON.stringify(o); })()`,
    );
    ok("实体分类 " + counts);

    // canvas 非空
    const probe = await evaluate("window.__wt.probe()");
    if (!(probe && probe.lit > 0)) fail(`canvas 探针 lit=${probe && probe.lit}`);
    else ok(`canvas 非空 lit=${probe.lit}/${probe.total} size=${probe.size.join("x")}`);

    // L1 世界名牌（docs/18 S4 / G3）：world 流 → view-model → runtime/l1 渲染器
    await waitFor(
        `window.__wt.worldVm && window.__wt.worldVm.labels.some(l => l.kind === 'name' && l.textKey === 'wt.world.name.army')`,
        "L1 世界 view-model 出现军团名牌",
        30000,
    );
    await waitFor(
        `window.__wt.l1 && window.__wt.l1.stats().names > 0 && window.__wt.l1.stats().glyphs > 0`,
        "L1 渲染器绘制世界名牌",
        15000,
    );
    const l1Stats = await evaluate("JSON.stringify(window.__wt.l1.stats())");
    ok("L1 世界名牌已绘制 " + l1Stats);
    await captureStage("ready");

    const armyLabelsExpr = `(() => {
      const vm = window.__wt.worldVm;
      const list = (vm ? vm.labels : []).filter(l => l.kind === "name" && l.textKey === "wt.world.name.army");
      return JSON.stringify(list.map(l => ({ id: l.id, index: l.ref.index, generation: l.ref.generation, x: l.x, y: l.y, state: l.state })));
    })()`;

    // 行军链路：先等军团空闲（可能仍在上一段行军），再选中 → 下令 → marching → 到达
    await waitFor(
        `window.__wt.state.army && window.__wt.state.army.status === 'idle'`,
        "军团空闲",
        60000,
    );
    await evaluate("window.__wt.selectArmy(true)");
    // B3：音效层不引入资产，但每次玩家动作都要经过它；headless 未解锁 AudioContext
    // 也应记录播放意图（不报错、不阻塞）。
    await waitFor(
        "window.__wt.audio && window.__wt.audio.stats().played > 0",
        "音效层已触发",
        10000,
    );
    const audioStats = await evaluate("JSON.stringify(window.__wt.audio.stats())");
    ok("音效层已触发 " + audioStats);

    // G3：先走到中转点（worldsim 跨 run 不自动回 home，先离开据点保证下一段确有位移），
    // 再走回据点；名牌 id 跨两段行军稳定、位置跟随到达点。
    const wpX = Math.max(0, stageX - 600);
    const wpY = Math.min(4000, stageY + 400);
    await evaluate(`window.__wt.orderMarch(${wpX}, ${wpY})`);
    await waitFor(
        `window.__wt.state.army && window.__wt.state.army.status === 'idle'
         && Math.abs(window.__wt.state.army.pos.x - ${wpX}) <= 1
         && Math.abs(window.__wt.state.army.pos.y - ${wpY}) <= 1`,
        "军团到达中转点",
    );
    await waitFor(
        `(() => {
          const a = window.__wt.state.army;
          const vm = window.__wt.worldVm;
          if (!a || !a.pos || !vm) return false;
          return vm.labels.some(l => l.kind === "name" && l.textKey === "wt.world.name.army"
            && Math.abs(l.x - a.pos.x) <= 2 && Math.abs(l.y - a.pos.y) <= 2);
        })()`,
        "军团名牌跟随中转点",
        30000,
    );
    const armyBefore = JSON.parse(await evaluate(armyLabelsExpr));
    if (!armyBefore.length) {
        fail("军团名牌缺失（worldVm 无 wt.world.name.army 标签）");
    } else {
        for (const l of armyBefore) {
            if (!/^w:\d+:\d+#name$/.test(l.id)) fail(`军团名牌 id 非法: ${l.id}`);
        }
        ok(`军团名牌存在：${armyBefore.map((l) => l.id).join(", ")}`);
    }

    await evaluate(`window.__wt.orderMarch(${stageX}, ${stageY})`);
    await waitFor(
        `window.__wt.state.army && window.__wt.state.army.status === 'marching'`,
        "军团进入 marching",
        15000,
    );
    ok("军团行军中（marching）");
    await waitFor("window.__wt.fx && window.__wt.fx.path === true", "行军路径已显示", 10000);
    ok("行军路径已显示");
    await waitFor(
        `window.__wt.state.army && window.__wt.state.army.status === 'idle'
         && Math.abs(window.__wt.state.army.pos.x - ${stageX}) <= 1
         && Math.abs(window.__wt.state.army.pos.y - ${stageY}) <= 1`,
        "军团到达据点",
    );
    ok(`军团到达 (${stageX},${stageY})`);
    await waitFor(
        "window.__wt.fx && window.__wt.fx.bursts > 0",
        "到达演出已触发",
        10000,
    );
    ok("到达演出已触发 " + (await evaluate("JSON.stringify(window.__wt.fx)")));
    await captureStage("march_arrived");

    if (DEBUG_UI) {
        await dispatchKey("F1");
        await waitFor(
            "window.__wt.debugState && window.__wt.debugState.entityDebug === true && window.__wt.debugState.entityDebugSprites > 0",
            "F1 实体/标签调试",
            10000,
        );
        const sprites = await evaluate("window.__wt.debugState.entityDebugSprites");
        await dispatchKey("F1");
        await waitFor("window.__wt.debugState && window.__wt.debugState.entityDebug === false", "F1 关闭实体调试标签", 10000);
        ok(`F1 实体/标签调试切换正常（sprites=${sprites}）`);

        const reloads0 = await evaluate("window.__wt.paramsMeta.reloads");
        await dispatchKey("F5");
        await waitFor(
            `window.__wt.debugState && window.__wt.debugState.lastHotkey === "F5"
             && window.__wt.paramsMeta.reloads > ${Number(reloads0)} && !window.__wt.paramsMeta.error`,
            "F5 热重载参数",
            10000,
        );
        ok(`F5 参数热重载 reloads=${await evaluate("window.__wt.paramsMeta.reloads")}`);
    }

    // G3：军团名牌跟随到达位置（gateway world 流 1s reload，需等待 view-model 追上）
    await waitFor(
        `(() => {
          const a = window.__wt.state.army;
          const vm = window.__wt.worldVm;
          if (!a || !a.pos || !vm) return false;
          return vm.labels.some(l => l.kind === "name" && l.textKey === "wt.world.name.army"
            && Math.abs(l.x - a.pos.x) <= 2 && Math.abs(l.y - a.pos.y) <= 2);
        })()`,
        "军团名牌跟随到达位置",
        30000,
    );
    const armyAfter = JSON.parse(await evaluate(armyLabelsExpr));
    const afterById = new Map(armyAfter.map((l) => [l.id, l]));
    const missing = armyBefore.filter((l) => !afterById.has(l.id));
    const moved = armyBefore.filter((l) => {
        const a = afterById.get(l.id);
        return a && (a.x !== l.x || a.y !== l.y);
    });
    if (missing.length) {
        fail(`军团名牌 id 在行军前后不稳定：缺 ${missing.map((l) => l.id).join(", ")}`);
    } else if (!moved.length) {
        fail("军团名牌位置未随行军更新");
    } else {
        ok(`军团名牌 id 稳定（${armyBefore.length} 个）且位置已更新（${moved.length} 个，state=${armyAfter.map((l) => l.state).join("/")}）`);
    }

    // 布阵面板 + 开战（锚点用契约的 data-ui，不再依赖产品页手写的 id）
    await waitFor("!document.querySelector('[data-ui=\"hud.engage\"]').hidden", "布阵面板出现");
    ok("布阵面板出现（到达据点）");
    await evaluate(
        `window.__wt.engage().catch(() => {})`,
    );
    await waitFor(
        "!document.querySelector('[data-ui=\"hud.result\"]').hidden && document.querySelector('[data-ui=\"hud.result.battle\"]').textContent !== '—'",
        "开战返回战报",
        120000,
    );
    const verdict = await evaluate("document.querySelector('[data-ui=\"hud.result.verdict\"]').textContent");
    const grade = await evaluate("window.__wt.state.report?.grade || ''");
    const battleId = await evaluate("document.querySelector('[data-ui=\"hud.result.battle\"]').textContent");
    const frames = await evaluate("document.querySelector('[data-ui=\"hud.result.frames\"]').textContent");
    const units = await evaluate("document.querySelector('[data-ui=\"hud.result.units\"]').textContent");
    const alive = await evaluate("document.querySelector('[data-ui=\"hud.result.alive\"]').textContent");
    const iframeSrc = await evaluate("document.querySelector('[data-ui=\"hud.replay.stage\"]').getAttribute('src') || ''");
    ok(`开战 battle=${battleId} verdict=${verdict} frames=${frames} iframe=${iframeSrc ? "已嵌入" : "无"}`);
    if (!verdict.includes("评级")) fail(`战报缺少评级：${verdict}`);
    if (!iframeSrc.includes("/art/experiments/battle3d/index.html")) {
        const replayError = await evaluate("window.__wt.state.replayError || ''");
        fail(`battle3d iframe 未嵌入（replay_error=${replayError || "无"} src=${iframeSrc || "空"}）`);
    }
    await captureStage("report");
    if (DEBUG_UI) {
        await waitFor(
            "(() => { const f = document.querySelector('[data-ui=\"hud.replay.stage\"]'); const w = f && f.contentWindow; return !!(w && w.__b3dReady); })()",
            "battle3d 回放就绪",
            30000,
        );
        await evaluate(`(() => {
          const w = document.querySelector('[data-ui="hud.replay.stage"]').contentWindow;
          const s = window.__wt.debugSnapshot().replay;
          w.__b3d.setFrame(Math.min(5, (s && s.frames ? s.frames : 6) - 1));
        })()`);
        await dispatchKey("F2");
        await waitFor("window.__wt.debugState && window.__wt.debugState.replayMode === 'slow'", "F2 回放慢速", 10000);
        await sleep(150);
        const slowState = JSON.parse(await evaluate("JSON.stringify(window.__wt.debugSnapshot().replay)"));
        if (!slowState || slowState.speed !== 0.5) fail(`F2 慢速未生效 speed=${slowState && slowState.speed}`);
        else ok(`F2 回放慢速 0.5×（idx=${slowState.idx}/${slowState.frames}）`);
        await dispatchKey("F2");
        await waitFor("window.__wt.debugState && window.__wt.debugState.replayMode === 'step'", "F2 回放单帧", 10000);
        const stepState = JSON.parse(await evaluate("JSON.stringify(window.__wt.debugSnapshot().replay)"));
        if (!stepState || stepState.playing !== false) fail(`F2 单帧未暂停 playing=${stepState && stepState.playing}`);
        else if (!(stepState.idx >= slowState.idx)) fail(`F2 单帧未前进 idx=${stepState.idx} < ${slowState.idx}`);
        else ok(`F2 单帧步进（idx=${stepState.idx}/${stepState.frames}）`);
        await dispatchKey("F2");
        await waitFor("window.__wt.debugState && window.__wt.debugState.replayMode === 'normal'", "F2 回放恢复正常", 10000);
        ok("F2 回放控制 slow→step→normal 切换正常");
    }

    // B4：跳过回放不影响结果/领奖；跳过 after 播放器已嵌入（上面已断言 src）。
    await evaluate("document.querySelector('[data-ui=\"hud.replay.skip\"]').click()");
    await waitFor(
        "window.__wt.state.replaySkipped === true && document.querySelector('[data-ui=\"hud.replay.stage\"]').hidden",
        "跳过回放",
        10000,
    );
    ok("跳过回放（iframe 已收起）");

    // 领奖（幂等）；失败时带上 claimMsg/lastError，区分服务端错误与 UI 问题。
    await evaluate("window.__wt.claim().catch(() => {})");
    let claimed = false;
    const claimDeadline = Date.now() + 30000;
    while (Date.now() < claimDeadline) {
        if (await evaluate("window.__wt.state.claimed === true")) { claimed = true; break; }
        await sleep(500);
    }
    const claimMsg = await evaluate("document.querySelector('[data-ui=\"hud.result.msg\"]').textContent");
    if (!claimed) {
        const lastError = await evaluate("window.__wt.state.lastError || ''");
        fail(`领奖未完成 claimMsg="${claimMsg}" lastError="${lastError}"`);
        throw new Error("claim failed");
    }
    ok("领奖 " + claimMsg);
    await waitFor("window.__wt.fx && window.__wt.fx.toasts > 0", "领奖飘字已触发", 10000);
    ok("领奖飘字已触发 " + (await evaluate("JSON.stringify(window.__wt.fx)")));
    await captureStage("claim_done");

    if (DEBUG_UI) {
        const timings = JSON.parse(await evaluate("JSON.stringify(window.__wt.timings)"));
        const requiredStages = [
            "page_start", "params_loaded", "ready", "login_done", "world_connected", "first_frame",
            "march_ordered", "march_arrived", "engage_ordered", "report", "claim_ordered", "claim_done",
        ];
        for (const name of requiredStages) {
            if (!(name in (timings.stages || {}))) fail(`阶段时间戳缺失：${name}`);
        }
        ok(`阶段耗时 total=${timings.elapsedMs}ms wait=${timings.waitMs}ms action=${timings.actionMs}ms ratio=${timings.waitRatio} stages=${Object.keys(timings.stages || {}).join(",")}`);
        if (!(timings.elapsedMs > 0 && timings.elapsedMs <= 180000)) fail(`首场耗时超出 0..180000ms：${timings.elapsedMs}`);
        if (!(timings.waits && timings.waits.battleMs > 0)) fail(`battle 等待未记录：${JSON.stringify(timings.waits)}`);
        if (!(timings.waits && timings.waits.marchMs > 0)) fail(`march 等待未记录：${JSON.stringify(timings.waits)}`);
        if (!(timings.waitMs > 0 && timings.actionMs >= 0 && timings.waitRatio >= 0 && timings.waitRatio <= 1)) {
            fail(`等待占比非法 wait=${timings.waitMs} action=${timings.actionMs} ratio=${timings.waitRatio}`);
        }

        // F6 重置档案：用独立 role 验证，避免影响主流程 profile。
        await evaluate("window.__wt.debugRole = 26046");
        await dispatchKey("F6");
        await waitFor(
            `window.__wt.debugState && window.__wt.debugState.lastHotkey === "F6" && window.__wt.debugState.lastResetRole === 26046`,
            "F6 重置档案",
            15000,
        );
        const profRes = await fetch(`${base}/api/profile?role=26046`);
        const prof = await profRes.json();
        if (!prof.ok || Number(prof.profile && prof.profile.gold) !== 0) {
            fail(`F6 档案未重置 role=26046 gold=${prof.profile && prof.profile.gold}`);
        } else {
            ok("F6 重置档案（role=26046 gold=0）");
        }

        // F4 一键进军最近未攻破据点（worldsim 权威位置，走真实行军）。
        await waitFor("window.__wt.state.army && window.__wt.state.army.status === 'idle'", "领奖后军团空闲", 30000);
        await dispatchKey("F4");
        await waitFor(
            `!!(window.__wt.debugState && window.__wt.debugState.lastHotkey === "F4"
             && window.__wt.debugState.lastMarch && window.__wt.debugState.lastMarch.stage)`,
            "F4 传送军团到据点",
            10000,
        );
        const march = JSON.parse(await evaluate("JSON.stringify(window.__wt.debugState.lastMarch)"));
        ok(`F4 一键进军据点 stage=${march.stage} (${march.x},${march.y})`);
    }

    const realErrors = pageErrors.filter((e) => !/Failed to load resource/.test(e));
    if (realErrors.length) {
        for (const e of realErrors) fail(e);
    } else {
        ok("console/异常为零");
    }
    // 轮询类接口（/api/army、/api/army/events）允许瞬时 5xx：BFF→campaign 目前是同步单通道
    // （P1.5 才换正式 API），开战等待期间并发查询会被挡住；前端每 1.4s 重试且已容错。
    // 只放过 5xx + GET 轮询，4xx 与其它 5xx 仍然判红；放过时把次数列进报告，不静默。
    const isTransientPoll = (r) => {
        const m = /^(\d{3}) (\S+)$/.exec(r);
        if (!m) return false;
        return Number(m[1]) >= 500 && /\/api\/(army|army\/events)\?/.test(m[2]);
    };
    const transient = badResources.filter(isTransientPoll);
    const realBad = badResources.filter((r) => !/favicon\.ico/.test(r) && !isTransientPoll(r));
    if (realBad.length) {
        fail("资源加载失败: " + realBad.join("; "));
    } else if (transient.length) {
        ok(`资源加载无 4xx/5xx（瞬时 5xx ${transient.length} 次：${transient.join("; ")}）`);
    } else {
        ok("资源加载无 4xx/5xx（favicon 除外）");
    }

    if (!problems.length && screenshot) {
        const shot = await send("Page.captureScreenshot", { format: "png" });
        mkdirSync(dirname(resolve(screenshot)), { recursive: true });
        writeFileSync(resolve(screenshot), Buffer.from(shot.data, "base64"));
        ok(`截图 ${resolve(screenshot)}`);
    }

    if (DEBUG_UI) {
        // F3 跳到结算测试态（纯客户端 synthetic 战报，不落账）；放在最终截图之后，
        // 避免覆盖真实战报的验收截图。
        await dispatchKey("F3");
        await waitFor(
            `window.__wt.state.report && window.__wt.state.report.synthetic === true
             && !document.querySelector('[data-ui="hud.result"]').hidden`,
            "F3 跳到结算测试态",
            10000,
        );
        const v3 = await evaluate("document.querySelector('[data-ui=\"hud.result.verdict\"]').textContent");
        if (!v3.includes("评级")) fail(`F3 结算测试态缺评级：${v3}`);
        else ok("F3 跳到结算测试态（synthetic，不落账）");
    }

    if (jsonOut) {
        const summary = {
            battleId: Number(battleId),
            verdict: verdict,
            frames: Number(frames),
            units: Number(units),
            alive: Number(alive),
            lit: Number(probe.lit),
            counts: JSON.parse(String(counts)),
            claim: claimMsg,
            screenshot: screenshot || "",
            world: {
                armyLabels: armyBefore.length,
                moved: moved.length,
                l1: JSON.parse(String(l1Stats)),
            },
            audio: JSON.parse(String(audioStats)),
            fx: JSON.parse(String(await evaluate("JSON.stringify(window.__wt.fx || {})"))),
            grade: grade,
            timings: DEBUG_UI ? JSON.parse(String(await evaluate("JSON.stringify(window.__wt.timings)"))) : null,
            shots: shots.map((s) => s.file),
            debug: DEBUG_UI,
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
    logLines.push("[WT-TABLE] FAIL " + problems.join("; "));
    console.error("[WT-TABLE] FAIL " + problems.join("; "));
    cleanup(1);
}
say("[WT-TABLE] PASS");
cleanup(0);
