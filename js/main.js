// 星射击 · 主界面逻辑
// 四页路由（主页/武器库/战绩/设置）+ 滑动过渡；设置持久化与桌面版同
// schema（射击.py DEFAULT_SETTINGS / load_settings 的夹取规则逐一对应）；
// 成长规则移植 growth.py 的 LEVEL_XP 表（生成器导出，两版同源）。
import { DATA } from './data.js';
import { TrainingGame } from './training.js';
import { HomeScene } from './home_scene.js';

const LS_SETTINGS = 'starshooter.settings.v1';
const LS_NICKNAME = 'starshooter.nickname';
const LS_PROFILE = 'starshooter.profile.v1';
const LS_SCORES = 'starshooter.scores.v1';

// ---------------------------------------------------------------- 设置
// 夹取范围与桌面 load_settings() 一致。
const CLAMPS = {
  window_width: [800, 3840],
  window_height: [600, 2160],
  sensitivity: [5, 200],
};
const CROSS_STYLES = ['cross', 'dot', 't', 'thick'];
// 等级解锁：XP 的出口（Lv 由 DATA.growth.levelXp 计算）
const WEAPON_UNLOCK = { ak: 1, usp: 1, knife: 1, awm: 3, deagle: 5 };
const CROSS_UNLOCK = { cross: 1, dot: 2, t: 4, thick: 6 };
const STAGE_UNLOCKS = [
  { level: 6, value: 'ice', label: '展台主题 · 冰蓝光' },
  { level: 10, value: 'emerald', label: '展台主题 · 翡翠光' },
];
const UNLOCKS = [
  { level: 2, label: '准星样式 · 圆点' },
  { level: 3, label: '武器解锁 · AWM 狙击枪' },
  { level: 4, label: '准星样式 · T 形' },
  { level: 5, label: '武器解锁 · 沙漠之鹰' },
  { level: 6, label: '准星样式 · 粗十字 + 展台主题 · 冰蓝光' },
  { level: 10, label: '展台主题 · 翡翠光' },
];
const LOADOUT_KEY = 'starshooter.loadout.v1';
const CROSS_CN = { cross: '十字', dot: '圆点', t: 'T 形', thick: '粗十字' };
const QUALITIES = ['low', 'medium', 'high'];
const QUALITY_CN = { low: '低', medium: '中', high: '高' };

function loadSettings() {
  const s = { ...DATA.settingsDefaults, keymap: {} };
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS_SETTINGS)) || {}; }
  catch { /* 损坏时按缺省 */ }
  for (const key of ['window_width', 'window_height', 'sensitivity',
                     'volume', 'volume_sfx', 'volume_ui']) {
    const v = saved[key];
    if (typeof v === 'number' && Number.isFinite(v)) s[key] = v;
  }
  s.fullscreen = !!saved.fullscreen;
  s.killcam = !!saved.killcam;
  s.tutorial_done = !!saved.tutorial_done;
  if (CROSS_STYLES.includes(saved.crosshair)) s.crosshair = saved.crosshair;
  if (QUALITIES.includes(saved.quality)) s.quality = saved.quality;
  if (typeof saved.resolution === 'string') s.resolution = saved.resolution;
  if (saved.skin) s.skin = saved.skin;
  if (saved.keymap && typeof saved.keymap === 'object') {
    for (const [k, v] of Object.entries(saved.keymap)) {
      if (typeof v === 'string' && v) s.keymap[k] = v;
    }
  }
  for (const [key, [lo, hi]] of Object.entries(CLAMPS)) {
    s[key] = Math.max(lo, Math.min(hi, s[key]));
  }
  for (const key of ['volume', 'volume_sfx', 'volume_ui']) {
    s[key] = Math.max(0, Math.min(1, s[key]));
  }
  return s;
}

const settings = loadSettings();
const save = () => {
  localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
};

// ---------------------------------------------------------------- 工具
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const toastEl = $('#toast');
let toastTimer = 0;
function toast(text, msec = 2600) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), msec);
}

