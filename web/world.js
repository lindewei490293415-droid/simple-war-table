// World stream UI: login through the product BFF, then render gateway world frames.
const statusEl = document.getElementById('status');
const roleEl = document.getElementById('role');
const frameEl = document.getElementById('frame');
const entitiesEl = document.getElementById('entities');
const keysEl = document.getElementById('keys');
const noticesEl = document.getElementById('notices');
const loginMsg = document.getElementById('loginMsg');
const logEl = document.getElementById('log');
const canvas = document.getElementById('map');
const ctx = canvas.getContext('2d');
const accountInput = document.getElementById('account');
const tokenInput = document.getElementById('token');

const WORLD_SIZE = 4000;
const COLORS = ['#5aa9e6', '#e06c75', '#53c08a', '#d6a45a', '#b07de0', '#6fd3c7'];

const state = {
  session: '',
  roleId: 0,
  frames: 0,
  keyFrames: 0,
  notices: 0,
  entities: 0,
  lastPack: 0,
  lastFrame: 0,
  connected: false,
  error: '',
};

const entities = new Map();
let ws = null;
const messages = [];

function log(text) {
  const line = new Date().toLocaleTimeString() + '  ' + text;
  messages.push(line);
  while (messages.length > 80) messages.shift();
  logEl.textContent = messages.join('\n');
  logEl.scrollTop = logEl.scrollHeight;
}

function setStatus(text, bad) {
  statusEl.textContent = text;
  statusEl.className = 'chip' + (bad ? ' bad' : text === 'READY' ? ' ok' : '');
}

function updateHud() {
  roleEl.textContent = 'role ' + (state.roleId || '—');
  frameEl.textContent = 'pack ' + (state.lastPack || '—') + ' / frame ' + (state.lastFrame || '—');
  entitiesEl.textContent = 'entities ' + (state.entities || entities.size || '—');
  keysEl.textContent = 'keys ' + state.keyFrames;
  noticesEl.textContent = 'notices ' + state.notices;
}

function applyStats(stats) {
  if (!stats) return;
  state.frames = stats.frames || state.frames;
  state.keyFrames = stats.keyFrames || state.keyFrames;
  state.notices = stats.notices || state.notices;
  state.entities = stats.entities || state.entities;
  state.lastPack = stats.lastPack || state.lastPack;
  state.lastFrame = stats.lastFrame || state.lastFrame;
}

function applyFrame(msg) {
  state.frames += 1;
  state.lastPack = msg.pack || state.lastPack;
  state.lastFrame = msg.frame || state.lastFrame;
  if (msg.key) {
    state.keyFrames += 1;
    state.entities = msg.entities || 0;
    entities.clear();
  }
  for (const d of msg.deltas || []) {
    if (d.op === 3) {
      entities.delete(d.i);
    } else {
      entities.set(d.i, d);
    }
  }
  draw();
  updateHud();
}

function draw() {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0b1118';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(70, 95, 120, 0.25)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 8; i++) {
    const x = (w * i) / 8;
    const y = (h * i) / 8;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  for (const d of entities.values()) {
    const x = (d.x / WORLD_SIZE) * w;
    const y = (d.y / WORLD_SIZE) * h;
    const color = COLORS[Math.abs(d.c || 0) % COLORS.length];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, d.bid ? 5 : 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function handleMessage(msg) {
  if (msg.type === 'hello') {
    applyStats(msg.stats);
    log('hello session=' + msg.session + ' role=' + state.roleId);
  } else if (msg.type === 'frame') {
    applyFrame(msg);
  } else if (msg.type === 'notice') {
    state.notices += 1;
    if (msg.notice) log('notice reason=' + msg.notice.reason + ' ' + (msg.notice.detail || ''));
    updateHud();
  } else if (msg.type === 'stream_closed') {
    state.connected = false;
    setStatus('CLOSED', true);
    log('stream closed: ' + (msg.detail || ''));
  }
}

function openStream(session) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host + '/api/world/stream?session=' + encodeURIComponent(session));
  ws.onopen = () => {
    state.connected = true;
    setStatus('READY');
    log('websocket open');
  };
  ws.onmessage = (ev) => {
    try {
      handleMessage(JSON.parse(ev.data));
    } catch (err) {
      log('bad message: ' + err);
    }
  };
  ws.onerror = () => {
    state.error = 'websocket error';
    setStatus('ERROR', true);
    log('websocket error');
  };
  ws.onclose = () => {
    state.connected = false;
    if (state.error === '') setStatus('CLOSED', true);
    log('websocket closed');
  };
}

async function login(account, token) {
  state.error = '';
  setStatus('LOGIN');
  loginMsg.textContent = '';
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account, token }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || ('login HTTP ' + res.status));
    state.session = body.session;
    state.roleId = body.roleId;
    updateHud();
    loginMsg.textContent = '登录成功：' + (body.name || '') + ' role=' + body.roleId;
    log('login ok role=' + body.roleId + ' gate=' + body.gateAddr);
    openStream(body.session);
  } catch (err) {
    state.error = String(err);
    setStatus('ERROR', true);
    loginMsg.textContent = state.error;
    log('login failed: ' + state.error);
  }
}

document.getElementById('login').addEventListener('click', () => {
  login(accountInput.value.trim(), tokenInput.value.trim());
});

window.__world = {
  state,
  entities,
  messages,
  login,
  draw,
  updateHud,
  get socket() {
    return ws;
  },
};

updateHud();
draw();