// 启动诊断：常驻在底部提示条，页面截图也能看到
function bootStatus(text, isErr = false) {
  const el = $('#boot-status');
  if (el) {
    el.textContent = text;
    el.style.color = isErr ? 'rgb(206, 62, 54)' : '';
  }
}
window.addEventListener('error', (e) => {
  bootStatus(`脚本错误 · ${e.message}`, true);
  toast(`脚本错误 · ${e.message}`, 8000);
});
window.addEventListener('unhandledrejection', (e) => {
  bootStatus(`Promise 错误 · ${String(e.reason)}`, true);
});

// ---------------------------------------------------------------- 视图路由
let currentView = 'home';

function switchView(name, sync = true) {
  currentView = name;
  $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === name));
  $$('.rail-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (sync) history.replaceState(null, '', name === 'home' ? location.pathname : `#${name}`);
  if (typeof syncBackgrounds === 'function') syncBackgrounds();
}

// 导航栏与页内跳转（主页配装条的「进入武器库」等）
$('#rail').addEventListener('click', (e) => {
  const btn = e.target.closest('.rail-btn');
  if (btn) switchView(btn.dataset.view);
});
$$('[data-goto]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.goto));
});

// 面板锚线：当前页面面板 ↔ 3D 站点之间的连线（UI 与场景融合的视觉线索）
function bindAnchorOverlay() {
  const svg = $('#anchor-layer');
  const beam = $('#anchor-beam');
  const rays = $('#anchor-rays');
  const path = $('#anchor-path');
  const ring = $('#anchor-ring');
  const dot = $('#anchor-dot');
  // 面板组：武器库/战绩取整个侧栏，设置取设置面板
  const panelOf = () => document.querySelector(
    '.view.active .armory-side, .view.active .scores-side, .view.active .page-settings .anim');
  setInterval(() => {
    // 锚点跟着训练场里的真实 3D 物体（展台武器 / 钢靶 / 激光馆门楣）走
    const live = document.body.classList.contains('bg-live') && homeScene && homeScene.ready;
    if (currentView === 'home' || !live) { svg.style.opacity = '0'; return; }
    const p = homeScene.getAnchorScreen(currentView);
    const panel = panelOf();
    if (!p || !p.visible || !panel) { svg.style.opacity = '0'; return; }
    const r = panel.getBoundingClientRect();
    const fx = p.x.toFixed(0);
    const fy = p.y.toFixed(0);
    const corners = [
      [r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom],
    ].map((c) => [c[0].toFixed(0), c[1].toFixed(0)]);
    // 站点在面板矩形内 → 被面板挡住，隐藏投影
    const hidden = p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
    svg.style.opacity = hidden ? '0' : '1';
    if (hidden) return;
    // 投影扇：只连向离 3D 物体最近的板边两角（一个指向面板的光锥），不四散铺满屏幕
    const d2 = (c) => (Number(c[0]) - p.x) ** 2 + (Number(c[1]) - p.y) ** 2;
    const near = corners.slice().sort((a, b) => d2(a) - d2(b)).slice(0, 2);
    beam.setAttribute('points', `${fx},${fy} ${near[0][0]},${near[0][1]} ${near[1][0]},${near[1][1]}`);
    rays.setAttribute('d', near.map((c) => `M ${fx} ${fy} L ${c[0]} ${c[1]}`).join(' '));
    const ax = Math.max(r.left, Math.min(r.right, p.x));
    const ay = Math.max(r.top, Math.min(r.bottom, p.y));
    path.setAttribute('d', `M ${fx} ${fy} L ${ax.toFixed(0)} ${ay.toFixed(0)}`);
    ring.setAttribute('cx', fx);
    ring.setAttribute('cy', fy);
    dot.setAttribute('cx', ax.toFixed(0));
    dot.setAttribute('cy', ay.toFixed(0));
  }, 60);
}

// ---------------------------------------------------------------- 成长规则
// 移植 growth.py：level_for_xp / xp_progress，表来自生成器导出。
function levelForXp(xp) {
  const tbl = DATA.growth.levelXp;
  let lv = 1;
  for (let i = 2; i < tbl.length; i += 1) {
    if (xp >= tbl[i]) lv = i;
  }
  return Math.min(DATA.growth.maxLevel, lv);
}
function xpProgress(xp) {
  const tbl = DATA.growth.levelXp;
  const lv = levelForXp(xp);
  const base = tbl[lv];
  const next = tbl[Math.min(lv + 1, tbl.length - 1)];
  const pct = lv >= DATA.growth.maxLevel ? 100
    : Math.round(((xp - base) / Math.max(1, next - base)) * 100);
  return { level: lv, pct };
}

// ---------------------------------------------------------------- 成长档案
const profile = { xp: 0, matches: 0, wins: 0, losses: 0, draws: 0, kills: 0, deaths: 0 };
try { Object.assign(profile, JSON.parse(localStorage.getItem(LS_PROFILE)) || {}); }
catch { /* 缺省档案 */ }
const saveProfile = () => localStorage.setItem(LS_PROFILE, JSON.stringify(profile));
function profileLevel() { return levelForXp(profile.xp); }
function weaponUnlocked(key) { return (WEAPON_UNLOCK[key] || 1) <= profileLevel(); }
function crossUnlocked(style) { return (CROSS_UNLOCK[style] || 1) <= profileLevel(); }
function stageThemeName() {
  const lv = profileLevel();
  let name = 'amber';
  for (const u of STAGE_UNLOCKS) if (lv >= u.level) name = u.value;
  return name;
}

function renderProfile() {
  const { level, pct } = xpProgress(profile.xp);
  for (const el of $$('.js-level')) el.textContent = level;
  for (const el of $$('.js-xp-fill')) el.style.width = `${pct}%`;
  for (const el of $$('.js-xp-text')) el.textContent = `XP ${profile.xp}`;
  for (const el of $$('.js-matches')) el.textContent = profile.matches;
  const decided = profile.wins + profile.losses;
  const wr = decided ? `${Math.round((profile.wins / decided) * 100)}%` : '0%';
  const kd = (profile.kills / Math.max(1, profile.deaths)).toFixed(1);
  for (const el of $$('.js-winrate')) el.textContent = wr;
  for (const el of $$('.js-kd')) el.textContent = kd;
  const sxp = $('#s-xp');
  if (sxp) sxp.textContent = profile.xp;
}

function wrText() {
  const decided = profile.wins + profile.losses;
  return decided ? `${Math.round((profile.wins / decided) * 100)}%` : '0%';
}

/** 对局引擎切片调用：结算后写入成长与战绩 */
function recordMatch(entry) {
  const lvBefore = profileLevel();
  profile.xp += entry.xp || 0;
  profile.matches += 1;
  profile[entry.result === 'win' ? 'wins'
    : entry.result === 'loss' ? 'losses' : 'draws'] += 1;
  profile.kills += entry.kills || 0;
  profile.deaths += entry.deaths || 0;
  saveProfile();
  renderProfile();
  const list = loadScores();
  list.unshift({ label: entry.label, kills: entry.kills, deaths: entry.deaths,
                 score: entry.score, ts: entry.ts });
  saveScores(list.slice(0, 10));
  renderScores();
  const lvAfter = profileLevel();
  if (lvAfter > lvBefore) {
    const got = UNLOCKS.filter((u) => u.level > lvBefore && u.level <= lvAfter);
    toast(`升到 Lv.${lvAfter}${got.length ? ' · 解锁 ' + got.map((u) => u.label).join('、') : ''}`, 4600);
  }
  refreshArmoryLocks();
  applyStageTheme();
}
// 对局引擎切片的接入点 + 验证脚本（tools/verify_page.mjs）的场景句柄
window.__starshooter = { recordMatch, training: () => training, homeScene: () => homeScene, level: profileLevel, loadout: () => ({ ...loadout }) };

// ---------------------------------------------------------------- 战绩列表
function loadScores() {
  try { return JSON.parse(localStorage.getItem(LS_SCORES)) || []; }
  catch { return []; }
}
function saveScores(list) {
  localStorage.setItem(LS_SCORES, JSON.stringify(list));
}
function renderScores() {
  const list = loadScores();
  const empty1 = $('#scores-empty');
  const empty2 = $('#scores-empty2');
  if (empty1) empty1.style.display = list.length ? 'none' : '';
  if (empty2) empty2.style.display = list.length ? 'none' : '';
  const fill = (ul, big) => {
    ul.innerHTML = '';
    for (const row of list.slice(0, big ? 10 : 4)) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = row.label || '对局';
      const stat = document.createElement('b');
      stat.textContent = `K${row.kills}/D${row.deaths} · ${row.score ?? 0}分`;
      li.append(name, stat);
      ul.appendChild(li);
    }
  };
  const mini = document.querySelector('.js-scores-mini');
  const full = document.querySelector('.js-scores-full');
  if (mini) fill(mini, false);
  if (full) fill(full, true);
}

// ---------------------------------------------------------------- 昵称
function bindNickname() {
  const nickEl = $('#nickname');
  const nickName = $('#nickname-name');
  const setNickname = (n) => {
    const name = (n || '').trim().slice(0, 12) || '玩家';
    localStorage.setItem(LS_NICKNAME, name);
    nickName.textContent = name;
  };
  setNickname(localStorage.getItem(LS_NICKNAME) || '玩家');
  nickEl.addEventListener('click', () => {
    if (nickEl.querySelector('input')) return;
    const cur = nickName.textContent;
    nickName.style.display = 'none';
    const input = document.createElement('input');
    input.maxLength = 12;
    input.value = cur === '玩家' ? '' : cur;
    input.placeholder = '输入昵称';
    nickEl.appendChild(input);
    input.focus();
    const done = (commit) => {
      input.remove();
      nickName.style.display = '';
      if (commit) setNickname(input.value);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
      e.stopPropagation();
    });
    input.addEventListener('blur', () => done(true));
  });
}

// ---------------------------------------------------------------- 模式入口
// 进入训练场 / 对战图：暂停主界面背景，切到全屏第一人称（web/js/training.js）
let training = null;
let homeScene = null;

// 主页实景背景：训练场整合地图（与游戏内同一张图），加载完成后在主页显示
function initHomeScene() {
  const c = $('#bg-live');
  if (!c || homeScene) return;
  try {
    homeScene = new HomeScene(c, DATA);
    // 点 3D 武器展台 = 切换下一把武器（与点卡片同一套逻辑）
    homeScene.onWeaponPick = () => {
      const order = DATA.weapons.order;
      showWeapon(order[(order.indexOf(viewing) + 1) % order.length]);
    };
    homeScene.setWeapon(viewing);
    homeScene.applyQuality(settings.quality);
    homeScene.setStageTheme(stageThemeName());
    homeScene.onReady = () => { bootStatus('就绪 · 训练场实景背景'); syncBackgrounds(); };
  } catch (err) {
    console.warn('HomeScene 初始化失败', err);
    homeScene = null;
    document.body.classList.add('no-3d');   // 无 WebGL 时退回 CSS 渐变底衬
    bootStatus('3D 关闭 · 界面功能不受影响', true);
  }
}
function applyStageTheme() {
  if (homeScene) homeScene.setStageTheme(stageThemeName());
}
function applyQuality() {
  if (homeScene) homeScene.applyQuality(settings.quality);
  if (training) training.applyQuality();
}

// 训练场实景背景启停（主页 + 武器库/战绩/设置四页共用）；进入训练/对战时暂停
function syncBackgrounds() {
  const inTr = document.body.classList.contains('in-training');
  const live = !!(homeScene && homeScene.ready && !inTr);
  document.body.classList.toggle('bg-live', live);
  if (homeScene) {
    homeScene.setView(currentView);
    homeScene.setActive(live);
  }
}

function enterTraining(mode = 'training') {
  if (!training) {
    training = new TrainingGame({ data: DATA, settings, getLoadout: () => ({ ...loadout }), onMatch: recordMatch, onExit: exitTraining });
  }
  document.body.classList.add('in-training');
  syncBackgrounds();
  bootStatus(mode === 'battle' ? '对战图 · 载入中' : '训练场 · 载入中');
  training.start(mode).then(() => {
    bootStatus(mode === 'battle' ? '对战图已载入' : '训练场已载入');
    syncBackgrounds();
  }).catch((err) => bootStatus(`载入失败 · ${err && err.message ? err.message : err}`, true));
}
function enterBattle() { enterTraining('battle'); }
function exitTraining() {
  if (training) training.stop();
  document.body.classList.remove('in-training');
  switchView('home');
  syncBackgrounds();
  bootStatus('就绪 · 训练场实景背景');
}
function bindModes() {
  $('#btn-training').addEventListener('click', () => enterTraining('training'));
  const bb = $('#btn-battle');
  if (bb) bb.addEventListener('click', () => enterTraining('battle'));
  $$('.chip.locked').forEach((chip) => {
    chip.addEventListener('click', () => toast('联机模式需要房间服务器，在第二阶段接入'));
  });
}

// ---------------------------------------------------------------- 更新日志
// 内容来自项目真实版本历史（git log），非占位文案。
const NOTICES = [
  { tag: 'WEB v0.1', title: '星射击网页版启动',
    body: '主界面四页路由上线：武器库 3D 实模、成长档案、页面过渡动画，设置与桌面版同 schema。' },
  { tag: 'v1.4.0', title: '成长系统与网络强化',
    body: '结算落盘 / 战绩扩展 / 控制台 / 公告热更新 / XP 与成就 / 网络外推与限速。' },
  { tag: 'v1.4.0', title: '体验清单 1-10 修复',
    body: '自检退出码 / 战绩复制对比 / 死斗默认 / 新手引导 / 团队观战 / AK 后坐 / 人机开局 / 地板命中。' },
  { tag: 'WEB v0.2', title: '训练场实装 · 对战图 · 成长回传',
    body: '四区整合训练场可玩（5 件武器 / 12 钢靶 / 6 人形靶）、前哨遭遇战 3 波敌人、画中画倍镜、检视与完整音效、触屏操控，成绩写入成长档案与战绩列表。' },
];
function renderNotices() {
  const ul = $('#notices-list');
  for (const n of NOTICES) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    const tag = document.createElement('span');
    tag.className = 'n-tag';
    tag.textContent = n.tag;
    const title = document.createElement('span');
    title.className = 'n-title';
    title.textContent = n.title;
    head.append(tag, title);
    const body = document.createElement('div');
    body.className = 'n-body';
    body.textContent = n.body;
    li.append(head, body);
    ul.appendChild(li);
  }
}

// ---------------------------------------------------------------- 武器库
function loadLoadout() {
  const out = { ...DATA.weapons.defaultLoadout };
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LOADOUT_KEY)) || {}; } catch { saved = {}; }
  for (const slot of ['primary', 'side', 'melee']) {
    const key = saved[slot];
    const pool = DATA.weapons.slots[slot] || [];
    if (key && pool.includes(key) && DATA.weapons.catalog[key] && weaponUnlocked(key)) out[slot] = key;
  }
  // 存档里带了锁着的武器（例如刚重置档案）→ 回退到该槽位第一个已解锁项
  for (const slot of ['primary', 'side', 'melee']) {
    if (!weaponUnlocked(out[slot])) {
      const pool = (DATA.weapons.slots[slot] || []).filter((k) => weaponUnlocked(k));
      out[slot] = pool[0] || DATA.weapons.defaultLoadout[slot];
    }
  }
  return out;
}
const loadout = loadLoadout();
let viewing = loadout.primary;

const STAT_MAX = { damage: 115, rpm: 600, mag: 30, kick: 4.2, spread: 5.0 };
const SLOT_CN = { primary: '主武器', side: '副武器', melee: '近战' };

function statOf(key, spec) {
  if (key === 'damage') {
    return spec.kind === 'melee' ? spec.damage : spec.ammo?.damage;
  }
  if (key === 'rpm') return spec.ammo?.rpm ?? null;
  if (key === 'mag') return spec.ammo?.mag_size ?? null;
  if (key === 'kick') return spec.recoil?.kick ?? null;
  if (key === 'spread') return spec.spread?.base ?? null;
  return null;
}

function renderWeaponGrid() {
  const grid = $('#weapon-grid');
  for (const key of DATA.weapons.order) {
    const spec = DATA.weapons.catalog[key];
    const card = document.createElement('button');
    card.className = 'panel wcard';
    card.dataset.key = key;
    card.innerHTML = `
      <div class="w-name">${spec.name}</div>
      <div class="w-cn">${spec.cn}</div>
      <div class="w-slot">${SLOT_CN[spec.slot] ?? ''}</div>
      <div class="w-lock"></div>`;
    card.addEventListener('click', () => {
      if (!weaponUnlocked(key)) {
        toast(`${spec.name} 需要达到 Lv.${WEAPON_UNLOCK[key] || 1} 解锁（当前 Lv.${profileLevel()}）`);
        return;
      }
      showWeapon(key);
    });
    card.addEventListener('mouseenter', () => { if (homeScene) homeScene.boostSpin(); });
    grid.appendChild(card);
  }
}

function refreshArmoryLocks() {
  for (const card of $$('.wcard')) {
    const key = card.dataset.key;
    const locked = !weaponUnlocked(key);
    card.classList.toggle('locked', locked);
    const lock = card.querySelector('.w-lock');
    if (lock) lock.textContent = locked ? `Lv.${WEAPON_UNLOCK[key] || 1} 解锁` : '';
    if (locked && card.classList.contains('selected')) {
      card.classList.remove('selected');
      showWeapon(loadout.primary);
    }
  }
  for (const el of $$('.js-slot-val')) {
    const host = el.closest('[data-slot]');
    if (host) el.classList.toggle('locked', !weaponUnlocked(loadout[host.dataset.slot]));
  }
  renderSlots();
}

function showWeapon(key) {
  const spec = DATA.weapons.catalog[key];
  if (!spec) return;
  if (!weaponUnlocked(key)) { toast(`${spec.name} 需要达到 Lv.${WEAPON_UNLOCK[key] || 1} 解锁`); return; }
  viewing = key;
  if (homeScene) homeScene.setWeapon(key);
  for (const el of $$('.js-gun-name')) el.textContent = spec.name;
  for (const el of $$('.js-gun-cn')) el.textContent = spec.cn;
  for (const stat of Object.keys(STAT_MAX)) {
    const v = statOf(stat, spec);
    for (const fill of $$('.js-stat[data-stat="' + stat + '"]')) {
      fill.style.width = v == null ? '0%'
        : `${Math.min(100, (v / STAT_MAX[stat]) * 100)}%`;
    }
    for (const val of $$('[data-val="' + stat + '"]')) {
      val.textContent = v == null ? '—'
        : (stat === 'spread' || stat === 'kick') ? `${v}°` : String(v);
    }
  }
  $$('.wcard').forEach((c) => c.classList.toggle('selected', c.dataset.key === key));
}

function renderSlots() {
  for (const slot of ['primary', 'side', 'melee']) {
    const spec = DATA.weapons.catalog[loadout[slot]];
    for (const el of $$('.js-slot-val')) {
      const host = el.closest('[data-slot]');
      if (host && host.dataset.slot === slot) {
        el.textContent = spec ? spec.name : '—';
      }
    }
  }
  localStorage.setItem(LOADOUT_KEY, JSON.stringify(loadout));
}

function cycleSlot(slot, dir) {
  const opts = (DATA.weapons.slots[slot] || []).filter((k) => weaponUnlocked(k));
  if (opts.length < 2) { showWeapon(loadout[slot]); return; }
  const i = (Math.max(0, opts.indexOf(loadout[slot])) + dir + opts.length) % opts.length;
  loadout[slot] = opts[i];
  renderSlots();
  showWeapon(loadout[slot]);
}

function bindArmory() {
  $$('.aslot').forEach((row) => {
    const slot = row.dataset.slot;
    const val = row.querySelector('.js-slot-val');
    if (val) {
      val.addEventListener('click', () => showWeapon(loadout[slot]));
      val.title = '点击查看';
    }
    row.querySelectorAll('.cycle').forEach((btn) => {
      btn.addEventListener('click', () => cycleSlot(slot, Number(btn.dataset.dir)));
    });
  });
}

// ---------------------------------------------------------------- 风格变体
const LS_VARIANT = 'starshooter.variant';
let variant = localStorage.getItem(LS_VARIANT) === 'b' ? 'b' : 'a';
const VARIANT_LABEL = { a: '风格 · 战场氛围', b: '风格 · 全息战术' };

function applyVariant() {
  document.body.classList.toggle('v-a', variant === 'a');
  document.body.classList.toggle('v-b', variant === 'b');
  $('#variant-label').textContent = VARIANT_LABEL[variant];
  localStorage.setItem(LS_VARIANT, variant);
}
function toggleVariant() {
  variant = variant === 'a' ? 'b' : 'a';
  applyVariant();
  toast(variant === 'a' ? '风格：战场氛围' : '风格：全息战术');
}
$('#variant-switch').addEventListener('click', toggleVariant);

// 情报读出：FPS 与相机方位（真实数据）
function bindReadouts() {
  let frames = 0;
  let fpsLast = performance.now();
  (function fpsTick() {
    frames += 1;
    const now = performance.now();
    if (now - fpsLast >= 500) {
      const fps = Math.round(frames * 1000 / (now - fpsLast));
      const el = $('#fps');
      if (el) el.textContent = `FPS ${fps}`;
      frames = 0;
      fpsLast = now;
    }
    requestAnimationFrame(fpsTick);
  })();

  setInterval(() => {
    const el = $('#coords');
    const h = homeScene;
    if (!el || !h || !h.ready || !h.camera) return;
    // 实景镜头相对基地中心（8, -18）的方位角
    const dx = h.camera.position.x - 8;
    const dz = h.camera.position.z + 18;
    const az = ((Math.atan2(dx, dz) * 180 / Math.PI) % 360 + 360) % 360;
    el.textContent = `AZ ${az.toFixed(1).padStart(5, '0')}° · 52M · 25M`;
  }, 400);
}

// ---------------------------------------------------------------- 设置页
function bindSettings() {
  const bindRange = (id, key, fmt) => {
    const input = $(`#set-${key}`);
    const val = $(`#val-${key}`);
    input.value = key === 'sensitivity' ? settings.sensitivity : settings[key] * 100;
    val.textContent = fmt(settings[key]);
    input.addEventListener('input', () => {
      settings[key] = key === 'sensitivity'
        ? Number(input.value)
        : Number(input.value) / 100;
      val.textContent = fmt(settings[key]);
      save();
    });
  };
  bindRange('sensitivity', 'sensitivity', (v) => String(Math.round(v)));
  bindRange('volume', 'volume', (v) => `${Math.round(v * 100)}%`);
  bindRange('volume_sfx', 'volume_sfx', (v) => `${Math.round(v * 100)}%`);
  bindRange('volume_ui', 'volume_ui', (v) => `${Math.round(v * 100)}%`);

  const renderCross = () => {
    $('#val-crosshair').textContent = CROSS_CN[settings.crosshair];
    $('#cross-preview').className = `ch ${settings.crosshair}`;
  };
  const stepCross = (dir) => {
    let i = CROSS_STYLES.indexOf(settings.crosshair);
    for (let k = 0; k < CROSS_STYLES.length; k += 1) {
      i = (i + dir + CROSS_STYLES.length) % CROSS_STYLES.length;
      if (crossUnlocked(CROSS_STYLES[i])) {
        settings.crosshair = CROSS_STYLES[i];
        renderCross();
        save();
        return;
      }
    }
    toast('更多准星样式随等级解锁');
  };
  $('#cross-prev').addEventListener('click', () => stepCross(-1));
  $('#cross-next').addEventListener('click', () => stepCross(1));

  const renderQuality = () => {
    $('#val-quality').textContent = QUALITY_CN[settings.quality];
  };
  const stepQuality = (dir) => {
    const i = (QUALITIES.indexOf(settings.quality) + dir + QUALITIES.length)
      % QUALITIES.length;
    settings.quality = QUALITIES[i];
    renderQuality();
    save();
    applyQuality();
    toast(`画质：${QUALITY_CN[settings.quality]}（渲染倍率已切换）`);
  };
  $('#quality-prev').addEventListener('click', () => stepQuality(-1));
  $('#quality-next').addEventListener('click', () => stepQuality(1));

  $('#reset-settings').addEventListener('click', () => {
    Object.assign(settings, DATA.settingsDefaults, { keymap: {} });
    save();
    $('#set-sensitivity').value = settings.sensitivity;
    $('#val-sensitivity').textContent = Math.round(settings.sensitivity);
    for (const key of ['volume', 'volume_sfx', 'volume_ui']) {
      $(`#set-${key}`).value = settings[key] * 100;
      $(`#val-${key}`).textContent = `${Math.round(settings[key] * 100)}%`;
    }
    // 恢复默认时若当前准星/配装被等级锁住，回退到可用项
    if (!crossUnlocked(settings.crosshair)) settings.crosshair = 'cross';
    for (const slot of ['primary', 'side', 'melee']) {
      if (!weaponUnlocked(loadout[slot])) {
        const pool = (DATA.weapons.slots[slot] || []).filter((k) => weaponUnlocked(k));
        if (pool.length) { loadout[slot] = pool[0]; showWeapon(loadout[slot]); }
      }
    }
    save();
    refreshArmoryLocks();
    applyQuality();
    renderCross();
    renderQuality();
    toast('已恢复默认设置');
  });

  return { renderCross, renderQuality };
}

// ---------------------------------------------------------------- 键盘
function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (document.body.classList.contains('in-training')) return;   // 训练场内由 training.js 接管键盘
    if (e.key === 'Escape') { switchView('home'); return; }
    if (e.key.toLowerCase() === 's') { switchView('settings'); return; }
    if (e.key.toLowerCase() === 'v') { toggleVariant(); return; }
    if (currentView === 'home') {
      if (e.key === '1') enterTraining('training');
      if (e.key === '2') enterTraining('battle');
      if (e.key === '3') {
        toast('联机模式需要房间服务器，在第二阶段接入');
      }
    }
  });
}

// ---------------------------------------------------------------- 启动
function boot() {
  bindAnchorOverlay();
  bindNickname();
  bindModes();
  renderNotices();
  renderWeaponGrid();
  renderSlots();
  bindArmory();
  applyVariant();
  bindReadouts();
  const setR = bindSettings();
  setR.renderCross();          // 初始值渲染（准星预览/画质）
  setR.renderQuality();
  bindKeys();
  renderProfile();
  renderScores();
  refreshArmoryLocks();
  showWeapon(loadout.primary);
  // 深链：#armory / #scores / #settings 直接进入对应页面
  const hashView = (location.hash || '').replace('#', '');
  if (['armory', 'scores', 'settings'].includes(hashView)) switchView(hashView, false);
  // 首次进入时把当前等级已解锁的配装/主题同步到场景
  renderProfile();
  applyStageTheme();
  bootStatus('就绪 · 训练场实景背景');
  // 主页实景背景延后加载（不拖慢首屏），加载完成后 syncBackgrounds 自动切过去
  setTimeout(initHomeScene, 500);
  // Service Worker：静态资源缓存优先
  setTimeout(() => {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    // 旧版缓存优先 SW 被新版接管后自动刷新一次，避免还停在旧缓存页面（如已删除的旧地图）
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded || !hadController) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => { try { reg.update(); } catch { /* ignore */ } })
      .catch(() => {});
  }, 1600);
  toast('欢迎来到星射击 · 左侧导航切换页面，按 V 换风格');
}

boot();
