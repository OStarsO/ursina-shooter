// 星射击 · 训练场（第一人称实弹训练）
// 载入 web/maps/training_ground.glb（四区整合地图）+ training_layout.json（碰撞 / 地面 / 区域 / 靶位），
// 实现 Pointer Lock 视角、WASD 跳跃下蹲、武器实弹手感（数值来自 data.js 的 catalog：
// rpm / damage / recoil / spread / reload）、12 个 10/25/50 m 钢靶、HUD 与结算统计。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { optimizeStatic } from './glb_opt.js';

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (a, b, l, dt) => a + (b - a) * (1 - Math.exp(-l * dt));
const rand = (a, b) => a + Math.random() * (b - a);
const fmtMul = (v) => String(Number(Number(v).toFixed(2)));
const DEG = Math.PI / 180;

const BASE_FOV = 76;
const SENS_BASE = 0.00145;            // 弧度 / 像素（sensitivity=40 时）
const EYE_STAND = 1.62;
const EYE_CROUCH = 1.04;
const PLAYER_R = 0.32;
const PLAYER_H = 1.78;
const STEP_UP = 0.38;
const GRAVITY = 18.0;
const JUMP_V = 5.5;
const LS_BEST = 'starshooter.training.best';

// 武器顺序（数字键 1-5 / Q E 切换）与第一人称持枪参数
const WEAPON_ORDER = ['ak', 'awm', 'deagle', 'usp', 'knife'];
const WEAPON_VIEW = {
  ak: { file: 'ak47_rifle.glb', len: 0.62, pos: [0.185, -0.165, -0.47], sfx: 'shot_ak', label: '全自动 · 30 发' },
  awm: { file: 'awm_sniper.glb', len: 0.80, pos: [0.17, -0.155, -0.54], sfx: 'shot_awm', label: '栓动 · 右键开镜' },
  deagle: { file: 'deagle_pistol.glb', len: 0.34, pos: [0.17, -0.145, -0.40], sfx: 'shot_deagle', label: '半自动 · 7 发' },
  usp: { file: 'usp_pistol.glb', len: 0.40, pos: [0.17, -0.145, -0.42], sfx: 'shot_usp', label: '半自动 · 12 发' },
  knife: { file: 'bayonet_knife.glb', len: 0.36, pos: [0.20, -0.16, -0.34], sfx: 'shot_knife', label: '近战 · 2.4 m' },
};
const MELEE_SCORE = 20;
const SFX_NAMES = ['shot_ak', 'shot_awm', 'shot_deagle', 'shot_usp', 'shot_knife', 'reload', 'reload_done',
  'switch_gun', 'switch_knife', 'hitmark', 'kill_confirm', 'impact', 'ui_click', 'achievement', 'tutorial', 'inspect',
  'step1', 'step2', 'step3', 'step4', 'land', 'dryfire', 'ding', 'hurt', 'bgm'];
const MODE_CFG = {
  training: { map: './maps/training_ground.glb', layout: './maps/training_layout.json', bestKey: LS_BEST, name: '训练场' },
  battle: { map: './maps/battle_ground.glb', layout: './maps/battle_layout.json', bestKey: 'starshooter.battle.best', name: '对战图' },
};
// 敌人类型（前哨遭遇战）
const ENEMY_TYPES = {
  raider: { hp: 55, dmg: [6, 9], cd: [1.15, 1.7], burst: 3, gap: 0.13, acc: 0.62, score: 100, shot: 'shot_ak', rate: 0.92, range: 40 },
  heavy: { hp: 110, dmg: [9, 12], cd: [1.5, 2.1], burst: 4, gap: 0.14, acc: 0.52, score: 160, shot: 'shot_deagle', rate: 0.82, range: 42 },
  scout: { hp: 45, dmg: [11, 14], cd: [1.6, 2.2], burst: 1, gap: 0, acc: 0.75, score: 140, shot: 'shot_awm', rate: 1.0, range: 58 },
  runner: { hp: 40, dmg: [9, 12], cd: [1.1, 1.5], burst: 1, gap: 0, acc: 0.6, score: 90, shot: 'shot_usp', rate: 1.25, range: 30 },
};
// 人形模板的朝向修正：模型正面朝 +Z 时偏移为 0（若整体背对再调成 PI）
const ENEMY_FACING_OFFSET = 0;
const BATTLE_TIPS = {
  track: '出营土路 · 穿过木栅缺口就是前哨营地，小心门后的守卫',
  tarmac: '北侧停机坪 · 木栅栏挡住了视线，从土路缺口接近前哨',
  town: '小镇街区 · 已废弃，可借助车辆与围墙做掩体',
  airfield: '机场与机库 · 机库两端通透，可绕后',
  outpost: '森林前哨 · 肃清所有敌人进入下一波，爆头双倍伤害',
  site: '对战区外围',
};
// 训练课目：free 自由练习；其余 30 秒限时（tier 对应钢靶距离；laser 为激光馆滑轨移动靶）
const DRILLS = {
  free:    { id: 'free',    name: '自由练习',       en: 'FREE PRACTICE', dur: 0,  desc: '不限时 · 12 钢靶 + 人形靶 · 熟悉四区' },
  speed10: { id: 'speed10', name: '10 m 速射',      en: 'CQB SPEED',     dur: 30, tier: 10,     grades: { S: 520, A: 330, B: 160 }, desc: '30 秒 · 10 m 钢靶 ×4 · 拼速度与命中率' },
  acc25:   { id: 'acc25',   name: '25 m 精准',      en: 'PRECISION',     dur: 30, tier: 25,     grades: { S: 620, A: 400, B: 190 }, desc: '30 秒 · 25 m 钢靶 ×4 · 靶心翻倍' },
  long50:  { id: 'long50',  name: '50 m 长距',      en: 'LONG SHOT',     dur: 30, tier: 50,     grades: { S: 900, A: 560, B: 260 }, desc: '30 秒 · 50 m 钢靶 ×4 · 建议 AWM 开镜' },
  laser:   { id: 'laser',   name: '激光馆 · 移动靶', en: 'LASER DRIFT',   dur: 30, tier: 'laser', grades: { S: 520, A: 330, B: 160 }, desc: '30 秒 · 激光馆 5 个滑轨移动靶' },
};
const DRILL_ORDER = ['free', 'speed10', 'acc25', 'long50', 'laser'];
const DRILL_GRADE_XP = { S: 80, A: 50, B: 25, C: 10 };
const LASER_SPAWN = { x: 0.0, z: -29.8, yaw: 0 };
const LASER_RAILS = [
  { z: -30.9, y: 1.95, amp: 2.2, speed: 1.25, phase: 0.4 },
  { z: -32.3, y: 2.25, amp: 2.3, speed: 1.05, phase: 1.9 },
  { z: -33.6, y: 1.85, amp: 1.9, speed: 1.45, phase: 3.2 },
  { z: -34.9, y: 2.35, amp: 2.1, speed: 0.92, phase: 0.9 },
  { z: -36.0, y: 2.00, amp: 1.7, speed: 1.32, phase: 2.5 },
];

// 检视（F）时长与检视姿态：抬起高度 dy、居中偏移 dx、前移 dz、抬头 rx、侧转 ry（配合来回摆动）、歪头 rz
const INSPECT_DUR = { ak: 2.2, awm: 2.5, deagle: 1.7, usp: 1.9, knife: 1.6 };
const INSPECT_POSE = {
  ak: { dx: -0.135, dy: 0.085, dz: 0.065, rx: -0.44, ry: 1.45, rz: 0.34 },
  awm: { dx: -0.135, dy: 0.095, dz: 0.085, rx: -0.36, ry: 1.35, rz: 0.30 },
  deagle: { dx: -0.115, dy: 0.070, dz: 0.025, rx: -0.32, ry: 1.55, rz: 0.42 },
  usp: { dx: -0.125, dy: 0.075, dz: 0.03, rx: -0.34, ry: 1.55, rz: 0.42 },
  knife: { dx: -0.150, dy: 0.085, dz: 0.035, rx: -0.22, ry: 2.6, rz: 0.0 },
};

const ZONE_TIPS = {
  concourse: '集结广场 · 东侧门洞通往实弹靶场，其余三门分别通往对战馆 / 机库 / 山城广场',
  range: '实弹靶场 · 击中钢靶得分：10 m / 25 m / 50 m，越远分越高，命中靶心翻倍',
  lasertag: '激光对战馆 · 掩体密集，适合练习近距甩枪',
  hangar: '机甲机库 · 三台机甲检修中，可绕行观察',
  hilltown: '山城广场 · 广场、屋顶与拱廊里共有 6 个人形靶，可击倒，命中头部双倍；南侧拱廊通后院',
  courtyard: '拱廊后院 · 死胡同，回头是广场',
};

// ---------------------------------------------------------------- 射线 / AABB
function slab(o, d, mn, mx) {
  if (Math.abs(d) < 1e-9) return (o < mn || o > mx) ? null : [-Infinity, Infinity, 0];
  let t1 = (mn - o) / d;
  let t2 = (mx - o) / d;
  let s = -1;
  if (t1 > t2) { const t = t1; t1 = t2; t2 = t; s = 1; }
  return [t1, t2, s];
}

// ray vs AABB（box: [x0,y0,z0,x1,y1,z1,...]），返回 {t, nx, ny, nz} 或 null
function rayBox(ox, oy, oz, dx, dy, dz, b) {
  const sx = slab(ox, dx, b[0], b[3]); if (!sx) return null;
  const sy = slab(oy, dy, b[1], b[4]); if (!sy) return null;
  const sz = slab(oz, dz, b[2], b[5]); if (!sz) return null;
  let tmin = sx[0], tmax = sx[1], axis = 0, sign = sx[2];
  if (sy[0] > tmin) { tmin = sy[0]; axis = 1; sign = sy[2]; }
  if (sy[1] < tmax) tmax = sy[1];
  if (sz[0] > tmin) { tmin = sz[0]; axis = 2; sign = sz[2]; }
  if (sz[1] < tmax) tmax = sz[1];
  if (tmin > tmax || tmax < 0) return null;
  const t = tmin < 0 ? 0 : tmin;
  const n = [0, 0, 0];
  if (tmin >= 0) n[axis] = sign;
  else { // 起点在盒内：法线反向取最近面
    return { t: 0, nx: 0, ny: 0, nz: 0 };
  }
  return { t, nx: n[0], ny: n[1], nz: n[2] };
}

// ---------------------------------------------------------------- 贴图 / 小工具
function makeBackground() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#0a1320');
  grad.addColorStop(0.42, '#152436');
  grad.addColorStop(0.62, '#0d1622');
  grad.addColorStop(1.0, '#04070b');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTargetTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#e9801a';
  g.fillRect(0, 0, S, S);
  // 外白框
  g.strokeStyle = '#f6f3ea';
  g.lineWidth = S * 0.055;
  g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, S - g.lineWidth, S - g.lineWidth);
  // 同心白环
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.33, 0, Math.PI * 2); g.stroke();
  g.lineWidth = S * 0.075;
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.33, 0, Math.PI * 2); g.stroke();
  // 中心白点
  g.fillStyle = '#f6f3ea';
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.085, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGlowTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,246,220,1)');
  grad.addColorStop(0.25, 'rgba(255,200,110,0.95)');
  grad.addColorStop(0.55, 'rgba(255,140,40,0.4)');
  grad.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ================================================================ 训练场
export class TrainingGame {
  constructor(opts = {}) {
    this.opts = opts;
    this.data = opts.data || null;
    this.getLoadout = typeof opts.getLoadout === 'function' ? opts.getLoadout : null;
    this._zoneMul = (this.data && this.data.zones && this.data.zones.multipliers) || { head: 4.0, body: 1.25, limb: 0.75 };
    this._equipped = ['ak', 'usp', 'knife'];
    this.settings = opts.settings || { sensitivity: 40, volume: 1, volume_sfx: 1, crosshair: 'cross', quality: 'medium' };
    this.root = $('#training');
    this.canvas = $('#tr-canvas');
    this.els = {
      loading: $('#tr-loading'), loadFill: $('#tr-load-fill'), loadPct: $('#tr-load-pct'), loadTip: $('#tr-load-tip'),
      start: $('#tr-start'), pause: $('#tr-pause'),
      startBtn: $('#tr-start-btn'), exitBtn: $('#tr-exit-btn'), resumeBtn: $('#tr-resume-btn'),
      resetBtn: $('#tr-reset-btn'), quitBtn: $('#tr-quit-btn'),
      hud: $('#tr-hud'), zoneName: $('#tr-zone-name'), zoneEn: $('#tr-zone-en'),
      score: $('#tr-score'), best: $('#tr-best'), knocked: $('#tr-knocked'), streak: $('#tr-streak'), acc: $('#tr-acc'),
      cross: $('#tr-cross'), hitmarker: $('#tr-hitmarker'), popups: $('#tr-popups'),
      weapon: $('#tr-weapon'), weaponName: $('#tr-weapon-name'), weaponCn: $('#tr-weapon-cn'),
      ammoMag: $('#tr-ammo-mag'), weaponHint: $('#tr-weapon-hint'), reloadFill: $('#tr-reload-fill'),
      notice: $('#tr-notice'), pauseStats: $('#tr-pause-stats'),
      hp: $('#tr-hp'), hpFill: $('#tr-hp-fill'), hpNum: $('#tr-hp-num'), wave: $('#tr-wave'), dmg: $('#tr-dmg'),
      dmgDir: $('#tr-dmgdir'), lowHp: $('#tr-lowhp'),
      result: $('#tr-result'), resTitle: $('#tr-res-title'), resSub: $('#tr-res-sub'), resStats: $('#tr-res-stats'),
      againBtn: $('#tr-again-btn'), resExitBtn: $('#tr-result-exit'),
      startTitle: $('#tr-start-title'), startLead: $('#tr-start-lead'),
      drills: $('#tr-drills'), drillTimer: $('#tr-drill'), mult: $('#tr-mult'), ammoMax: $('#tr-ammo-max'), resTag: $('#tr-res-tag'),
      touchEl: $('#tr-touch'), joy: $('#t-joy'), joyKnob: $('#t-joy-knob'), look: $('#t-look'),
      tFire: $('#t-fire'), tScope: $('#t-scope'), tReload: $('#t-reload'), tJump: $('#t-jump'), tSwap: $('#t-swap'), tInspect: $('#t-inspect'),
    };
    this.state = 'idle';          // idle | loading | ready | playing | paused | ended
    this.loaded = false;
    this._raf = 0;
    this._lastT = 0;
    this._debugLock = false;
    this._built = false;
    this.drillKey = 'free'; this._drill = null; this._drillOn = false; this._drillT = 0; this._lastGrade = null;
    this._laserTargets = [];

    // 输入 / 玩家
    this.keys = {};
    this.trigger = false;
    this.triggerRight = false;
    this.player = {
      pos: new THREE.Vector3(0, 0.1, -16.5), vel: new THREE.Vector3(),
      yaw: 0, pitch: 0, onGround: true, crouch: false, eye: EYE_STAND, bobT: 0, bobY: 0, roll: 0, landT: 0,
    };
    this.recoil = { pitch: 0, yaw: 0 };
    this.streak = 0;
    this.zone = null;
    this._zoneTimer = 0;

    // 武器
    this.weapons = {};
    this.mags = {};
    this.reserve = {};
    this.cur = 'ak';
    this.wstate = { cooldown: 0, reloading: 0, switching: 0, heat: 0, vmKick: 0 };
    this.scoped = false;
    this._zoomScale = 1;
    this._swayX = 0; this._swayY = 0; this._bobAmt = 0; this._bobT = 0; this._swing = 0; this._vmKick = 0;
    this._muzzleDX = 0; this._muzzleDY = 0;
    this._inspectT = 0; this._inspectDur = 1;
    this._sfxPlays = {};
    this._scopePass = 0;
    this._lockSkip = 0;
    this.figures = [];
    // 模式 / 对战
    this.mode = null;
    this.enemies = [];
    this._enemyTemplates = {};
    this.pickups = [];
    this._wave = 0; this._waveMax = 0; this._waveDelay = 0; this._battleOver = false; this._battleWon = false;
    this._kills = 0; this.hp = 100; this._lastDamageT = -99; this._dmgFlash = 0; this._simT = 0;
    this._shake = 0; this._hitDirT = 0; this._hitDirAngle = 0; this._lowHpBeat = 0;
    this._recorded = true; this._resultReady = 0;
    // 手感 / 音频 / 触屏 / 性能
    this._sprinting = false; this._sprintBlend = 0; this._stepDist = 0; this._moveInput = false;
    this.audio = null; this._bgmNode = null; this._bgmGain = null; this._sndReady = 0; this._sndTotal = 0;
    this.touchMove = { x: 0, y: 0 }; this.touchEnabled = false;
    this._drawCalls = 0; this.perf = null;

    // 统计
    this.stats = { score: 0, hits: 0, shots: 0, knocked: 0, best: 0 };
    try { this.stats.best = Number(localStorage.getItem(LS_BEST)) || 0; } catch { this.stats.best = 0; }
    try { this._bestBattle = Number(localStorage.getItem('starshooter.battle.best')) || 0; } catch { this._bestBattle = 0; }

    // 靶 / 特效 / 场景句柄
    this.targets = [];
    this._hudCache = {};
    this._popupTimers = new Set();
    this._noticeTimer = 0;
    this._hmTimer = 0;

    // 绑定事件（只绑一次）
    this._frame = this._frame.bind(this);
    this._bind();
    window.__training = this;
  }

  // ------------------------------------------------------------ 事件绑定
  _bind() {
    this._onKeyDown = (e) => this._handleKey(e, true);
    this._onKeyUp = (e) => this._handleKey(e, false);
    this._onMouseDown = (e) => this._handleMouse(e, true);
    this._onMouseUp = (e) => this._handleMouse(e, false);
    this._onMouseMove = (e) => {
      if (this.state !== 'playing') return;
      if (document.pointerLockElement !== this.canvas && !this._debugLock) return;
      if (this._lockSkip > 0) { this._lockSkip -= 1; return; }      // 锁定瞬间浏览器会先吐一个巨大的伪位移
      let dx = e.movementX || 0, dy = e.movementY || 0;
      // Chrome / Edge 在 Pointer Lock 下高速甩鼠标偶发上千像素的尖峰（movementX 突刺），
      // 不滤波就会让视角瞬移；超过阈值的单事件直接丢弃，其余限幅。
      if (Math.abs(dx) > 380 || Math.abs(dy) > 380) return;
      dx = clamp(dx, -160, 160);
      dy = clamp(dy, -160, 160);
      this._applyLook(dx, dy);
    };
    this._onWheel = (e) => {
      if (this.state !== 'playing') return;
      e.preventDefault();
      this._cycleWeapon(e.deltaY > 0 ? 1 : -1);
    };
    this._onContext = (e) => { if (this.state === 'playing') e.preventDefault(); };
    this._onLockChange = () => {
      const locked = document.pointerLockElement === this.canvas;
      if (locked) { this._lockSkip = 2; if (this.state !== 'playing') this._beginPlay(); }
      else if (this.state === 'playing' && !this._debugLock) this._enterPause();
    };
    this._onLockError = () => {
      if (this.state === 'ready' || this.state === 'paused') this._showNotice('浏览器未放行鼠标锁定，请再点一次开始按钮', 3.2);
    };
    this._onResize = () => this._resize();
    this._onBlur = () => { if (this.state === 'playing') this._clearInput(); };
    this._onVis = () => { if (document.hidden && this.state === 'playing') this._enterPause(); };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('resize', this._onResize);
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', this._onLockError);
    document.addEventListener('visibilitychange', this._onVis);
    this.canvas.addEventListener('mousedown', this._onMouseDown);
    this.canvas.addEventListener('contextmenu', this._onContext);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });

    this.els.startBtn.addEventListener('click', () => this._onStartClick());
    this.els.resumeBtn.addEventListener('click', () => this._onStartClick());
    this.els.exitBtn.addEventListener('click', () => this._exit());
    this.els.quitBtn.addEventListener('click', () => this._exit());
    this.els.resetBtn.addEventListener('click', () => { this._resetSession(); this._applyModeUi(); this._showNotice('成绩已重置 · 回到出生点', 2.4); });
    if (this.els.drills) {
      this.els.drills.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-drill]');
        if (!btn || this.mode === 'battle' || this.state === 'playing' || this.state === 'paused') return;
        this.setDrill(btn.dataset.drill);
        this._playUi('ui_click', 0.5);
      });
    }
    if (this.els.againBtn) this.els.againBtn.addEventListener('click', () => this._playAgain());
    if (this.els.resExitBtn) this.els.resExitBtn.addEventListener('click', () => this._exit());
    this._bindTouch();
  }

  // ------------------------------------------------------------ 触屏（虚拟摇杆 + 拖动视角 + 按钮）
  _bindTouch() {
    const e = this.els;
    if (!e.touchEl || !e.joy || !e.look) return;
    this._touch = { joy: null, look: null, lookX: 0, lookY: 0, fire: null, scope: null };
    const joyMove = (ev) => {
      const r = e.joy.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const rad = r.width * 0.36;
      let nx = clamp((ev.clientX - cx) / rad, -1, 1);
      let ny = clamp((ev.clientY - cy) / rad, -1, 1);
      const len = Math.hypot(nx, ny);
      if (len > 1) { nx /= len; ny /= len; }
      this.touchMove.x = nx; this.touchMove.y = ny;
      if (e.joyKnob) e.joyKnob.style.transform = `translate(${(nx * rad * 0.78).toFixed(1)}px, ${(ny * rad * 0.78).toFixed(1)}px)`;
    };
    const joyEnd = () => {
      this._touch.joy = null;
      this.touchMove.x = 0; this.touchMove.y = 0;
      if (e.joyKnob) e.joyKnob.style.transform = 'translate(0px, 0px)';
      e.joy.classList.remove('active');
    };
    e.joy.addEventListener('pointerdown', (ev) => {
      if (this.state !== 'playing') return;
      ev.preventDefault();
      this._touch.joy = ev.pointerId;
      e.joy.classList.add('active');
      joyMove(ev);
    });
    e.joy.addEventListener('pointermove', (ev) => { if (this._touch.joy === ev.pointerId) { ev.preventDefault(); joyMove(ev); } });
    e.joy.addEventListener('pointerup', (ev) => { if (this._touch.joy === ev.pointerId) joyEnd(); });
    e.joy.addEventListener('pointercancel', (ev) => { if (this._touch.joy === ev.pointerId) joyEnd(); });

    e.look.addEventListener('pointerdown', (ev) => {
      if (this.state !== 'playing') return;
      ev.preventDefault();
      this._touch.look = ev.pointerId;
      this._touch.lookX = ev.clientX; this._touch.lookY = ev.clientY;
    });
    e.look.addEventListener('pointermove', (ev) => {
      if (this._touch.look !== ev.pointerId || this.state !== 'playing') return;
      ev.preventDefault();
      const dx = ev.clientX - this._touch.lookX;
      const dy = ev.clientY - this._touch.lookY;
      this._touch.lookX = ev.clientX; this._touch.lookY = ev.clientY;
      const k = 1.35;
      this._applyLook(clamp(dx * k, -160, 160), clamp(dy * k, -160, 160));
    });
    const lookEnd = (ev) => { if (this._touch.look === ev.pointerId) this._touch.look = null; };
    e.look.addEventListener('pointerup', lookEnd);
    e.look.addEventListener('pointercancel', lookEnd);

    const press = (el, down, up) => {
      if (!el) return;
      el.addEventListener('pointerdown', (ev) => { if (this.state !== 'playing') return; ev.preventDefault(); el.classList.add('down'); down(ev); });
      const end = (ev) => { el.classList.remove('down'); if (up) up(ev); };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('pointerleave', (ev) => { if (this._touch.fire === ev.pointerId || this._touch.scope === ev.pointerId) end(ev); });
    };
    press(e.tFire, (ev) => {
      this._touch.fire = ev.pointerId;
      this.trigger = true;
      const w = this.weapons[this.cur];
      if (w && w.kind === 'gun' && !w.ammo.auto) this._trySemiFire();
    }, () => { this.trigger = false; this._touch.fire = null; });
    press(e.tScope, (ev) => { this._touch.scope = ev.pointerId; this.triggerRight = true; }, () => { this.triggerRight = false; this._touch.scope = null; });
    press(e.tReload, () => this._startReload());
    // 按帧保持几帧再松开（用 setTimeout 在低帧率手机上可能在下一帧前就过期，跳不起来）
    press(e.tJump, () => { this.keys.Space = true; this._jumpHold = 4; });
    press(e.tSwap, () => this._cycleWeapon(1));
    press(e.tInspect, () => this._startInspect());
  }

  _setupTouch() {
    const force = /[?&]touch=1/.test(location.search);
    let coarse = false;
    try { coarse = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || (('ontouchstart' in window) && navigator.maxTouchPoints > 0); } catch { coarse = false; }
    const on = force || coarse;
    this.touchEnabled = on;
    this.root.classList.toggle('touch', on);
    if (this.els.touchEl) this.els.touchEl.hidden = !on;
  }

  // ------------------------------------------------------------ 入口 / 退出
  async start(mode = 'training') {
    if (this.state === 'playing' || this.state === 'paused' || this.state === 'loading' || this.state === 'ended') return;
    const m = MODE_CFG[mode] ? mode : 'training';
    const needLoad = !this.loaded || this.mode !== m;
    this.root.hidden = false;
    this.root.classList.remove('playing', 'scoped');
    this.mode = m;
    this.root.classList.toggle('mode-training', m === 'training');
    this.root.classList.toggle('mode-battle', m === 'battle');
    this._showResult(null);
    this._applyModeUi();
    this._setupTouch();
    if (!needLoad) {
      this.state = 'ready';
      this._resetSessionForMode();
      this._showOverlay('start');
      this._renderOnce();
      if (!this._raf) { this._lastT = 0; this._raf = requestAnimationFrame(this._frame); }
      return;
    }
    this.state = 'loading';
    this.loadError = null;
    this._showOverlay('loading');
    this._setLoad(0, m === 'battle' ? '正在载入对战图（森林前哨 × 小镇机场）…' : '正在载入四区整合训练基地…');
    try {
      if (this.loaded) { this._unloadWorld(); this.loaded = false; }
      await this._loadAll(m);
      this.loaded = true;
      this.state = 'ready';
      this._resetSessionForMode();
      this._showOverlay('start');
      this.root.classList.toggle('cross-dot', this.settings.crosshair === 'dot');
      this.root.classList.toggle('cross-t', this.settings.crosshair === 't');
      this.root.classList.toggle('cross-thick', this.settings.crosshair === 'thick');
      this._resize();
      this._renderOnce();
      if (!this._raf) { this._lastT = 0; this._raf = requestAnimationFrame(this._frame); }
      this._maybeStartBgm();
    } catch (err) {
      console.error('[training] load failed', err);
      this.loadError = String((err && err.message) || err);
      this.state = 'idle';
      const tip = this.els.loadTip;
      if (tip) { tip.textContent = '载入失败：' + this.loadError.slice(0, 120); tip.style.color = 'rgb(240,110,96)'; }
    }
  }

  stop() {
    if (document.pointerLockElement === this.canvas) { try { document.exitPointerLock(); } catch { /* ignore */ } }
    this._debugLock = false;
    this.state = 'idle';
    this.root.hidden = true;
    this.root.classList.remove('playing', 'scoped', 'low-hp');
    this._resetDamageFx();
    this._showOverlay(null);
    this._showResult(null);
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    this._clearInput();
    this._bgmVolume(0);
  }

  _resetDamageFx() {
    this._dmgFlash = 0; this._shake = 0; this._hitDirT = 0; this._lowHpBeat = 0;
    this.root.classList.remove('low-hp');
    if (this.els.dmg) this.els.dmg.style.opacity = '0';
    if (this.els.dmgDir) this.els.dmgDir.style.opacity = '0';
    if (this.els.hp) this.els.hp.classList.remove('hit');
  }

  _applyModeUi() {
    const battle = this.mode === 'battle';
    if (battle) this._drillOn = false;
    if (this.els.startTitle) this.els.startTitle.textContent = battle ? '前哨遭遇战' : '实弹训练';
    if (this.els.hp) this.els.hp.hidden = !battle;
    if (this.els.wave) this.els.wave.hidden = !battle;
    if (this.els.drills) this.els.drills.hidden = battle;
    if (this.els.drillTimer) this.els.drillTimer.hidden = battle || !this._drillOn;
    if (this.els.startLead) {
      this.els.startLead.innerHTML = battle
        ? '穿过停机坪与木栅缺口进入<b>森林前哨</b>，肃清 3 波敌人。敌人会转身瞄准并还击：利用木屋、集装箱与机库做掩体，<b>爆头 ×4</b>，连击加分，阵亡即告负。'
        : '以罗盘广场为枢纽：<b>东</b>进实弹靶场（10 / 25 / 50 m 钢靶），<b>北</b>入激光对战馆，<b>西</b>进机甲机库，<b>南</b>穿山城广场。先选一个课目（或自由练习）：钢靶与人形靶都能打，越远分越高，精准 / 部位按倍率加分，连续命中还有连击加成。';
    }
    this._renderDrills();
  }

  // ------------------------------------------------------------ 训练课目
  setDrill(key) {
    if (!DRILLS[key] || this.mode === 'battle') return;
    if (this.state === 'playing' || this.state === 'paused') return;
    this.drillKey = key;
    if (this.els.drills) for (const b of this.els.drills.querySelectorAll('[data-drill]')) b.classList.toggle('on', b.dataset.drill === key);
    if (this.els.startBtn) this.els.startBtn.textContent = key === 'free' ? '点击开始训练' : `开始课目 · ${DRILLS[key].name}`;
  }

  _renderDrills() {
    const box = this.els.drills;
    if (!box) return;
    box.innerHTML = '';
    for (const key of DRILL_ORDER) {
      const d = DRILLS[key];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tr-drill-btn' + (key === this.drillKey ? ' on' : '');
      b.dataset.drill = key;
      const bb = document.createElement('b'); bb.textContent = d.name;
      const sm = document.createElement('small'); sm.textContent = d.desc;
      b.append(bb, sm);
      box.appendChild(b);
    }
    if (this.els.startBtn) this.els.startBtn.textContent = this.drillKey === 'free' ? '点击开始训练' : `开始课目 · ${DRILLS[this.drillKey].name}`;
  }

  _gradeFor(cfg) {
    const g = (cfg && cfg.grades) || {};
    const sc = this.stats.score;
    if (sc >= (g.S || 0)) return 'S';
    if (sc >= (g.A || 0)) return 'A';
    if (sc >= (g.B || 0)) return 'B';
    return 'C';
  }

  // 进入课目：按课目裁剪可打目标 / 生成移动靶 / 传送进馆
  _startDrill() {
    this._resetTargets();
    this._resetFigures();
    const cfg = DRILLS[this.drillKey] || DRILLS.free;
    this._drill = cfg;
    this._drillOn = cfg.dur > 0;
    this._drillT = cfg.dur || 0;
    this._lastGrade = null;
    const laser = cfg.tier === 'laser';
    const tier = laser ? null : (cfg.tier || null);
    for (const tg of this.targets) tg.group.visible = (tier == null ? true : tg.dist.d === tier) || laser === false && tier == null;
    if (laser) for (const tg of this.targets) tg.group.visible = false;
    for (const fg of this.figures) fg.pivot.visible = !laser && tier == null;
    for (const lt of this._laserTargets) lt.group.visible = laser;
    if (laser) {
      this._ensureLaserTargets();
      for (const lt of this._laserTargets) { lt.group.visible = true; lt.hitCd = 0; }
      const p = this.player;
      p.pos.set(LASER_SPAWN.x, this._floorAt(LASER_SPAWN.x, LASER_SPAWN.z, 10), LASER_SPAWN.z);
      p.vel.set(0, 0, 0); p.yaw = LASER_SPAWN.yaw * DEG; p.pitch = 0; p.onGround = true;
      this._hudCache = {};
    }
    if (this._drillOn) {
      this._showNotice(`${cfg.name} · ${cfg.dur} 秒 · ${cfg.desc.replace(/^30 秒 · /, '')}`, 3.2);
      this._playSfx('tutorial', 0.55, 1.05);
    }
    if (this.els.drillTimer) {
      this.els.drillTimer.hidden = !this._drillOn;
      this.els.drillTimer.textContent = this._drillOn ? `${cfg.name} · ${this._drillT.toFixed(1)}s` : '';
    }
    this._hudCache.drill = null;
  }

  _clearDrillFx() {
    this._drillOn = false; this._drillT = 0; this._drill = null; this._lastGrade = null;
    for (const tg of this.targets) tg.group.visible = true;
    for (const fg of this.figures) fg.pivot.visible = true;
    for (const lt of this._laserTargets) lt.group.visible = false;
    if (this.els.drillTimer) { this.els.drillTimer.hidden = true; this.els.drillTimer.textContent = ''; }
  }

  _endDrill() {
    if (!this._drillOn || this.state !== 'playing') return;
    this._drillOn = false;
    const cfg = this._drill || DRILLS.free;
    const grade = this._gradeFor(cfg);
    this._lastGrade = grade;
    this._record('drill');
    this.state = 'ended';
    if (document.pointerLockElement === this.canvas) { try { document.exitPointerLock(); } catch { /* ignore */ } }
    this._debugLock = false;
    this.root.classList.remove('playing', 'scoped');
    this._clearInput();
    this._bgmVolume(0.06);
    this._playSfx(grade === 'C' ? 'tutorial' : 'achievement', 0.72, grade === 'S' ? 1.16 : 1.0);
    this._showDrillResult();
    this._renderOnce();
    this._hudCache.drill = null;
    this._hudTick(0);
  }

  _showDrillResult() {
    const el = this.els.result;
    if (!el) return;
    const cfg = this._drill || DRILLS.free;
    const s = this.stats;
    const grade = this._lastGrade || this._gradeFor(cfg);
    const acc = s.shots > 0 ? Math.round((s.hits / s.shots) * 100) : 0;
    el.hidden = false;
    el.classList.remove('lose');
    el.classList.add('win');
    if (this.els.resTag) this.els.resTag.textContent = 'DRILL RESULT · 课目结算';
    if (this.els.resTitle) this.els.resTitle.textContent = `${cfg.name} · 评级 ${grade}`;
    if (this.els.resSub) this.els.resSub.textContent = `限时 ${cfg.dur} 秒 · 命中率 ${acc}% · 击倒 ${s.knocked} · 连击最高 ×${Math.max(1, this._maxStreak || this.streak)}`;
    if (this.els.resStats) {
      this.els.resStats.innerHTML =
        `<div><span>评级 GRADE</span><b class="amber res-grade">${grade}</b></div>` +
        `<div><span>总分 SCORE</span><b class="amber">${s.score}</b></div>` +
        `<div><span>击倒 TARGETS</span><b>${s.knocked}</b></div>` +
        `<div><span>命中率 ACC</span><b>${acc}%</b></div>`;
    }
  }

  _record(result) {
    if (this._recorded) return;
    const s = this.stats;
    if (this.mode === 'training') {
      if (s.shots === 0 && s.knocked === 0) return;
      this._recorded = true;
      const cfg = this._drill && this._drill.dur > 0 ? this._drill : null;
      const grade = cfg ? this._lastGrade : null;
      const xp = Math.round(s.score * 0.5 + s.knocked * 2 + (grade ? (DRILL_GRADE_XP[grade] || 0) : 0));
      const label = cfg
        ? `训练场 · ${cfg.name} · ${grade ? '评级 ' + grade : '未完成'} · ${s.score} 分`
        : `训练场 · 自由练习 · ${s.score} 分 · 击倒 ${s.knocked}`;
      if (typeof this.opts.onMatch === 'function') {
        this.opts.onMatch({ label, kills: s.knocked, deaths: 0, score: s.score, xp, result: 'draw', ts: Date.now() });
      }
    } else {
      this._recorded = true;
      const win = result === 'win';
      const xp = Math.round(s.score * 0.3 + (win ? 80 : 20));
      if (typeof this.opts.onMatch === 'function') {
        this.opts.onMatch({ label: `对战图 · 前哨遭遇战 · ${win ? '胜利' : '阵亡'} · ${s.score} 分`, kills: this._kills || 0, deaths: win ? 0 : 1, score: s.score, xp, result: win ? 'win' : 'loss', ts: Date.now() });
      }
    }
  }

  _exit() {
    if (this.mode === 'battle') this._record(this._battleOver && this._battleWon ? 'win' : 'loss');
    else this._record('draw');
    if (typeof this.opts.onExit === 'function') this.opts.onExit();
  }

  _showResult(which) {
    const el = this.els.result;
    if (!el) return;
    if (!which) { el.hidden = true; return; }
    const win = which === 'win';
    const s = this.stats;
    const acc = s.shots > 0 ? Math.round((s.hits / s.shots) * 100) : 0;
    el.hidden = false;
    el.classList.toggle('win', win);
    el.classList.toggle('lose', !win);
    if (this.els.resTag) this.els.resTag.textContent = 'MISSION RESULT';
    if (this.els.resTitle) this.els.resTitle.textContent = win ? '哨站肃清' : '训练员阵亡';
    if (this.els.resSub) this.els.resSub.textContent = win ? `三波敌人全部击倒 · 用时 ${(this._simT || 0).toFixed(0)} 秒` : `倒在 ${this.mode === 'battle' ? BATTLE_TIPS[this.zone ? this.zone.id : 'site'] ? '第 ' + Math.max(1, this._wave) + ' 波' : '战场' : '战场'}`;
    if (this.els.resStats) {
      this.els.resStats.innerHTML =
        `<div><span>总分 SCORE</span><b class="amber">${s.score}</b></div>` +
        `<div><span>击倒敌人</span><b>${this._kills || 0}</b></div>` +
        `<div><span>命中率</span><b>${acc}%</b></div>` +
        `<div><span>波次</span><b>${Math.min(this._wave || 1, this._waveMax || 3)} / ${this._waveMax || 3}</b></div>`;
    }
  }

  _playAgain() {
    if (this.state !== 'ended') return;
    this._showResult(null);
    this._resetSessionForMode();
    this._applyModeUi();
    this.state = 'ready';
    this._showOverlay('start');
    this._renderOnce();
    this._onStartClick();
  }

  _showOverlay(which) {
    this.els.loading.hidden = which !== 'loading';
    this.els.start.hidden = which !== 'start';
    this.els.pause.hidden = which !== 'pause';
    if (which === 'pause') this._renderPauseStats();
  }

  _onStartClick() {
    if (this.state !== 'ready' && this.state !== 'paused') return;
    this._unlockAudio();
    this._playUi('ui_click', 0.6);
    // 触屏没有 Pointer Lock：直接开打（_debugLock 防止 lockchange 误判暂停）
    if (this.touchEnabled) { this._debugLock = true; this._beginPlay(); return; }
    if (typeof this.canvas.requestPointerLock === 'function') {
      try {
        const p = this.canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => this._onLockError());
      } catch { this._onLockError(); }
    } else {
      this._onLockError();
    }
  }

  _beginPlay() {
    const fresh = this.state === 'ready';
    this.state = 'playing';
    this.root.classList.add('playing');
    this._showOverlay(null);
    this._clearInput();
    this._lastT = 0;
    this._lastDamageT = this._simT;
    if (fresh) {
      if (this.mode === 'battle') this._startWave(1);
      else this._startDrill();
    }
    this._updateBattleHud(true);
    this._hudCache = {};
    this._hudTick(0);
    this._bgmVolume(0.16);
    const z = this.zone || this._zoneAt(this.player.pos.x, this.player.pos.z);
    if (z) {
      const tip = this.mode === 'battle' ? (BATTLE_TIPS[z.id] || '') : (ZONE_TIPS[z.id] || '');
      if (tip) this._showNotice(tip, 3.8);
    }
  }

  _enterPause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.root.classList.remove('playing', 'scoped');
    this._clearInput();
    this._showOverlay('pause');
    this._renderOnce();
    this._bgmVolume(0.05);
  }

  _clearInput() {
    this.keys = {};
    this.trigger = false;
    this.triggerRight = false;
    this.touchMove.x = 0; this.touchMove.y = 0;
    this._jumpHold = 0;
    if (this._touch) { this._touch.joy = null; this._touch.look = null; this._touch.fire = null; this._touch.scope = null; }
    if (this.els.joyKnob) this.els.joyKnob.style.transform = 'translate(0px, 0px)';
    this.player.vel.x = 0;
    this.player.vel.z = 0;
  }

  _exitDebug(done) {
    // 仅调试 / 无 Pointer Lock 环境：直接进入游玩
    if (done) this._beginPlay();
  }

  // 调试入口（无鼠标锁定环境 / 自动化验证）
  debugPlay() { this._debugLock = true; this._lockSkip = 0; this._unlockAudio(); if (this.state === 'ready' || this.state === 'paused') this._beginPlay(); }
  debugWalk(x, z, yawDeg, seconds = 3, keysOverride = null) {
    const p = this.player;
    p.pos.set(x, this._floorAt(x, z, 10), z);
    p.vel.set(0, 0, 0); p.onGround = true; p.crouch = false; p.yaw = yawDeg * DEG; p.pitch = 0;
    this.keys = Object.assign({ KeyW: true }, keysOverride || {});
    const steps = Math.round(seconds / 0.02);
    for (let i = 0; i < steps; i += 1) this._updateMove(0.02);
    this.keys = {};
    p.vel.set(0, 0, 0);
    p.pos.y = this._floorAt(p.pos.x, p.pos.z, p.pos.y + 0.5);
    const zn = this._zoneAt(p.pos.x, p.pos.z);
    return { x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2), zone: zn ? zn.id : null };
  }
  debugInspect() { if (this.state === 'playing') this._startInspect(); }
  debugPause() { this._enterPause(); }
  debugKey(code, down) {
    const ev = { code, repeat: false, preventDefault() {} };
    this._handleKey(ev, down);
  }
  debugMouse(dx, dy) { if (this.state === 'playing') this._applyLook(dx, dy); }
  debugTeleport(x, z, yawDeg = null, pitchDeg = 0) {
    const p = this.player;
    p.pos.set(x, 0, z);
    p.pos.y = this._floorAt(x, z, 10);
    p.vel.set(0, 0, 0);
    p.onGround = true;
    if (yawDeg !== null) p.yaw = yawDeg * DEG;
    p.pitch = pitchDeg * DEG;
    this.recoil.pitch = 0; this.recoil.yaw = 0;
  }
  debugAimAt(tx, ty, tz) {
    const p = this.player;
    const ex = p.pos.x, ey = p.pos.y + p.eye, ez = p.pos.z;
    const dx = tx - ex, dy = ty - ey, dz = tz - ez;
    p.yaw = Math.atan2(-dx, -dz);
    p.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.45, 1.45);
    this.recoil.pitch = 0; this.recoil.yaw = 0;
  }
  debugFire() { if (this.state === 'playing') this._fire(); }
  debugSim(seconds) {
    const steps = Math.round(seconds / 0.02);
    for (let i = 0; i < steps; i += 1) this._updateMove(0.02);
    const zn = this._zoneAt(this.player.pos.x, this.player.pos.z);
    return { x: +this.player.pos.x.toFixed(2), y: +this.player.pos.y.toFixed(2), z: +this.player.pos.z.toFixed(2), zone: zn ? zn.id : null };
  }
  debugDamage(n) { this._damagePlayer(n); return this.hp; }
  debugSetDrill(k) { this.setDrill(k); return this.drillKey; }
  debugDrillEnd() { if (this._drillOn) { this._drillT = 0.01; } return this._drillT; }
  debugTierTargets(tier) {
    // 激光课目：把所有移动靶移到玩家正前方近处，供自动化验证命中（返回数量）
    return this._laserTargets.filter((l) => l.group.visible).length;
  }
  debugTickBattle(dt = 0.05) { this._simT += dt; this._updateBattle(dt); return { hp: Math.round(this.hp), alive: this._aliveCount(), wave: this._wave, over: this._battleOver }; }
  debugKill(postIndex) {
    const en = this.enemies.find((e) => e.post === postIndex);
    if (!en || !en.alive) return false;
    while (en.alive) this._hitEnemy(en, en.height * 0.5, new THREE.Vector3(en.x, en.y + 1, en.z), 0, 1, false);
    return true;
  }
  debugSwitch(key) { if (this.state === 'playing') this._switchTo(key, true); }
  debugState() {
    const p = this.player;
    return {
      state: this.state, loaded: this.loaded,
      pos: [+p.pos.x.toFixed(2), +p.pos.y.toFixed(2), +p.pos.z.toFixed(2)],
      yaw: +(p.yaw / DEG).toFixed(1), pitch: +(p.pitch / DEG).toFixed(1),
      onGround: p.onGround, crouch: p.crouch, eye: +p.eye.toFixed(2),
      zone: this.zone ? this.zone.id : null,
      score: this.stats.score, hits: this.stats.hits, shots: this.stats.shots, knocked: this.stats.knocked,
      streak: this.streak, best: this.stats.best, cur: this.cur, mag: this.mags[this.cur],
      reloading: +this.wstate.reloading.toFixed(2), switching: +this.wstate.switching.toFixed(2),
      inspecting: +this._inspectT.toFixed(2), scopePass: this._scopePass || 0, sfx: Object.assign({}, this._sfxPlays),
      heat: +this.wstate.heat.toFixed(2), scoped: this.scoped, fov: +this.camera?.fov?.toFixed(1),
      targetsDown: this.targets.filter((t) => t.down).length, figures: (this.figures || []).length,
      figuresDown: (this.figures || []).filter((f) => f.down).length, frames: this._frameCount || 0,
      vmVisible: !!(this.vmSlots && this.vmSlots[this.cur] && this.vmSlots[this.cur].visible),
      overlay: this.els.start.hidden ? (this.els.pause.hidden ? (this.els.loading.hidden ? ((this.els.result && !this.els.result.hidden) ? 'result' : 'none') : 'loading') : 'pause') : 'start',
      colliders: this.colliders ? this.colliders.length : 0,
      mode: this.mode, hp: Math.round(this.hp), wave: this._wave, waveMax: this._waveMax, alive: this._aliveCount(),
      enemies: this.enemies.length, kills: this._kills, drawCalls: this._drawCalls || 0, triangles: this._triangles || 0,
      perf: this.perf || null, sprinting: !!this._sprinting, touchEnabled: this.touchEnabled,
      reserve: this.reserve ? (this.reserve[this.cur] || 0) : 0, pickups: this.pickups ? this.pickups.length : 0,
      enemiesMoving: (this.enemies || []).filter((e) => e.active && e.alive && e.moving).length,
      enemyPos: (this.enemies || []).map((e) => [e.post, +e.x.toFixed(1), +e.z.toFixed(1)]),
      drill: this.drillKey, drillOn: !!this._drillOn, drillT: +(+this._drillT.toFixed(1)), grade: this._lastGrade,
      visibleTargets: this.targets.filter((t) => t.group.visible).length, laserTargets: this._laserTargets.filter((l) => l.group.visible).length,
      shake: +(this._shake || 0).toFixed(2), dmgFlash: +(this._dmgFlash || 0).toFixed(2), hitDir: +(this._hitDirT || 0).toFixed(2),
      hitDirAngle: Math.round(this._hitDirAngle || 0), lowHp: this.root.classList.contains('low-hp'),
      audioOk: !!(this.audio && this.audio.ok), buffers: this.audio ? Object.keys(this.audio.buffers).length : 0,
      sndReady: this._sndReady || 0, bgm: !!this._bgmNode,
      error: this.loadError || null,
    };
  }

  // ------------------------------------------------------------ 键鼠
  _handleKey(e, down) {
    const code = e.code;
    if (this.state === 'ready' || this.state === 'paused') {
      if (down && (code === 'Enter' || code === 'NumpadEnter')) {
        if (e.preventDefault) e.preventDefault();
        this._onStartClick();
      }
      return;
    }
    if (this.state !== 'playing') return;
    if (down && e.repeat) return;
    this.keys[code] = down;
    if (!down) return;
    if (code === 'KeyR') this._startReload();
    else if (code === 'KeyF') this._startInspect();
    else if (code === 'KeyQ') this._cycleWeapon(-1);
    else if (code === 'KeyE') this._cycleWeapon(1);
    else if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') {
      const eq = this._equipped || [];
      const key = eq[Number(code.slice(5)) - 1];
      if (key) this._switchTo(key);
    }
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code) && e.preventDefault) e.preventDefault();
  }

  _handleMouse(e, down) {
    if (this.state !== 'playing') return;
    if (down) {
      if (e.button === 0) {
        this.trigger = true;
        const w = this.weapons[this.cur];
        if (w && w.kind === 'gun' && !w.ammo.auto) this._trySemiFire();
      } else if (e.button === 2) {
        this.triggerRight = true;
      }
    } else {
      if (e.button === 0) this.trigger = false;
      else if (e.button === 2) this.triggerRight = false;
    }
    if (e.preventDefault) e.preventDefault();
  }

  _applyLook(dx, dy) {
    const sens = SENS_BASE * (this.settings.sensitivity / 40) * this._zoomScale;
    const p = this.player;
    p.yaw -= dx * sens;
    p.pitch = clamp(p.pitch - dy * sens, -1.45, 1.45);
    this._muzzleDX += dx;
    this._muzzleDY += dy;
  }

  // ------------------------------------------------------------ 载入
  _setLoad(frac, tip) {
    const pct = Math.round(clamp(frac, 0, 1) * 100);
    if (this.els.loadFill) this.els.loadFill.style.width = pct + '%';
    if (this.els.loadPct) this.els.loadPct.textContent = pct + '%';
    if (tip && this.els.loadTip) { this.els.loadTip.textContent = tip; this.els.loadTip.style.color = ''; }
  }

  async _loadAll(mode) {
    if (!this.data || !this.data.weapons || !this.data.weapons.catalog) throw new Error('缺少武器数据');
    if (!this.renderer) this._initGL();
    if (!this._audioStarted) { this._audioStarted = true; this._initAudio(); }
    const cfg = MODE_CFG[mode] || MODE_CFG.training;
    const battle = mode === 'battle';
    if (!this.weapons.ak) {
      const catalog = this.data.weapons.catalog;
      for (const key of WEAPON_ORDER) {
        const c = catalog[key];
        if (!c) continue;
        this.weapons[key] = {
          key, name: c.name, cn: c.cn, kind: c.kind, slot: c.slot,
          ammo: c.ammo || null, damage: c.damage || 0, recoil: c.recoil || null, spread: c.spread || null,
          zoomFov: c.zoomFov || null, sfx: WEAPON_VIEW[key].sfx, label: WEAPON_VIEW[key].label,
          magSize: c.ammo ? c.ammo.mag_size : 0,
        };
        this.mags[key] = c.ammo ? c.ammo.mag_size : 0;
      }
    }
    this.cur = 'ak';

    // 布局数据（训练场 / 对战图各一份）
    const res = await fetch(cfg.layout, { cache: 'no-cache' });
    if (!res.ok) throw new Error(cfg.layout + ' HTTP ' + res.status);
    const layout = await res.json();
    this.layout = layout;
    this.colliders = layout.colliders || [];
    this.floors = layout.floors || [];
    this.bestKey = cfg.bestKey;

    const loader = new GLTFLoader();
    // 地图（占进度 0-66%）
    const gltf = await new Promise((resolve, reject) => {
      loader.load(cfg.map, resolve, (ev) => {
        if (ev && ev.total) this._setLoad((ev.loaded / ev.total) * 0.66, battle ? '正在载入对战图…' : '正在载入四区整合地图…');
      }, reject);
    });
    const map = gltf.scene;
    map.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false; o.receiveShadow = false;
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) { if (m.envMapIntensity !== undefined) m.envMapIntensity = 1.0; }
        }
      }
    });
    this.scene.add(map);
    this.mapRoot = map;
    // 先把可动 / 可击倒的人形节点从地图里摘出，再把剩余静态网格按材质合并
    if (battle) this._buildEnemies();
    else this._buildFigures();
    try {
      const opt = optimizeStatic(this.mapRoot);
      this.scene.remove(this.mapRoot);
      this.scene.add(opt.root);
      this.mapRoot = opt.root;
      this.perf = { before: opt.before, after: opt.after, materials: opt.materials, tris: opt.tris, kept: opt.kept };
    } catch (err) {
      console.warn('[training] optimizeStatic failed', err);
      this.perf = { before: 0, after: 0, materials: 0, tris: 0, kept: 0 };
    }

    // 武器第一人称模型（只在首次加载）
    if (!this.vmSlots || !Object.keys(this.vmSlots).length) {
      const total = WEAPON_ORDER.length;
      let done = 0;
      await Promise.all(WEAPON_ORDER.map(async (key) => {
        try {
          const g = await loader.loadAsync('./models/' + WEAPON_VIEW[key].file);
          this._buildViewModelSlot(key, g.scene);
        } catch (err) {
          console.warn('[training] viewmodel load failed', key, err);
        }
        done += 1;
        this._setLoad(0.66 + (done / total) * 0.24, '正在装配武器模型…');
      }));
    } else {
      this._setLoad(0.9, '正在装配武器模型…');
    }
    this._setLoad(0.94, battle ? '正在布置敌人岗哨…' : '正在架设钢靶…');
    if (!this._fxBuilt) { this._buildEffects(); this._fxBuilt = true; }
    this._buildTargets();
    this._built = true;
    this._setLoad(1, '就绪');
  }

  _unloadWorld() {
    const kill = (obj) => { if (obj) this.scene.remove(obj); };
    for (const tg of this.targets) kill(tg.group);
    this.targets = [];
    for (const fg of this.figures) kill(fg.pivot);
    this.figures = [];
    for (const en of this.enemies) kill(en.pivot);
    this.enemies = []; this._enemyTemplates = {};
    for (const lt of this._laserTargets) kill(lt.group);
    this._laserTargets = []; this._drillFxBuilt = false;
    if (this.mapRoot) {
      this.mapRoot.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
      kill(this.mapRoot);
      this.mapRoot = null;
    }
    this._clearPickups();
    this.floors = []; this.colliders = []; this.zone = null;
  }

  _initGL() {
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this._qualityCap()));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;

    const scene = new THREE.Scene();
    this.scene = scene;
    scene.background = makeBackground();
    scene.fog = new THREE.Fog(0x0e1724, 70, 240);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.8;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x2b2620, 0.32));
    const sun = new THREE.DirectionalLight(0xfff0dc, 1.12);
    sun.position.set(40, 85, 28);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x86aaff, 0.45);
    rim.position.set(-35, 42, -45);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.03, 520);
    camera.rotation.order = 'YXZ';
    scene.add(camera);
    this.camera = camera;

    this.vm = new THREE.Group();
    this.vm.name = 'viewmodel';
    camera.add(this.vm);
    this.vmSlots = {};

    // 画中画倍镜：主相机永远保持 BASE_FOV（镜外不放大），
    // 另用一台 zoom 相机把放大画面渲染到方形 RT，再以圆形网格盖到屏幕中央。
    const SSR = 768;
    this.scopeRT = new THREE.WebGLRenderTarget(SSR, SSR, { depthBuffer: true, stencilBuffer: false });
    this.scopeRT.texture.minFilter = THREE.LinearFilter;
    this.scopeRT.texture.magFilter = THREE.LinearFilter;
    this.scopeRT.texture.generateMipmaps = false;
    this.scopeCam = new THREE.PerspectiveCamera(18, 1, 0.03, 520);
    this.scopeCam.rotation.order = 'YXZ';
    this.scopeScene = new THREE.Scene();
    this.scopeOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.scopeMesh = new THREE.Mesh(
      new THREE.CircleGeometry(0.84, 72),
      new THREE.MeshBasicMaterial({ map: this.scopeRT.texture, depthTest: false, depthWrite: false }),
    );
    this.scopeMesh.frustumCulled = false;
    this.scopeScene.add(this.scopeMesh);
  }

  _qualityCap() {
    const q = this.settings.quality || 'medium';
    return q === 'low' ? 1 : q === 'high' ? 2 : 1.25;
  }

  // 画质档位：切渲染倍率（低 1.0 / 中 1.25 / 高 2.0，上限受设备 DPR 约束）
  applyQuality() {
    if (!this.renderer) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this._qualityCap()));
    this._resize();
    if (this.state === 'playing' || this.state === 'ready' || this.state === 'paused') this._renderOnce();
  }

  _resize() {
    if (!this.renderer) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    const a = w / h;
    if (this.camera) { this.camera.aspect = a; this.camera.updateProjectionMatrix(); }
    if (this.scopeOrtho) {
      this.scopeOrtho.left = -a; this.scopeOrtho.right = a; this.scopeOrtho.top = 1; this.scopeOrtho.bottom = -1;
      this.scopeOrtho.updateProjectionMatrix();
    }
    if (this.scopeMesh) this.scopeMesh.scale.setScalar(Math.min(1, (a * 0.94) / 0.84));
  }

  _initAudio() {
    this._audioUnlocked = false;
    const AC = window.AudioContext || window.webkitAudioContext;
    const a = { ctx: null, ok: false, buffers: {}, master: null, sfxGain: null, wetGain: null, bgmGain: null };
    this.audio = a;
    if (!AC) return;
    try {
      const ctx = new AC();
      a.ctx = ctx;
      const master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination);
      const sfxGain = ctx.createGain(); sfxGain.gain.value = 0.9; sfxGain.connect(master);
      // 简易室内混响：噪声脉冲响应，按区域切换湿度（对战馆 / 机库更湿）
      const conv = ctx.createConvolver();
      const len = Math.floor(ctx.sampleRate * 0.85);
      const imp = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch += 1) {
        const d = imp.getChannelData(ch);
        for (let i = 0; i < len; i += 1) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
      conv.buffer = imp;
      const wetGain = ctx.createGain(); wetGain.gain.value = 0.07;
      sfxGain.connect(conv); conv.connect(wetGain); wetGain.connect(master);
      const bgmGain = ctx.createGain(); bgmGain.gain.value = 0; bgmGain.connect(master);
      a.master = master; a.sfxGain = sfxGain; a.wetGain = wetGain; a.bgmGain = bgmGain; a.ok = true;
      this._sndTotal = SFX_NAMES.length;
      this._loadAudio();
    } catch (err) {
      console.warn('[training] audio init failed', err);
      a.ok = false;
    }
  }

  async _loadAudio() {
    const a = this.audio;
    if (!a || !a.ctx) return;
    const ctx = a.ctx;
    await Promise.all(SFX_NAMES.map(async (name) => {
      try {
        const res = await fetch('./sfx/' + name + '.wav');
        if (!res.ok) return;
        const ab = await res.arrayBuffer();
        const buf = await new Promise((resolve) => { try { ctx.decodeAudioData(ab, resolve, () => resolve(null)); } catch { resolve(null); } });
        if (buf) { a.buffers[name] = buf; this._sndReady += 1; }
      } catch { /* ignore */ }
    }));
    this._maybeStartBgm();
  }

  _maybeStartBgm() {
    const a = this.audio;
    if (!a || !a.ok || !a.buffers.bgm || this._bgmNode) return;
    try {
      const src = a.ctx.createBufferSource();
      src.buffer = a.buffers.bgm; src.loop = true;
      const g = a.ctx.createGain(); g.gain.value = 0;
      src.connect(g); g.connect(a.master);
      src.start();
      this._bgmNode = src; this._bgmGain = g;
      this._bgmVolume(this.state === 'playing' ? 0.16 : 0);
    } catch { /* ignore */ }
  }

  _bgmVolume(v) {
    const a = this.audio;
    if (!this._bgmGain || !a || !a.ctx) return;
    try { this._bgmGain.gain.setTargetAtTime(v * (this.settings.volume ?? 1), a.ctx.currentTime, 0.25); } catch { /* ignore */ }
  }

  _unlockAudio() {
    this._audioUnlocked = true;
    const a = this.audio;
    if (a && a.ctx && a.ctx.state === 'suspended') { try { const p = a.ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ } }
    this._maybeStartBgm();
    this._bgmVolume(this.state === 'paused' ? 0.05 : this.state === 'playing' ? 0.16 : 0);
  }

  _playSfx(name, vol = 1, rate = 1, delay = 0, bus = 'sfx') {
    this._sfxPlays[name] = (this._sfxPlays[name] || 0) + 1;
    const a = this.audio;
    if (!a || !a.ok || !a.buffers[name] || name === 'bgm') return;
    try {
      const ctx = a.ctx;
      const src = ctx.createBufferSource();
      src.buffer = a.buffers[name];
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      const busVol = bus === 'ui' ? (this.settings.volume_ui ?? 1) : (this.settings.volume_sfx ?? 1);
      g.gain.value = clamp(vol * (this.settings.volume ?? 1) * busVol, 0, 1.2);
      src.connect(g); g.connect(a.sfxGain);
      src.start(ctx.currentTime + Math.max(0, delay));
    } catch { /* ignore */ }
  }

  _playUi(name, vol = 1) { this._playSfx(name, vol, 1, 0, 'ui'); }

  // ------------------------------------------------------------ 第一人称武器模型
  _buildViewModelSlot(key, gltfScene) {
    const cfg = WEAPON_VIEW[key];
    gltfScene.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false;
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m.envMapIntensity !== undefined) m.envMapIntensity = 1.15;
            if (m.roughness !== undefined) m.roughness = Math.max(m.roughness, 0.38);
          }
        }
      }
    });
    const pivot = new THREE.Group();
    pivot.add(gltfScene);
    pivot.rotation.y = Math.PI / 2;          // 模型长轴 +X → 相机前方 -Z
    pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pivot);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const k = cfg.len / Math.max(0.001, size.z);
    const holder = new THREE.Group();
    pivot.position.set(-c.x, -c.y, -c.z);
    holder.add(pivot);
    holder.scale.setScalar(k);
    holder.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
    holder.visible = false;
    this.vm.add(holder);
    this.vmSlots[key] = holder;
  }

  // ------------------------------------------------------------ 可击倒的人形靶（山城广场里原本静止的人物模型）
  _buildFigures() {
    this.figures = [];
    const defs = this.layout.figures || [];
    if (!defs.length || !this.mapRoot) return;
    const found = new Map();
    this.mapRoot.traverse((o) => {
      const nm = o.name || '';
      for (const d of defs) {
        if (found.has(d.key) || !nm.includes(d.key)) continue;
        const pn = (o.parent && o.parent.name) || '';
        if (pn.includes(d.key)) continue;          // 取最外层那个节点，避免拿到子网格
        found.set(d.key, o);
      }
    });
    for (const d of defs) {
      const node = found.get(d.key);
      if (!node) { console.warn('[training] figure node not found', d.key); continue; }
      const b = new THREE.Box3().setFromObject(node);
      if (b.isEmpty()) continue;
      const cx = (b.min.x + b.max.x) * 0.5, cz = (b.min.z + b.max.z) * 0.5;
      const pivot = new THREE.Group();
      pivot.name = 'fig_' + d.key;
      pivot.position.set(cx, b.min.y, cz);
      this.scene.add(pivot);
      pivot.attach(node);                          // 世界变换不变，把人形挂到脚底枢轴上
      // 单个模型内部按材质合并（16-19 个 mesh → 4-5 个），进一步降 draw call
      try {
        const keepPos = pivot.position.clone();
        pivot.position.set(0, 0, 0);
        pivot.updateMatrixWorld(true);
        const fo = optimizeStatic(pivot, { consume: true });
        pivot.add(fo.root);
        pivot.position.copy(keepPos);
        pivot.updateMatrixWorld(true);
      } catch (err) { console.warn('[training] figure merge failed', err); }
      this.figures.push({
        key: d.key, label: d.label, pivot,
        box: [b.min.x - 0.04, b.min.y, b.min.z - 0.04, b.max.x + 0.04, b.max.y, b.max.z + 0.04],
        top: b.max.y, bottom: b.min.y,
        cx, cz, axis: new THREE.Vector3(0, 0, 1), ang: 0, down: false, t: 0,
      });
    }
  }

  _resetFigures() {
    for (const fg of this.figures) {
      fg.down = false; fg.t = 0; fg.ang = 0;
      fg.pivot.quaternion.identity();
    }
  }

  _updateFigures(dt) {
    for (let i = 0; i < this.figures.length; i += 1) {
      const fg = this.figures[i];
      if (fg.down) {
        fg.t += dt;
        const k = clamp(fg.t / 0.24, 0, 1);
        fg.ang = 1.46 * (k * k * (3 - 2 * k));
        fg.pivot.setRotationFromAxisAngle(fg.axis, fg.ang);
        if (fg.t > 3.2) { fg.down = false; fg.t = 0; }
      } else if (fg.ang > 0.001) {
        fg.ang = damp(fg.ang, 0, 9, dt);
        if (fg.ang < 0.004) { fg.ang = 0; fg.pivot.quaternion.identity(); }
        else fg.pivot.setRotationFromAxisAngle(fg.axis, fg.ang);
      }
    }
  }

  _hitFigure(fg, hitY, point, dirX, dirZ, viaMelee) {
    if (fg.down) return;
    fg.down = true;
    fg.t = 0;
    const l = Math.hypot(dirX, dirZ) || 1;
    fg.axis.set(dirZ / l, 0, -dirX / l);          // 沿子弹水平方向向后倒
    this.stats.knocked += 1;
    this.stats.hits += 1;
    const h = fg.top - fg.bottom;
    const zone = viaMelee ? 'body' : (hitY >= fg.top - h * 0.24 ? 'head' : hitY <= fg.bottom + h * 0.38 ? 'limb' : 'body');
    const head = zone === 'head';
    const zm = viaMelee ? 1 : (this._zoneMul[zone] || 1);
    const base = viaMelee ? MELEE_SCORE : 15;
    this.streak += 1;
    this._streakT = 0;
    const comboPct = Math.min(this.streak, 10) * 10;
    const hitPts = Math.round(base * zm);
    const combo = Math.round(hitPts * comboPct / 100);
    const pts = hitPts + combo;
    this.stats.score += pts;
    this._saveBest();
    const zcn = { head: '爆头', body: '躯干', limb: '肢体' }[zone];
    const sub = `${viaMelee ? '近战击倒' : `${zcn} ×${fmtMul(zm)} = ${hitPts}`} · 人形靶 ${fg.label}${combo ? ` · 连击 +${comboPct}%` : ''}`;
    this._popup(`+${pts}`, sub, head);
    this._hitmarker(head ? 'crit' : 'kill');
    this._playSfx('hitmark', 0.72, head ? 1.28 : rand(0.96, 1.06));
    const fdist = Math.hypot(fg.cx - this.player.pos.x, fg.cz - this.player.pos.z);
    this._playSfx('ding', clamp(0.95 - fdist / 60, 0.35, 0.9) * 0.8, 1.12, fdist / 343);
    if (head) this._playSfx('kill_confirm', 0.42, 1.18);
    if (this.streak === 5) this._playSfx('achievement', 0.4, 1.1);
    this._spawnSpark(point.x, point.y, point.z);
    this._hudTick(0);
  }

  // ------------------------------------------------------------ 钢靶
  _buildTargets() {
    const T = this.layout.targets;
    this.targets = [];
    if (!T) return;
    this.targetFiringX = T.firingX;
    const plateMat = new THREE.MeshStandardMaterial({ map: makeTargetTexture(), roughness: 0.55, metalness: 0.1 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x5a3413, roughness: 0.7, metalness: 0.2 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1d242c, roughness: 0.55, metalness: 0.55 });
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x2a323b, roughness: 0.7, metalness: 0.4 });
    this.targets = [];
    for (const d of T.dists) {
      for (const laneZ of T.lanes) {
        const grp = new THREE.Group();
        grp.position.set(d.x, 0.0, laneZ);
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.36), baseMat);
        base.position.y = 0.03;
        grp.add(base);
        const postH = Math.max(0.25, d.centerY - d.size / 2 - 0.03);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.065, postH, 0.065), postMat);
        post.position.y = 0.03 + postH / 2;
        grp.add(post);
        const pivot = new THREE.Group();
        pivot.position.y = d.centerY - d.size / 2;
        const mats = [sideMat, sideMat, sideMat, sideMat, plateMat, plateMat];
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.05, d.size, d.size), mats);
        plate.position.y = d.size / 2;
        pivot.add(plate);
        grp.add(pivot);
        this.scene.add(grp);
        this.targets.push({
          dist: d, d: d.d, laneZ, x: d.x, z: laneZ, cy: d.centerY, size: d.size, score: d.score, label: d.label,
          group: grp, pivot, down: false, t: 0,
        });
      }
    }
  }
  _resetTargets() {
    for (const tg of this.targets) { tg.down = false; tg.t = 0; tg.pivot.rotation.z = 0; }
  }

  // ------------------------------------------------------------ 激光馆移动靶（第 4 课目）
  _ensureLaserTargets() {
    if (this._drillFxBuilt) return;
    this._drillFxBuilt = true;
    const tex = makeTargetTexture();
    const glow = this.glowTex || (this.glowTex = makeGlowTexture());
    for (const r of LASER_RAILS) {
      const grp = new THREE.Group();
      grp.position.set(0, r.y, r.z);
      const glowMat = new THREE.SpriteMaterial({ map: glow, color: 0xff4fb4, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
      const halo = new THREE.Sprite(glowMat);
      halo.scale.set(1.6, 1.6, 1);
      halo.position.z = -0.04;
      grp.add(halo);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      const spr = new THREE.Sprite(mat);
      spr.scale.set(0.78, 0.78, 1);
      grp.add(spr);
      grp.visible = false;
      this.scene.add(grp);
      this._laserTargets.push({ group: grp, halo, spr, z: r.z, y: r.y, amp: r.amp, speed: r.speed, phase: r.phase, size: 0.78, wx: 0, wy: r.y, hitCd: 0 });
    }
  }

  _updateLaserTargets(dt) {
    if (!this._laserTargets.length || !this._drill || this._drill.tier !== 'laser') return;
    const t = this._simT;
    for (const lt of this._laserTargets) {
      if (!lt.group.visible) continue;
      lt.wx = Math.sin(t * lt.speed + lt.phase) * lt.amp;
      lt.wy = lt.y + Math.sin(t * 1.9 + lt.phase * 2) * 0.09;
      lt.group.position.set(lt.wx, lt.wy, lt.z);
      if (lt.hitCd > 0) {
        lt.hitCd = Math.max(0, lt.hitCd - dt);
        const k = lt.hitCd / 0.45;
        lt.spr.scale.setScalar(0.78 * (1 + k * 0.45));
        lt.halo.material.opacity = 0.7 + k * 0.3;
      } else {
        lt.spr.scale.setScalar(0.78);
        lt.halo.material.opacity = 0.62 + 0.16 * Math.sin(t * 3 + lt.phase);
      }
    }
  }

  _hitLaser(lt, point, viaMelee) {
    if (lt.hitCd > 0) return;
    lt.hitCd = 0.45;
    const p = this.player;
    const precise = !viaMelee && Math.abs(point.y - lt.wy) <= lt.size * 0.2 && Math.abs(point.x - lt.wx) <= lt.size * 0.2;
    const base = viaMelee ? MELEE_SCORE : 20;
    const mult = precise ? 2 : 1;
    this.stats.hits += 1;
    this.stats.knocked += 1;
    this.streak += 1;
    this._streakT = 0;
    const combo = Math.round(base * mult * Math.min(this.streak, 10) * 0.1);
    const pts = base * mult + combo;
    this.stats.score += pts;
    this._saveBest();
    const sub = `移动靶 ${base} × ${precise ? '靶心 2.0' : '命中 1.0'}${combo ? ` · 连击 +${Math.round(combo / Math.max(1, base * mult) * 100)}%` : ''}`;
    this._popup(`+${pts}`, sub, precise);
    this._hitmarker(precise ? 'crit' : 'kill');
    this._playSfx('hitmark', 0.7, precise ? 1.3 : 1.05);
    this._playSfx('ding', 0.6, 1.35, 0.02);
    if (precise) this._playSfx('kill_confirm', 0.38, 1.2);
    if (this.streak === 5) this._playSfx('achievement', 0.4, 1.1);
    this._spawnSpark(point.x, point.y, point.z);
    this._hudTick(0);
  }

  // ------------------------------------------------------------ 特效池
  _buildEffects() {
    this.glowTex = makeGlowTexture();
    // 枪口焰
    const fm = new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffe6b0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.flash = new THREE.Sprite(fm);
    this.flash.visible = false;
    this.scene.add(this.flash);
    this._flashT = 0;

    // 曳光线
    this.tracers = [];
    for (let i = 0; i < 10; i += 1) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      this.scene.add(line);
      this.tracers.push({ line, life: 0 });
    }
    // 火花
    this.sparks = [];
    for (let i = 0; i < 12; i += 1) {
      const mat = new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 });
      const spr = new THREE.Sprite(mat);
      spr.visible = false;
      this.scene.add(spr);
      this.sparks.push({ spr, life: 0 });
    }
    // 弹孔
    this.decals = [];
    const dgeo = new THREE.CircleGeometry(0.05, 10);
    for (let i = 0; i < 18; i += 1) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x0b0c0e, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new THREE.Mesh(dgeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.decals.push({ mesh, life: 0 });
    }
    this._tracerIdx = 0; this._sparkIdx = 0; this._decalIdx = 0;
  }

  _spawnTracer(a, b) {
    const t = this.tracers[this._tracerIdx];
    this._tracerIdx = (this._tracerIdx + 1) % this.tracers.length;
    const pos = t.line.geometry.attributes.position;
    pos.setXYZ(0, a.x, a.y, a.z);
    pos.setXYZ(1, b.x, b.y, b.z);
    pos.needsUpdate = true;
    t.line.geometry.computeBoundingSphere();
    t.line.material.opacity = 0.85;
    t.line.visible = true;
    t.life = 0.07;
  }

  _spawnSpark(x, y, z) {
    const s = this.sparks[this._sparkIdx];
    this._sparkIdx = (this._sparkIdx + 1) % this.sparks.length;
    s.spr.position.set(x, y, z);
    s.spr.material.opacity = 1;
    s.spr.material.rotation = Math.random() * 6.28;
    s.spr.scale.setScalar(0.3);
    s.spr.visible = true;
    s.life = 0.18;
  }

  _spawnDecal(x, y, z, nx, ny, nz) {
    const d = this.decals[this._decalIdx];
    this._decalIdx = (this._decalIdx + 1) % this.decals.length;
    const m = d.mesh;
    m.position.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
    m.lookAt(x + nx * 2, y + ny * 2, z + nz * 2);
    m.rotateZ(Math.random() * 6.28);
    m.scale.setScalar(rand(0.75, 1.15));
    m.material.opacity = 0.9;
    m.visible = true;
    d.life = 11;
  }

  _muzzleFx(w, fwd, right, up) {
    const muzzle = this.camera.position.clone()
      .addScaledVector(fwd, w.kind === 'pistol' ? 0.72 : 0.86)
      .addScaledVector(right, 0.13)
      .addScaledVector(up, -0.105);
    this.flash.position.copy(muzzle);
    this.flash.material.rotation = Math.random() * 6.28;
    this.flash.scale.setScalar(rand(0.26, 0.4) * (this.cur === 'awm' ? 1.35 : 1));
    this.flash.visible = true;
    this._flashT = 0.055;
    return muzzle;
  }

  _updateFx(dt) {
    if (this._flashT > 0) { this._flashT -= dt; if (this._flashT <= 0) this.flash.visible = false; }
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        t.line.material.opacity = clamp(t.life / 0.07, 0, 1) * 0.85;
        if (t.life <= 0) t.line.visible = false;
      }
    }
    for (const s of this.sparks) {
      if (s.life > 0) {
        s.life -= dt;
        const k = clamp(s.life / 0.18, 0, 1);
        s.spr.material.opacity = k;
        s.spr.scale.setScalar(0.3 + (1 - k) * 0.45);
        if (s.life <= 0) s.spr.visible = false;
      }
    }
    for (const d of this.decals) {
      if (d.life > 0) {
        d.life -= dt;
        if (d.life < 1.5) d.mesh.material.opacity = clamp(d.life / 1.5, 0, 1) * 0.9;
        if (d.life <= 0) d.mesh.visible = false;
      }
    }
  }

  // ------------------------------------------------------------ 地面 / 碰撞
  _floorAt(x, z, feetY) {
    const fl = this.floors;
    let best = -100;
    const lim = feetY + 0.42;
    for (let i = 0; i < fl.length; i += 1) {
      const f = fl[i];
      if (x >= f[0] && x <= f[2] && z >= f[1] && z <= f[3] && f[4] <= lim && f[4] > best) best = f[4];
    }
    return best;
  }

  _floorTopAny(x, z) {
    const fl = this.floors;
    let best = -100;
    for (let i = 0; i < fl.length; i += 1) {
      const f = fl[i];
      if (x >= f[0] && x <= f[2] && z >= f[1] && z <= f[3] && f[4] > best) best = f[4];
    }
    return best;
  }

  _moveAxis(dx, dz) {
    const p = this.player;
    const r = PLAYER_R;
    const feet = p.pos.y;
    const h = p.crouch ? 1.22 : PLAYER_H;
    const cols = this.colliders;
    if (dx !== 0) {
      p.pos.x += dx;
      for (let i = 0; i < cols.length; i += 1) {
        const c = cols[i];
        if (c[4] <= feet + STEP_UP || c[1] >= feet + h) continue;
        if (p.pos.x + r > c[0] && p.pos.x - r < c[3] && p.pos.z + r > c[2] && p.pos.z - r < c[5]) {
          p.pos.x = dx > 0 ? c[0] - r : c[3] + r;
          p.vel.x = 0;
        }
      }
    }
    if (dz !== 0) {
      p.pos.z += dz;
      for (let i = 0; i < cols.length; i += 1) {
        const c = cols[i];
        if (c[4] <= feet + STEP_UP || c[1] >= feet + h) continue;
        if (p.pos.x + r > c[0] && p.pos.x - r < c[3] && p.pos.z + r > c[2] && p.pos.z - r < c[5]) {
          p.pos.z = dz > 0 ? c[2] - r : c[5] + r;
          p.vel.z = 0;
        }
      }
    }
  }

  _teleportToSpawn() {
    const s = this.layout.spawn;
    const p = this.player;
    p.pos.set(s.x, this._floorAt(s.x, s.z, 10), s.z);
    p.vel.set(0, 0, 0);
    p.yaw = (s.yaw || 0) * DEG;
    p.pitch = (s.pitch || 0) * DEG;
    p.onGround = true; p.crouch = false; p.eye = EYE_STAND;
    this.recoil.pitch = 0; this.recoil.yaw = 0;
  }

  _updateMove(dt) {
    const p = this.player, k = this.keys;
    if (this._jumpHold > 0) { this._jumpHold -= 1; if (this._jumpHold === 0) k.Space = false; }
    p.landT = Math.max(0, p.landT - dt);
    p.crouch = !!(k.KeyC || k.ControlLeft);
    let fwd = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    let str = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    if (this.touchEnabled) { fwd += -this.touchMove.y; str += this.touchMove.x; }
    const len = Math.hypot(fwd, str);
    if (len > 1) { fwd /= len; str /= len; }
    const sprint = !!(fwd > 0.1 && !p.crouch && !this.scoped && (k.ShiftLeft || (this.touchEnabled && len > 0.92)));
    const speed = (p.crouch ? 2.5 : sprint ? 7.0 : 4.6) * (this.scoped ? 0.55 : 1);
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const wx = (-sy * fwd + cy * str) * speed;
    const wz = (-cy * fwd - sy * str) * speed;
    const moving = len > 0.05;
    // 手感：起步略柔、松手停得快、空中控制减弱
    const acc = p.onGround ? (moving ? 11.5 : 9.5) : 2.6;
    p.vel.x = damp(p.vel.x, wx, acc, dt);
    p.vel.z = damp(p.vel.z, wz, acc, dt);
    this._sprinting = sprint && p.onGround && Math.hypot(p.vel.x, p.vel.z) > 5.2;
    this._moveInput = moving;
    if (k.Space && p.onGround) {
      p.vel.y = JUMP_V;
      p.onGround = false;
      p.pos.y += 0.03;
    }
    const dx = p.vel.x * dt, dz = p.vel.z * dt;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / 0.2));
    for (let i = 0; i < steps; i += 1) this._moveAxis(dx / steps, dz / steps);

    const floor = this._floorAt(p.pos.x, p.pos.z, p.pos.y);
    if (p.onGround) {
      if (p.pos.y - floor > 0.32) p.onGround = false;
      else p.pos.y = floor;
    }
    if (!p.onGround) {
      p.vel.y -= GRAVITY * dt;
      p.pos.y += p.vel.y * dt;
      const fl = this._floorAt(p.pos.x, p.pos.z, p.pos.y + 0.36);
      if (p.pos.y <= fl && p.vel.y <= 0) {
        const impact = -p.vel.y;
        p.pos.y = fl; p.vel.y = 0; p.onGround = true; p.landT = 0.16;
        if (impact > 3.2 && this.state === 'playing') this._playSfx('land', clamp(impact / 9, 0.3, 0.85), rand(0.94, 1.06));
      }
      if (p.pos.y < -6) this._teleportToSpawn();
    }
    p.eye = damp(p.eye, p.crouch ? EYE_CROUCH : EYE_STAND, 11, dt);
    const sp = Math.hypot(p.vel.x, p.vel.z);
    const moveAmt = p.onGround ? clamp(sp / 7, 0, 1) : 0;
    if (p.onGround) p.bobT += dt * (4.2 + sp * 1.05);
    p.bobY = -Math.abs(Math.sin(p.bobT)) * 0.024 * moveAmt + Math.sin(clamp(p.landT / 0.16, 0, 1) * Math.PI) * 0.07;
    p.roll = -str * 0.016 * clamp(sp / 7, 0, 1);
    // 脚步：按移动距离触发，一步一响
    if (this.state === 'playing' && p.onGround && sp > 0.6) {
      this._stepDist += sp * dt;
      const stride = sprint ? 2.5 : p.crouch ? 1.7 : 2.05;
      if (this._stepDist >= stride) {
        this._stepDist = 0;
        const vol = p.crouch ? 0.26 : sprint ? 0.5 : 0.36;
        this._playSfx('step' + (1 + Math.floor(Math.random() * 4)), vol, rand(0.92, 1.08));
      }
    } else {
      this._stepDist = Math.min(this._stepDist, 0.6);
    }
  }

  // ------------------------------------------------------------ 武器
  _switchTo(key, silent = false) {
    if (!this.weapons[key] || key === this.cur) return;
    this._inspectT = 0;
    this.cur = key;
    this.wstate.reloading = 0;
    this.wstate.switching = 0.38;
    this.wstate.heat = 0;
    this.wstate.cooldown = 0;
    this.scoped = false;
    if (!silent) this._playSfx(key === 'knife' ? 'switch_knife' : 'switch_gun', 0.55, rand(0.96, 1.04));
    this._muzzleDX = 0; this._muzzleDY = 0;
  }

  _cycleWeapon(dir) {
    const order = (this._equipped && this._equipped.length ? this._equipped : WEAPON_ORDER).filter((k) => this.weapons[k]);
    if (order.length < 2) return;
    const i = Math.max(0, order.indexOf(this.cur));
    for (let k = 1; k <= order.length; k += 1) {
      const key = order[(i + dir * k + order.length * 4) % order.length];
      if (key !== this.cur) { this._switchTo(key); return; }
    }
  }

  _startReload() {
    const w = this.weapons[this.cur];
    if (!w || w.kind !== 'gun' || !w.ammo) return;
    if (this.wstate.reloading > 0 || this.wstate.switching > 0) return;
    if (this.mags[this.cur] >= w.magSize) return;
    if (this.mode === 'battle' && (this.reserve[this.cur] || 0) <= 0) {
      this._showNotice('备弹耗尽 · 击倒敌人拾取弹药箱', 1.8);
      return;
    }
    this._inspectT = 0;
    this.wstate.reloading = w.ammo.reload_time;
    this._playSfx('reload', 0.6);
    this._showNotice('装填中…', 0.9);
  }

  _startInspect() {
    const w = this.weapons[this.cur];
    if (!w || this.state !== 'playing') return;
    if (this.wstate.reloading > 0 || this.wstate.switching > 0) return;
    this._inspectDur = INSPECT_DUR[this.cur] || 2.0;
    this._inspectT = this._inspectDur;
    this._playSfx('inspect', 0.78, rand(0.97, 1.04));
  }

  _trySemiFire() {
    const ws = this.wstate;
    if (ws.cooldown > 0 || ws.reloading > 0 || ws.switching > 0) return;
    this._fire();
  }

  _currentSpread(w) {
    let s = w.spread.base + this.wstate.heat;
    const sp = Math.hypot(this.player.vel.x, this.player.vel.z);
    if (!this.player.onGround) s += w.spread.move * 1.4;
    else if (sp > 0.5) s += w.spread.move * clamp(sp / 7, 0, 1);
    if (this.player.crouch) s *= 0.72;
    if (this.scoped) s *= (w.spread.zoom_mult || 1);
    return s;
  }

  _fire() {
    const ws = this.wstate;
    const w = this.weapons[this.cur];
    if (!w) return;
    if (ws.cooldown > 0 || ws.reloading > 0 || ws.switching > 0) return;
    if (this._inspectT > 0) this._inspectT = 0;      // 开火打断检视
    if (w.kind === 'melee') {
      ws.cooldown = 0.55;
      this._swing = 1;
      this._playSfx(w.sfx, 0.8, rand(0.95, 1.06));
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const hit = this._traceShot(this.camera.position, fwd, 2.6);
      if (hit && hit.type === 'target') this._hitTarget(hit.target, hit.hitY, hit.hitZ, hit.point, true);
      else if (hit && hit.type === 'laser') this._hitLaser(hit.target, hit.point, true);
      else if (hit && hit.type === 'figure') this._hitFigure(hit.figure, hit.hitY, hit.point, fwd.x, fwd.z, true);
      else if (hit && hit.type === 'enemy') this._hitEnemy(hit.enemy, hit.hitY, hit.point, fwd.x, fwd.z, true);
      else if (hit) this._impactFx(hit);
      return;
    }
    const mag = this.mags[this.cur] || 0;
    if (mag <= 0) { this._playSfx('dryfire', 0.6, rand(0.97, 1.03)); this._startReload(); return; }
    this.mags[this.cur] = mag - 1;
    ws.cooldown = 60 / w.ammo.rpm;
    const spreadDeg = this._currentSpread(w);
    const q = this.camera.quaternion;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const t = Math.tan(spreadDeg * DEG);
    const rx = (Math.random() + Math.random() - 1) * t;
    const ry = (Math.random() + Math.random() - 1) * t;
    const dir = fwd.clone().addScaledVector(right, rx).addScaledVector(up, ry).normalize();
    const hit = this._traceShot(this.camera.position, dir, 140);
    this.stats.shots += 1;
    const muzzle = this._muzzleFx(w, fwd, right, up);
    const end = hit ? hit.point : this.camera.position.clone().addScaledVector(dir, 95);
    this._spawnTracer(muzzle, end);
    // 后坐力
    const rc = w.recoil;
    this.recoil.pitch += rc.kick * 0.52 * DEG * (this.player.crouch ? 0.8 : 1) * (this.scoped ? 0.82 : 1);
    this.recoil.yaw += (Math.random() * 2 - 1) * rc.kick * 0.2 * DEG;
    ws.vmKick = Math.min(1.6, ws.vmKick + rc.vm * 0.5);
    ws.heat = Math.min(w.spread.max - w.spread.base, ws.heat + w.spread.heat * 0.9);
    this._playSfx(w.sfx, 0.82, rand(0.97, 1.03));
    if (hit && hit.type === 'target') {
      this._hitTarget(hit.target, hit.hitY, hit.hitZ, hit.point, false);
    } else if (hit && hit.type === 'laser') {
      this._hitLaser(hit.target, hit.point, false);
    } else if (hit && hit.type === 'figure') {
      this._hitFigure(hit.figure, hit.hitY, hit.point, dir.x, dir.z, false);
    } else if (hit && hit.type === 'enemy') {
      this._hitEnemy(hit.enemy, hit.hitY, hit.point, dir.x, dir.z, false);
    } else {
      this.streak = 0;
      if (hit) this._impactFx(hit);
    }
    this._hudTick(0);
  }

  _traceShot(o, d, maxD) {
    let bestT = maxD;
    let best = null;
    // 碰撞体
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i += 1) {
      const c = cols[i];
      const r = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, c);
      if (r && r.t > 0.06 && r.t < bestT) {
        bestT = r.t;
        best = {
          type: c[6] === 'wall' ? 'wall' : 'prop', t: r.t, nx: r.nx, ny: r.ny, nz: r.nz,
          point: new THREE.Vector3(o.x + d.x * r.t, o.y + d.y * r.t, o.z + d.z * r.t),
        };
      }
    }
    // 地面
    if (d.y < -1e-4) {
      const fl = this.floors;
      for (let i = 0; i < fl.length; i += 1) {
        const f = fl[i];
        const t = (f[4] - o.y) / d.y;
        if (t <= 0.06 || t >= bestT) continue;
        const px = o.x + d.x * t, pz = o.z + d.z * t;
        if (px >= f[0] && px <= f[2] && pz >= f[1] && pz <= f[3]) {
          bestT = t;
          best = { type: 'ground', t, nx: 0, ny: 1, nz: 0, point: new THREE.Vector3(px, f[4], pz) };
        }
      }
    }
    // 钢靶
    let targetHit = null;
    if (d.x > 1e-4) {
      const list = this.targets;
      for (let i = 0; i < list.length; i += 1) {
        const tg = list[i];
        if (tg.down || (tg.group && !tg.group.visible)) continue;
        const t = (tg.x - o.x) / d.x;
        if (t <= 0.25 || t >= Math.min(bestT, maxD)) continue;
        const hy = o.y + d.y * t, hz = o.z + d.z * t;
        if (Math.abs(hy - tg.cy) <= tg.size / 2 && Math.abs(hz - tg.z) <= tg.size / 2) {
          targetHit = {
            type: 'target', target: tg, t, hitY: hy, hitZ: hz,
            nx: -1, ny: 0, nz: 0, point: new THREE.Vector3(tg.x, hy, hz),
          };
        }
      }
    }
    // 人形靶
    let figureHit = null;
    const figs = this.figures;
    for (let i = 0; i < figs.length; i += 1) {
      const fg = figs[i];
      if (fg.down || (fg.pivot && !fg.pivot.visible)) continue;
      const r = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, fg.box);
      if (r && r.t > 0.08 && r.t < Math.min(bestT, maxD)) {
        if (!figureHit || r.t < figureHit.t) {
          figureHit = {
            type: 'figure', figure: fg, t: r.t, hitY: o.y + d.y * r.t,
            nx: r.nx, ny: r.ny, nz: r.nz,
            point: new THREE.Vector3(o.x + d.x * r.t, o.y + d.y * r.t, o.z + d.z * r.t),
          };
        }
      }
    }
    // 对战敌人（用敌人枢轴局部坐标做 AABB，旋转后仍准确）
    let enemyHit = null;
    const ens = this.enemies;
    for (let i = 0; i < ens.length; i += 1) {
      const en = ens[i];
      if (!en.active || !en.alive) continue;
      const a = en.pivot.rotation.y;
      const cA = Math.cos(a), sA = Math.sin(a);
      const rx = o.x - en.x, rz = o.z - en.z;
      const lox = rx * cA - rz * sA, loz = rx * sA + rz * cA, loy = o.y - en.y;
      const ldx = d.x * cA - d.z * sA, ldz = d.x * sA + d.z * cA, ldy = d.y;
      const r = rayBox(lox, loy, loz, ldx, ldy, ldz, en.box);
      if (r && r.t > 0.1 && r.t < Math.min(bestT, maxD)) {
        if (!enemyHit || r.t < enemyHit.t) {
          enemyHit = {
            type: 'enemy', enemy: en, t: r.t, hitY: loy + ldy * r.t,
            nx: r.nx, ny: r.ny, nz: r.nz,
            point: new THREE.Vector3(o.x + d.x * r.t, o.y + d.y * r.t, o.z + d.z * r.t),
          };
        }
      }
    }
    // 激光馆移动靶（球体近似，只在激光课目里生效）
    let laserHit = null;
    if (this.mode === 'training' && this._drill && this._drill.tier === 'laser') {
      const lts = this._laserTargets;
      for (let i = 0; i < lts.length; i += 1) {
        const lt = lts[i];
        if (!lt.group.visible || lt.hitCd > 0.12) continue;
        const ox = lt.wx - o.x, oy = lt.wy - o.y, oz = lt.z - o.z;
        const tc = ox * d.x + oy * d.y + oz * d.z;
        if (tc <= 0.3 || tc >= Math.min(bestT, maxD)) continue;
        const d2 = ox * ox + oy * oy + oz * oz - tc * tc;
        const rad = lt.size * 0.55;
        if (d2 <= rad * rad && (!laserHit || tc < laserHit.t)) {
          laserHit = {
            type: 'laser', target: lt, t: tc, hitY: o.y + d.y * tc,
            nx: 0, ny: 0, nz: 1, point: new THREE.Vector3(o.x + d.x * tc, o.y + d.y * tc, o.z + d.z * tc),
          };
        }
      }
    }
    let hit = targetHit;
    if (figureHit && (!hit || figureHit.t < hit.t)) hit = figureHit;
    if (enemyHit && (!hit || enemyHit.t < hit.t)) hit = enemyHit;
    if (laserHit && (!hit || laserHit.t < hit.t)) hit = laserHit;
    return hit || best;
  }

  _impactFx(hit) {
    const pt = hit.point;
    this._spawnSpark(pt.x + hit.nx * 0.03, pt.y + hit.ny * 0.03, pt.z + hit.nz * 0.03);
    this._spawnDecal(pt.x, pt.y, pt.z, hit.nx, hit.ny, hit.nz);
    this._playSfx('impact', 0.26, rand(0.9, 1.15));
  }

  _hitTarget(tg, hy, hz, point, viaMelee) {
    if (tg.down) return;
    tg.down = true;
    tg.t = 0;
    this.stats.knocked += 1;
    this.stats.hits += 1;
    const base = viaMelee ? MELEE_SCORE : tg.score;
    const precise = viaMelee ? false : (Math.abs(hy - tg.cy) <= tg.size * 0.17 && Math.abs(hz - tg.z) <= tg.size * 0.17);
    this.streak += 1;
    this._streakT = 0;
    const comboPct = Math.min(this.streak, 10) * 10;
    const hitPts = base * (precise ? 2 : 1);
    const combo = Math.round(hitPts * comboPct / 100);
    const pts = hitPts + combo;
    this.stats.score += pts;
    this._saveBest();
    const sub = `${viaMelee ? `近战 ${base}` : `${tg.label} ${base} × ${precise ? '精准 2.0' : '命中 1.0'} = ${hitPts}`}${combo ? ` · 连击 +${comboPct}%` : ''}`;
    this._popup(`+${pts}`, sub, precise);
    this._hitmarker(precise ? 'crit' : 'kill');
    this._playSfx('hitmark', 0.72, precise ? 1.28 : rand(0.96, 1.06));
    const tdist = Math.hypot(tg.x - this.player.pos.x, tg.z - this.player.pos.z);
    this._playSfx('ding', clamp(1.0 - tdist / 95, 0.35, 0.95) * (precise ? 1 : 0.85), tg.score >= 50 ? 0.9 : tg.score >= 25 ? 1.05 : 1.22, tdist / 343);
    if (precise) this._playSfx('kill_confirm', 0.42, 1.18);
    if (this.streak === 5) this._playSfx('achievement', 0.4, 1.1);
    this._spawnSpark(point.x - 0.04, point.y, point.z);
    this._hudTick(0);
  }

  _popup(big, sub, crit) {
    const el = document.createElement('div');
    el.className = 'tr-popup' + (crit ? ' crit' : '');
    el.style.left = (26 + Math.random() * 22).toFixed(0) + 'px';
    el.style.top = (-34 - Math.random() * 10).toFixed(0) + 'px';
    const b = document.createElement('b'); b.textContent = big;
    const s = document.createElement('span'); s.textContent = sub;
    el.appendChild(b); el.appendChild(s);
    this.els.popups.appendChild(el);
    const to = setTimeout(() => { el.remove(); this._popupTimers.delete(to); }, 960);
    this._popupTimers.add(to);
  }

  _hitmarker(cls) {
    const el = this.els.hitmarker;
    if (!el) return;
    el.className = 'tr-hitmarker ' + cls;
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(this._hmTimer);
    this._hmTimer = setTimeout(() => { if (el) el.classList.remove('on'); }, 270);
  }

  _showNotice(text, sec = 3.0) {
    if (!text) return;
    const el = this.els.notice;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(this._noticeTimer);
    this._noticeTimer = setTimeout(() => el.classList.remove('on'), sec * 1000);
  }

  _resetSession() {
    this.stats.score = 0; this.stats.hits = 0; this.stats.shots = 0; this.stats.knocked = 0;
    this.streak = 0; this._maxStreak = 0;
    for (const key of WEAPON_ORDER) {
      const w = this.weapons[key];
      if (w) {
        this.mags[key] = w.magSize;
        this.reserve[key] = w.kind === 'gun' ? w.magSize * 3 : 0;   // 对战：3 个弹匣备弹；训练场不使用备弹（∞）
      }
    }
    this.wstate.cooldown = 0; this.wstate.reloading = 0; this.wstate.switching = 0; this.wstate.heat = 0; this.wstate.vmKick = 0;
    // 按武器库当前配装决定可用武器与起始主武器（Q/E 与 1-3 只在配装三件里循环）
    const ld = (this.getLoadout && this.getLoadout()) || { primary: 'ak', side: 'usp', melee: 'knife' };
    const eq = [ld.primary, ld.side, ld.melee].filter((k, i, arr) => k && this.weapons[k] && arr.indexOf(k) === i);
    this._equipped = eq.length ? eq : ['ak'];
    this.cur = this._equipped[0];
    this.scoped = false; this.trigger = false; this.triggerRight = false;
    this._inspectT = 0; this.recoil.pitch = 0; this.recoil.yaw = 0; this._swing = 0; this._vmKick = 0;
    this._sprinting = false; this._sprintBlend = 0; this._stepDist = 0;
    this._hudCache = {};
    if (this.mode === 'battle') {
      this._battleOver = false; this._battleWon = false; this._kills = 0; this._wave = 0; this._waveDelay = 0;
      this.hp = 100; this._lastDamageT = this._simT;
      this._resetDamageFx();
      this._resetEnemies();
    } else {
      this._clearDrillFx();
      this._resetTargets();
      this._resetFigures();
    }
    this._teleportToSpawn();
    this.zone = null;
    this._zoneCheck();
    this._hudTick(0);
    this._updateBattleHud(true);
  }

  _resetSessionForMode() {
    const cfg = MODE_CFG[this.mode] || MODE_CFG.training;
    let best = 0;
    try { best = Number(localStorage.getItem(cfg.bestKey)) || 0; } catch { best = 0; }
    this.stats = { score: 0, hits: 0, shots: 0, knocked: 0, best };
    this._simT = 0; this._battleOver = false; this._battleWon = false; this._kills = 0;
    this._wave = 0; this._waveDelay = 0;
    this._recorded = false;
    this._resetSession();
    if (this.mode === 'battle' && this.els.wave) this.els.wave.textContent = `第 1/${this._waveMax} 波`;
  }

  _saveBest() {
    const cfg = MODE_CFG[this.mode] || MODE_CFG.training;
    if (this.stats.score > this.stats.best) {
      this.stats.best = this.stats.score;
      try { localStorage.setItem(cfg.bestKey, String(this.stats.best)); } catch { /* ignore */ }
    }
  }

  // ============================================================ 对战：前哨遭遇战
  _buildEnemies() {
    this.enemies = [];
    this._enemyTemplates = {};
    const defs = this.layout.enemies || [];
    this._waveMax = (this.layout.waves || []).length;
    if (!defs.length || !this.mapRoot) return;
    this.mapRoot.updateMatrixWorld(true);
    const keys = Array.from(new Set(defs.map((d) => d.template)));
    for (const key of keys) {
      let node = null;
      this.mapRoot.traverse((o) => {
        if (node) return;
        const nm = o.name || '';
        if (!nm.includes(key)) return;
        const pn = (o.parent && o.parent.name) || '';
        if (pn.includes(key)) return;
        node = o;
      });
      if (!node) { console.warn('[battle] enemy template missing', key); continue; }
      this.scene.attach(node);
      const holder = new THREE.Group();
      this.scene.add(holder);
      holder.attach(node);
      const box = new THREE.Box3().setFromObject(holder);
      if (box.isEmpty()) continue;
      const cx = (box.min.x + box.max.x) * 0.5, cz = (box.min.z + box.max.z) * 0.5;
      holder.position.set(-cx, -box.min.y, -cz);
      const body = new THREE.Group();
      body.add(holder);
      try {
        const eo = optimizeStatic(body, { consume: true });
        body.add(eo.root);
      } catch (err) { console.warn('[battle] enemy template merge failed', err); }
      this._enemyTemplates[key] = {
        body, height: box.max.y - box.min.y,
        box: [box.min.x - cx, 0, box.min.z - cz, box.max.x - cx, box.max.y - box.min.y, box.max.z - cz],
      };
    }
    for (let i = 0; i < defs.length; i += 1) {
      const d = defs[i];
      const tpl = this._enemyTemplates[d.template];
      if (!tpl) continue;
      const cfg = ENEMY_TYPES[d.type] || ENEMY_TYPES.raider;
      const pivot = new THREE.Group();
      pivot.position.set(d.x, d.y, d.z);
      pivot.rotation.y = (d.yaw || 0) * DEG;
      const tipper = new THREE.Group();
      pivot.add(tipper);
      tipper.add(tpl.body.clone(true));
      pivot.visible = false;
      this.scene.add(pivot);
      this.enemies.push({
        post: i, type: d.type, label: d.label || d.template, template: d.template, cfg,
        pivot, tipper, x: d.x, y: d.y, z: d.z, baseYaw: (d.yaw || 0) * DEG,
        box: tpl.box, height: tpl.height, hp: cfg.hp, maxHp: cfg.hp,
        alive: false, dead: false, active: false, downT: 0, ang: 0, axis: new THREE.Vector3(0, 0, 1),
        cd: 1.2, burst: 0, burstT: 0, alert: 0,
        role: d.type === 'runner' ? 'charger' : d.type === 'heavy' ? 'heavy' : d.type === 'scout' ? 'overwatch' : 'roam',
        homeX: d.x, homeZ: d.z, moveX: 0, moveZ: 0, moving: false, moveSpeed: 1.7, roamCd: 1.6 + Math.random() * 2.8, meleeCd: 0,
      });
    }
  }

  _resetEnemies() {
    for (const en of this.enemies) {
      en.active = false; en.alive = false; en.dead = false; en.downT = 0; en.ang = 0; en.burst = 0; en.burstT = 0; en.alert = 0;
      en.pivot.visible = false;
      en.tipper.quaternion.identity();
      en.x = en.homeX; en.z = en.homeZ; en.moving = false; en.meleeCd = 0; en.roamCd = 1.6 + Math.random() * 2.8;
      en.pivot.rotation.y = en.baseYaw;
      en.pivot.position.set(en.x, en.y, en.z);
    }
    this._clearPickups();
  }

  _startWave(w) {
    this._wave = w;
    const list = (this.layout.waves && this.layout.waves[w - 1]) || [];
    const mult = 1 + (w - 1) * 0.15;
    for (const en of this.enemies) {
      const on = list.includes(en.post);
      en.active = on; en.alive = on; en.dead = false; en.downT = 0; en.ang = 0; en.burst = 0; en.burstT = 0; en.alert = 0;
      en.hp = Math.round(en.cfg.hp * mult); en.maxHp = en.hp;
      en.pivot.visible = on;
      en.tipper.quaternion.identity();
      en.x = en.homeX; en.z = en.homeZ; en.moving = false; en.meleeCd = 0; en.roamCd = 1.2 + Math.random() * 2.6;
      en.pivot.rotation.y = en.baseYaw;
      en.pivot.position.set(en.x, en.y, en.z);
      en.cd = 1.4 + Math.random() * 1.2;
    }
    this._waveDelay = 0;
    this._showNotice(`第 ${w}/${this._waveMax} 波 · 敌人 ${this._aliveCount()}`, 3.0);
    this._updateBattleHud(true);
  }

  _aliveCount() {
    let n = 0;
    for (const en of this.enemies) if (en.active && en.alive) n += 1;
    return n;
  }

  _enemyBlocked(x, z, y) {
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i += 1) {
      const c = cols[i];
      if (x > c[0] - 0.35 && x < c[3] + 0.35 && z > c[2] - 0.35 && z < c[5] + 0.35 && c[4] > y + 0.3 && c[1] < y + 1.5) return true;
    }
    return false;
  }

  _freePointAround(x0, z0, y0, rMin, rMax, avoidX, avoidZ, minDist) {
    for (let i = 0; i < 12; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(rMin, rMax);
      const x = x0 + Math.cos(a) * r, z = z0 + Math.sin(a) * r;
      if (Math.hypot(x - avoidX, z - avoidZ) < minDist) continue;
      const fl = this._floorAt(x, z, y0 + 0.6);
      if (Math.abs(fl - y0) > 0.28) continue;
      if (this._enemyBlocked(x, z, y0)) continue;
      return [x, z];
    }
    return null;
  }

  // 敌人掉落补给：弹药箱（备弹 +1 弹匣）或急救包（+28 HP）
  _spawnPickup(x, y, z, kind) {
    if (!this.glowTex) this.glowTex = makeGlowTexture();
    const g = new THREE.Group();
    const col = kind === 'med' ? 0x4fe08c : 0xffb347;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.24, 0.36),
      new THREE.MeshStandardMaterial({ color: 0x1b222b, emissive: col, emissiveIntensity: 0.95, roughness: 0.45, metalness: 0.4 }));
    box.position.y = 0.12;
    g.add(box);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: col, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.set(1.15, 1.15, 1);
    glow.position.y = 0.2;
    g.add(glow);
    g.position.set(x, y, z);
    this.scene.add(g);
    this.pickups.push({ group: g, glow, x, y, z, kind, ttl: 25, t: 0 });
  }

  _clearPickups() {
    for (const p of this.pickups) this.scene.remove(p.group);
    this.pickups = [];
  }

  _updatePickups(dt) {
    const px = this.player.pos.x, pz = this.player.pos.z;
    for (let i = this.pickups.length - 1; i >= 0; i -= 1) {
      const p = this.pickups[i];
      p.ttl -= dt; p.t += dt;
      p.group.rotation.y += dt * 1.6;
      p.group.position.y = p.y + 0.24 + Math.sin(p.t * 2.6) * 0.07;
      p.glow.material.opacity = p.ttl < 5 ? (0.32 + 0.34 * Math.sin(p.t * 12)) : 0.72;
      const near = Math.hypot(px - p.x, pz - p.z) < 1.25 && Math.abs(this.player.pos.y - p.y) < 1.4;
      if (near) {
        if (p.kind === 'med') {
          if (this.hp >= 100) continue;
          this.hp = Math.min(100, this.hp + 28);
          this._showNotice('拾取急救包 +28 HP', 1.6);
        } else {
          let added = 0;
          for (const key of (this._equipped || [])) {
            const w = this.weapons[key];
            if (w && w.kind === 'gun' && (this.reserve[key] || 0) < w.magSize * 6) {
              this.reserve[key] = (this.reserve[key] || 0) + w.magSize;
              added += 1;
            }
          }
          this._showNotice(added ? '拾取弹药箱 · 备弹 +1 弹匣' : '备弹已满', 1.6);
        }
        this._playSfx(p.kind === 'med' ? 'ding' : 'reload_done', 0.55, p.kind === 'med' ? 1.25 : 1.4);
        this._updateBattleHud(true);
        this.scene.remove(p.group);
        this.pickups.splice(i, 1);
        continue;
      }
      if (p.ttl <= 0) { this.scene.remove(p.group); this.pickups.splice(i, 1); }
    }
  }

  _updateBattleHud(force = false) {
    if (this.mode !== 'battle' || !this.els.hp) return;
    const c = this._bhCache || (this._bhCache = {});
    const hp = Math.max(0, Math.round(this.hp));
    if (force || c.hp !== hp) {
      c.hp = hp;
      this.els.hpFill.style.width = hp + '%';
      this.els.hpNum.textContent = String(hp);
      this.els.hp.classList.toggle('low', hp <= 30);
    }
    const alive = this._aliveCount();
    const txt = this.state === 'ended'
      ? (this._battleWon ? '全部肃清' : '已阵亡')
      : `第 ${Math.max(1, this._wave)}/${this._waveMax || 1} 波 · 敌人 ${alive}`;
    if (force || c.wave !== txt) { c.wave = txt; if (this.els.wave) this.els.wave.textContent = txt; }
  }

  _losBlocked(ox, oy, oz, tx, ty, tz, dist) {
    const dx = tx - ox, dy = ty - oy, dz = tz - oz;
    const L = Math.hypot(dx, dy, dz) || 1;
    const ux = dx / L, uy = dy / L, uz = dz / L;
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i += 1) {
      const r = rayBox(ox, oy, oz, ux, uy, uz, cols[i]);
      if (r && r.t > 0.15 && r.t < L - 0.35) return true;
    }
    return false;
  }

  _enemyShoot(en, dist, speed) {
    const p = this.player;
    const yaw = en.pivot.rotation.y;
    const mx = en.x + Math.sin(yaw) * 0.45, my = en.y + en.height * 0.66, mz = en.z + Math.cos(yaw) * 0.45;
    const tx = p.pos.x, ty = p.pos.y + p.eye - 0.22, tz = p.pos.z;
    const chance = clamp(en.cfg.acc - dist * 0.014 - (speed > 3 ? 0.2 : 0) - (p.crouch ? 0.1 : 0) - (this._wave - 1) * 0.03, 0.07, 0.9);
    const hit = Math.random() < chance;
    const end = new THREE.Vector3(tx, ty, tz);
    if (!hit) {
      const side = Math.random() < 0.5 ? -1 : 1;
      end.x += side * rand(0.5, 1.3); end.y += rand(-0.3, 0.9); end.z += side * rand(0.3, 1.0);
    }
    const a = new THREE.Vector3(mx, my, mz);
    this._spawnTracer(a, end);
    this._spawnSpark(mx, my, mz);
    const vol = clamp(1.05 - dist / 55, 0.22, 0.85) * 0.9;
    this._playSfx(en.cfg.shot, vol, clamp(en.cfg.rate * rand(0.96, 1.04), 0.6, 1.35), dist / 343);
    if (hit) {
      const dmg = Math.round(rand(en.cfg.dmg[0], en.cfg.dmg[1]) * (1 + (this._wave - 1) * 0.12));
      this._damagePlayer(dmg, en.x, en.z);
    }
  }

  _damagePlayer(d, sx = null, sz = null) {
    if (this.state !== 'playing' || this.mode !== 'battle' || this._battleOver) return;
    this.hp = Math.max(0, this.hp - d);
    this._lastDamageT = this._simT;
    // 受击反馈：伤害越高，红屏越重、镜头冲击越大、音调越沉
    const n = clamp(d / 22, 0.35, 1);
    this._dmgFlash = Math.max(this._dmgFlash, 0.8 + n * 0.5);
    this._shake = Math.min(1.7, this._shake + 0.55 + n * 0.65);
    if (sx != null && sz != null) {
      // 受击方向弧：把攻击者相对玩家朝向的方位角算出来，弧段指向子弹来向
      const p = this.player;
      const dx = sx - p.pos.x, dz = sz - p.pos.z;
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);     // 玩家前向
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);      // 玩家右向
      this._hitDirAngle = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz) * 180 / Math.PI;
      this._hitDirT = 1;
      if (this.els.dmgDir) {
        this.els.dmgDir.style.transform = `rotate(${this._hitDirAngle.toFixed(1)}deg)`;
        this.els.dmgDir.style.opacity = '1';
      }
    }
    this._playSfx('hurt', 0.95, clamp(1.12 - n * 0.3, 0.8, 1.12));
    const hpEl = this.els.hp;
    if (hpEl) { hpEl.classList.remove('hit'); void hpEl.offsetWidth; hpEl.classList.add('hit'); }
    this._updateBattleHud(true);
    if (this.hp <= 0) {
      this._dmgFlash = 1.6; this._shake = 1.7;
      this._endBattle(false);
    }
  }

  _hitEnemy(en, hitY, point, dirX, dirZ, viaMelee) {
    if (!en.alive) return;
    const zone = viaMelee ? 'body' : (hitY >= en.height * 0.74 ? 'head' : hitY <= en.height * 0.4 ? 'limb' : 'body');
    const head = zone === 'head';
    const zm = viaMelee ? 1 : (this._zoneMul[zone] || 1);
    const w = this.weapons[this.cur];
    const baseDmg = viaMelee ? 110 : (w && w.ammo ? w.ammo.damage : 30);
    const dmg = Math.round(baseDmg * zm);
    en.hp -= dmg;
    this.stats.hits += 1;
    this.streak += 1;
    this._streakT = 0;
    this._spawnSpark(point.x, point.y, point.z);
    if (en.hp <= 0) {
      en.alive = false; en.dead = true; en.downT = 0;
      const l = Math.hypot(dirX, dirZ) || 1;
      en.axis.set(dirZ / l, 0, -dirX / l);
      this._kills += 1;
      this.stats.knocked += 1;
      const base = en.cfg.score + (head ? 50 : 0);
      const comboPct = Math.min(this.streak, 10) * 10;
      const combo = Math.round(base * comboPct / 100);
      const pts = base + combo;
      this.stats.score += pts;
      this._saveBest();
      const zcn = { head: '爆头', body: '躯干', limb: '肢体' }[zone];
      this._popup(`+${pts}`, `${viaMelee ? '近战击倒' : zcn + '击倒'} ${base}${combo ? ` · 连击 +${comboPct}%` : ''} · ${en.label}`, head);
      this._hitmarker(head ? 'crit' : 'kill');
      this._playSfx('kill_confirm', 0.6, head ? 1.2 : 1.0);
      this._playSfx('hitmark', 0.6, 1.2);
      if (this.streak === 5) this._playSfx('achievement', 0.4, 1.1);
      this._updateBattleHud(true);
      const gy = this._floorAt(en.x, en.z, en.y + 0.3);
      this._spawnPickup(en.x, gy > -50 ? gy : en.y, en.z, Math.random() < 0.55 ? 'ammo' : 'med');
      if (this._aliveCount() === 0 && !this._battleOver) {
        if (this._wave >= this._waveMax) this._endBattle(true);
        else {
          this._waveDelay = 3.4;
          this.stats.score += 50 * this._wave;
          this._saveBest();
          this._showNotice(`第 ${this._wave} 波肃清！+${50 * this._wave} · 下一波即将到来…`, 3.2);
          this._updateBattleHud(true);
        }
      }
    } else {
      this._hitmarker(head ? 'crit' : '');
      this._playSfx('hitmark', 0.55, head ? 1.25 : 1.02);
    }
    this._hudTick(0);
  }

  _updateBattle(dt) {
    if (this.mode !== 'battle') return;
    const p = this.player;
    // 倒地动画（阵亡后仍继续播完）
    for (let i = 0; i < this.enemies.length; i += 1) {
      const en = this.enemies[i];
      if (en.dead && en.active && en.downT < 0.9) {
        en.downT += dt;
        const k = clamp(en.downT / 0.26, 0, 1);
        en.ang = 1.46 * (k * k * (3 - 2 * k));
        en.tipper.setRotationFromAxisAngle(en.axis, en.ang);
      }
    }
    if (this._battleOver) return;
    // 受伤红屏衰减（先猛闪再快速褪去）
    if (this._dmgFlash > 0) {
      this._dmgFlash = Math.max(0, this._dmgFlash - dt * 2.6);
      if (this.els.dmg) this.els.dmg.style.opacity = Math.min(1, this._dmgFlash * 0.95).toFixed(2);
    }
    // 受击方向弧衰减
    if (this._hitDirT > 0) {
      this._hitDirT = Math.max(0, this._hitDirT - dt * 1.35);
      if (this.els.dmgDir) this.els.dmgDir.style.opacity = Math.min(1, this._hitDirT * 1.5).toFixed(2);
    }
    // 低血量：持续脉动红边 + 低沉心跳
    const low = this.hp > 0 && this.hp <= 35;
    if (low !== this._lowHpOn) {
      this._lowHpOn = low;
      this.root.classList.toggle('low-hp', low);
      if (low) this._lowHpBeat = 0.25;
    }
    if (low) {
      this._lowHpBeat -= dt;
      if (this._lowHpBeat <= 0) {
        this._lowHpBeat = clamp(0.72 + this.hp / 90, 0.72, 1.15);
        this._playSfx('land', 0.26, 0.56);
      }
    }
    // 脱战 5 秒后缓慢回血，只回到 50（更高要靠急救包）
    if (this.hp < 50 && this._simT - this._lastDamageT > 5) {
      this.hp = Math.min(50, this.hp + 6 * dt);
      this._updateBattleHud();
    }
    this._updatePickups(dt);
    if (this._waveDelay > 0) {
      this._waveDelay -= dt;
      if (this._waveDelay <= 0) this._startWave(this._wave + 1);
      return;
    }
    const ex = p.pos.x, ey = p.pos.y + p.eye - 0.2, ez = p.pos.z;
    const speed = Math.hypot(p.vel.x, p.vel.z);
    for (let i = 0; i < this.enemies.length; i += 1) {
      const en = this.enemies[i];
      if (!en.active || !en.alive) continue;
      const dx = ex - en.x, dz = ez - en.z;
      const dist = Math.hypot(dx, dz);
      const eyeY = en.y + en.height * 0.72;
      const canSee = dist < en.cfg.range && !this._losBlocked(en.x, eyeY, en.z, ex, ey, ez, dist);
      if (canSee) en.alert = Math.min(1, en.alert + dt * 5);
      else en.alert = Math.max(0, en.alert - dt * 0.7);
      if (en.alert > 0.05) {
        const want = Math.atan2(dx, dz) + ENEMY_FACING_OFFSET;
        let diff = want - en.pivot.rotation.y;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        en.pivot.rotation.y += diff * Math.min(1, dt * 6);
      }
      // ---- 动态行为：近战冲锋 / 岗哨游走 / 重装前压 ----
      en.meleeCd = Math.max(0, (en.meleeCd || 0) - dt);
      if (en.role === 'charger' && this._wave >= 2) {
        if (dist > 1.95 && dist < 40) {
          const ux = dx / (dist || 1), uz = dz / (dist || 1);
          const nx = en.x + ux * 3.3 * dt, nz = en.z + uz * 3.3 * dt;
          if (!this._enemyBlocked(nx, nz, en.y) && Math.abs(this._floorAt(nx, nz, en.y + 0.5) - en.y) < 0.3) { en.x = nx; en.z = nz; }
          const wy = Math.atan2(ux, uz);
          let df = wy - en.pivot.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
          en.pivot.rotation.y += df * Math.min(1, dt * 8);
        } else if (dist <= 1.95 && en.meleeCd <= 0) {
          en.meleeCd = 1.4;
          this._playSfx('shot_knife', 0.6, 0.9);
          this._damagePlayer(Math.round(rand(en.cfg.dmg[0], en.cfg.dmg[1]) * 1.3), en.x, en.z);
          if (this.state !== 'playing' || this._battleOver) return;
        }
      } else if (en.moving) {
        const mdx = en.moveX - en.x, mdz = en.moveZ - en.z;
        const md = Math.hypot(mdx, mdz);
        if (md < 0.12) {
          en.moving = false; en.roamCd = rand(3.5, 6.5);
        } else {
          const st = Math.min(md, en.moveSpeed * dt);
          en.x += (mdx / md) * st; en.z += (mdz / md) * st;
          const wy = Math.atan2(mdx, mdz);
          let df = wy - en.pivot.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
          en.pivot.rotation.y += df * Math.min(1, dt * 7);
        }
      } else if (en.role === 'heavy') {
        if (canSee && en.alert >= 0.6 && dist > 11) {
          const ux = dx / (dist || 1), uz = dz / (dist || 1);
          const nx = en.x + ux * 1.15 * dt, nz = en.z + uz * 1.15 * dt;
          if (!this._enemyBlocked(nx, nz, en.y) && Math.abs(this._floorAt(nx, nz, en.y + 0.5) - en.y) < 0.3) { en.x = nx; en.z = nz; }
        }
      } else if (en.role === 'roam') {
        en.roamCd = (en.roamCd || 0) - dt;
        if (en.roamCd <= 0 && en.burst <= 0) {
          en.roamCd = rand(4.5, 7.5);
          const pt = this._freePointAround(en.homeX, en.homeZ, en.y, 1.8, 3.2, ex, ez, 5.5);
          if (pt && Math.hypot(pt[0] - en.x, pt[1] - en.z) > 0.8) {
            en.moveX = pt[0]; en.moveZ = pt[1]; en.moving = true; en.moveSpeed = 1.7;
          }
        }
      }
      en.pivot.position.set(en.x, en.y, en.z);
      en.cd -= dt;
      if (canSee && en.alert >= 0.6) {
        if (en.cd <= 0 && en.burst <= 0) {
          en.burst = en.cfg.burst;
          en.burstT = 0;
          en.cd = rand(en.cfg.cd[0], en.cfg.cd[1]) / (1 + (this._wave - 1) * 0.08);
        }
        if (en.burst > 0) {
          en.burstT -= dt;
          if (en.burstT <= 0) {
            en.burst -= 1;
            en.burstT = en.cfg.gap;
            this._enemyShoot(en, dist, speed);
            if (this.state !== 'playing' || this._battleOver) return;
          }
        }
      }
    }
  }

  _endBattle(win) {
    if (this._battleOver) return;
    this._battleOver = true;
    this._battleWon = !!win;
    this._record(win ? 'win' : 'loss');
    this.state = 'ended';
    if (document.pointerLockElement === this.canvas) { try { document.exitPointerLock(); } catch { /* ignore */ } }
    this._debugLock = false;
    this.root.classList.remove('playing', 'scoped');
    this._clearInput();
    this.root.classList.remove('low-hp');
    this._lowHpOn = false;
    if (this.els.dmg) this.els.dmg.style.opacity = win ? '0' : '0.55';
    if (this.els.dmgDir) this.els.dmgDir.style.opacity = '0';
    this._hitDirT = 0;
    this._updateBattleHud(true);
    this._bgmVolume(0.06);
    this._playSfx(win ? 'achievement' : 'hurt', 0.8, win ? 1.0 : 0.82);
    this._showResult(win ? 'win' : 'lose');
    this._renderOnce();
  }

  _updateTargets(dt) {
    const list = this.targets;
    for (let i = 0; i < list.length; i += 1) {
      const tg = list[i];
      if (tg.down) {
        tg.t += dt;
        const k = clamp(tg.t / 0.15, 0, 1);
        tg.pivot.rotation.z = -1.45 * (k * k * (3 - 2 * k));
        if (tg.t > 2.3) { tg.down = false; tg.t = 0; }
      } else if (tg.pivot.rotation.z < -0.0005) {
        tg.pivot.rotation.z = damp(tg.pivot.rotation.z, 0, 16, dt);
        if (tg.pivot.rotation.z > -0.002) tg.pivot.rotation.z = 0;
      }
    }
  }

  _vmUpdate(dt) {
    const ws = this.wstate, cur = this.cur, cfg = WEAPON_VIEW[cur];
    const slots = this.vmSlots || {};
    for (const k in slots) slots[k].visible = (k === cur) && !this.scoped;
    const slot = slots[cur];
    if (!slot || !cfg) return;
    const p = this.player, w = this.weapons[cur];
    // 鼠标惯性摆动
    this._swayX = damp(this._swayX, clamp(-this._muzzleDX * 0.0005, -0.032, 0.032), 10, dt);
    this._swayY = damp(this._swayY, clamp(this._muzzleDY * 0.00042, -0.026, 0.026), 10, dt);
    this._muzzleDX = 0; this._muzzleDY = 0;
    // 行走晃动
    const sp = Math.hypot(p.vel.x, p.vel.z);
    this._bobAmt = damp(this._bobAmt, p.onGround ? clamp(sp / 7, 0, 1) : 0.15, 8, dt);
    const bobX = Math.sin(p.bobT) * 0.011 * this._bobAmt;
    const bobY = -Math.abs(Math.sin(p.bobT)) * 0.01 * this._bobAmt;
    this._vmKick = damp(this._vmKick, 0, 15, dt);
    this._swing = damp(this._swing, 0, 10, dt);
    let rl = 0;
    if (ws.reloading > 0 && w.ammo) {
      const pr = clamp(1 - ws.reloading / w.ammo.reload_time, 0, 1);
      rl = Math.sin(pr * Math.PI);
    }
    const sw = ws.switching > 0 ? ws.switching / 0.38 : 0;
    const kick = ws.vmKick;
    // 冲刺姿态：枪身压低、枪口微偏
    this._sprintBlend = damp(this._sprintBlend, this._sprinting && p.onGround ? 1 : 0, 8, dt);
    const sb = this._sprintBlend;
    // 检视（F）：抬起居中 → 侧转展示 → 复位
    let ix = 0, iy = 0, iz = 0, irx = 0, iry = 0, irz = 0;
    if (this._inspectT > 0) {
      const ip = INSPECT_POSE[cur] || INSPECT_POSE.ak;
      const u = clamp(1 - this._inspectT / Math.max(0.01, this._inspectDur), 0, 1);
      const raw = Math.min(1, u / 0.15) * Math.min(1, (1 - u) / 0.2);
      const e = raw * raw * (3 - 2 * raw);
      const sweep = Math.sin(Math.PI * clamp((u - 0.05) / 0.88, 0, 1));
      ix = e * ip.dx; iy = e * ip.dy; iz = e * ip.dz;
      irx = e * ip.rx;
      iry = e * ip.ry * sweep + e * 0.22;
      irz = e * ip.rz * sweep;
    }
    slot.position.set(
      cfg.pos[0] + this._swayX + bobX + this._swing * 0.035 + ix - sb * 0.025 + sb * Math.sin(this._bobT) * 0.012,
      cfg.pos[1] + this._swayY + bobY - rl * 0.19 - sw * 0.32 - clamp(p.landT / 0.16, 0, 1) * 0.02 + iy - sb * 0.035,
      cfg.pos[2] + kick * 0.05 - this._swing * 0.10 + iz + sb * 0.02,
    );
    slot.rotation.set(
      -kick * 0.055 - rl * 0.55 - sw * 0.4 + this._swing * 0.6 + irx - sb * 0.26,
      this._swayX * 1.8 + rl * 0.28 - this._swing * 0.4 + iry + sb * 0.4,
      rl * 0.5 - this._swayX * 2.4 + this._swing * 0.35 + irz + sb * 0.16,
    );
  }

  // ------------------------------------------------------------ HUD
  _zoneAt(x, z) {
    const zones = this.layout.zones;
    for (let i = 0; i < zones.length; i += 1) {
      const r = zones[i].rect;
      if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) return zones[i];
    }
    return { id: 'site', name: '训练基地外场', en: 'Base Yard' };
  }

  _zoneCheck() {
    const p = this.player;
    const found = this._zoneAt(p.pos.x, p.pos.z);
    if (!this.zone || this.zone.id !== found.id) {
      this.zone = found;
      if (this.els.zoneName) this.els.zoneName.textContent = found.name;
      if (this.els.zoneEn) this.els.zoneEn.textContent = found.en;
      // 室内（对战馆 / 机库 / 后院）混响更湿
      if (this.audio && this.audio.ok && this.audio.wetGain) {
        const indoor = ['lasertag', 'hangar', 'courtyard'].includes(found.id);
        try { this.audio.wetGain.gain.value = indoor ? 0.36 : 0.07; } catch { /* ignore */ }
      }
      if (this.state === 'playing') {
        const tip = this.mode === 'battle' ? BATTLE_TIPS[found.id] : ZONE_TIPS[found.id];
        if (tip) this._showNotice(tip, 3.4);
      }
    }
  }

  _hudTick(dt) {
    const w = this.weapons[this.cur];
    if (!w) return;
    const ws = this.wstate;
    const c = this._hudCache;
    const score = this.stats.score;
    const acc = this.stats.shots > 0 ? Math.round((this.stats.hits / this.stats.shots) * 100) : 0;
    if (c.score !== score) { c.score = score; this.els.score.textContent = String(score); }
    if (c.best !== this.stats.best) { c.best = this.stats.best; this.els.best.textContent = String(this.stats.best); }
    if (c.knocked !== this.stats.knocked) { c.knocked = this.stats.knocked; this.els.knocked.textContent = String(this.stats.knocked); }
    if (c.streak !== this.streak) {
      c.streak = this.streak;
      this.els.streak.textContent = '×' + this.streak;
      this.els.streak.parentElement.classList.toggle('on', this.streak >= 2);
      const mtxt = this.streak >= 1 ? `连击 +${Math.min(this.streak, 10) * 10}%` : '';
      if (this.els.mult) { this.els.mult.hidden = !mtxt; this.els.mult.textContent = mtxt; }
    }
    if (c.acc !== acc) { c.acc = acc; this.els.acc.textContent = acc + '%'; }
    if (this.mode === 'training') {
      const dtxt = this._drillOn && this._drill ? `${this._drill.name} · ${this._drillT.toFixed(1)}s` : '';
      if (c.drill !== dtxt) {
        c.drill = dtxt;
        if (this.els.drillTimer) { this.els.drillTimer.hidden = !dtxt; this.els.drillTimer.textContent = dtxt; }
      }
    }
    const mag = this.mags[this.cur];
    if (c.cur !== this.cur) {
      c.cur = this.cur;
      c.mag = null; c.rsv = null;
      this.els.weaponName.textContent = w.name;
      this.els.weaponCn.textContent = w.cn + ' · ' + w.slot.toUpperCase();
    }
    if (c.mag !== mag) { c.mag = mag; this.els.ammoMag.textContent = w.kind === 'melee' ? '∞' : String(mag); }
    const rsvTxt = w.kind === 'melee' ? '∞' : (this.mode === 'battle' ? String(this.reserve[this.cur] || 0) : '∞');
    if (c.rsv !== rsvTxt) { c.rsv = rsvTxt; if (this.els.ammoMax) this.els.ammoMax.textContent = rsvTxt; }
    if (c.label !== w.label) { c.label = w.label; this.els.weaponHint.textContent = w.label; }
    const reloading = ws.reloading > 0;
    if (c.reloading !== reloading) {
      c.reloading = reloading;
      this.els.weapon.classList.toggle('reloading', reloading);
      if (reloading) this.els.weaponHint.textContent = '装填中…';
      else this.els.weaponHint.textContent = w.label + ' · R 换弹';
    }
    const low = w.kind === 'gun' && mag <= Math.max(1, Math.ceil(w.magSize * 0.25)) && !reloading;
    if (c.low !== low) { c.low = low; this.els.weapon.classList.toggle('low', low); }
    if (reloading && w.ammo) {
      const pr = clamp(1 - ws.reloading / w.ammo.reload_time, 0, 1);
      if (this.els.reloadFill) this.els.reloadFill.style.width = (pr * 100).toFixed(1) + '%';
    }
    // 准星开合
    if (w.spread) {
      const gap = clamp(5 + this._currentSpread(w) * 2.4, 4, 34);
      if (Math.abs(gap - (c.gap || 0)) > 0.25) {
        c.gap = gap;
        if (this.els.cross) this.els.cross.style.setProperty('--gap', gap.toFixed(1) + 'px');
      }
    }
  }

  _renderPauseStats() {
    const s = this.stats;
    const acc = s.shots > 0 ? Math.round((s.hits / s.shots) * 100) : 0;
    this.els.pauseStats.innerHTML =
      `<div><span>总分 SCORE</span><b class="amber">${s.score}</b></div>` +
      `<div><span>击倒靶标</span><b>${s.knocked}</b></div>` +
      `<div><span>命中率</span><b>${acc}%</b></div>` +
      `<div><span>最高连击</span><b>×${this._maxStreak || this.streak}</b></div>`;
  }

  // ------------------------------------------------------------ 主循环
  _frame() {
    this._raf = requestAnimationFrame(this._frame);
    this._frameCount = (this._frameCount || 0) + 1;
    const now = performance.now();
    let dt = this._lastT ? Math.min(0.05, (now - this._lastT) / 1000) : 0;
    this._lastT = now;
    if (dt <= 0) dt = 1 / 60;
    if (this.state === 'playing') {
      this._update(dt);
    }
    this._renderScene();
  }

  _renderScene() {
    const r = this.renderer;
    if (!r || !this.camera || !this.scene) return;
    r.autoClear = true;
    r.setRenderTarget(null);
    r.render(this.scene, this.camera);
    this._drawCalls = r.info.render.calls;
    this._triangles = r.info.render.triangles;
    const w = this.weapons[this.cur];
    if (!this.scoped || !w || !w.zoomFov) return;
    // 镜内画面：同机位、窄 FOV 渲染到 RT
    const sc = this.scopeCam;
    sc.position.copy(this.camera.position);
    sc.rotation.copy(this.camera.rotation);
    sc.fov = w.zoomFov;
    sc.aspect = 1;
    sc.updateProjectionMatrix();
    sc.updateMatrixWorld(true);
    r.setRenderTarget(this.scopeRT);
    r.render(this.scene, sc);
    r.setRenderTarget(null);
    // 圆形镜片盖回屏幕中央
    r.autoClear = false;
    r.clearDepth();
    r.render(this.scopeScene, this.scopeOrtho);
    r.autoClear = true;
    this._scopePass += 1;
  }

  _renderOnce() {
    if (!this.renderer || !this.camera || !this.scene) return;
    this._resize();
    // 先摆好相机再画
    const p = this.player;
    this.camera.rotation.set(p.pitch, p.yaw, 0);
    this.camera.position.set(p.pos.x, p.pos.y + p.eye, p.pos.z);
    this.camera.updateMatrixWorld();
    if (this.vmSlots) for (const k in this.vmSlots) this.vmSlots[k].visible = false;
    this._renderScene();
  }

  _update(dt) {
    const w = this.weapons[this.cur];
    const ws = this.wstate;
    const p = this.player;
    this._simT += dt;
    // 训练课目：倒计时与激光馆移动靶
    if (this.mode === 'training') {
      if (this._drillOn) {
        this._drillT -= dt;
        if (this._drillT <= 0) { this._drillT = 0; this._endDrill(); return; }
      }
      this._updateLaserTargets(dt);
    }
    // 开镜
    if (this._inspectT > 0) this._inspectT = Math.max(0, this._inspectT - dt);
    const wantScope = !!(this.triggerRight && this.cur === 'awm' && w && w.zoomFov && ws.reloading <= 0 && ws.switching <= 0 && this._inspectT <= 0);
    this.scoped = wantScope;
    // 主相机不因开镜变焦（画中画倍镜）；冲刺时轻微拉 FOV 增强速度感
    const targetFov = this.scoped ? BASE_FOV : BASE_FOV + (this._sprinting ? 3.5 : 0) + Math.min(2.6, this._shake * 2.2);
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = damp(this.camera.fov, targetFov, 7, dt);
      this.camera.updateProjectionMatrix();
    }
    this._zoomScale = this.scoped ? Math.tan((w && w.zoomFov ? w.zoomFov : 60) * 0.5 * DEG) / Math.tan(BASE_FOV * 0.5 * DEG) : 1;
    this.root.classList.toggle('scoped', this.scoped);

    // 移动
    this._updateMove(dt);

    // 相机：后坐 + 受击镜头冲击（多频正弦抖动，按 _shake 衰减）
    let shP = 0, shY = 0, shR = 0;
    if (this._shake > 0.001) {
      this._shake = Math.max(0, this._shake - dt * (1.5 + this._shake * 2.0));
      const a = this._shake, ts = this._simT;
      const n1 = Math.sin(ts * 61.3) * 0.6 + Math.sin(ts * 97.7 + 1.3) * 0.4;
      const n2 = Math.sin(ts * 71.9 + 2.1) * 0.6 + Math.sin(ts * 113.1) * 0.4;
      const n3 = Math.sin(ts * 53.7 + 0.7);
      shY = n1 * a * 0.034;
      shP = n2 * a * 0.028;
      shR = n3 * a * 0.036;
    }
    this.camera.rotation.set(p.pitch + this.recoil.pitch + shP, p.yaw + this.recoil.yaw + shY, p.roll + shR);
    this.camera.position.set(p.pos.x, (p.pos.y + p.eye + p.bobY) + (this._shake > 0.001 ? Math.sin(this._simT * 83.1) * this._shake * 0.018 : 0), p.pos.z);
    this.camera.updateMatrixWorld(true);

    // 后坐恢复
    const rec = w.recoil ? w.recoil.recover : 8;
    this.recoil.pitch = damp(this.recoil.pitch, 0, rec, dt);
    this.recoil.yaw = damp(this.recoil.yaw, 0, rec * 0.85, dt);

    // 武器计时
    if (ws.cooldown > 0) ws.cooldown = Math.max(0, ws.cooldown - dt);
    if (ws.heat > 0 && w.spread) ws.heat = Math.max(0, ws.heat - dt * (1.2 + w.spread.heat * 2.2));
    if (ws.switching > 0) ws.switching = Math.max(0, ws.switching - dt);
    if (ws.reloading > 0) {
      ws.reloading -= dt;
      if (ws.reloading <= 0) {
        ws.reloading = 0;
        if (this.mode === 'battle') {
          const need = w.magSize - (this.mags[this.cur] || 0);
          const have = this.reserve[this.cur] || 0;
          const take = Math.min(need, have);
          this.mags[this.cur] = (this.mags[this.cur] || 0) + take;
          this.reserve[this.cur] = have - take;
          if (take <= 0) this._showNotice('备弹耗尽 · 击倒敌人拾取弹药箱', 2.0);
        } else {
          this.mags[this.cur] = w.magSize;
        }
        this._playSfx('reload_done', 0.65);
        this._hudCache.reloading = null;
        this._hudTick(0);
      }
    }
    // 连发
    if (this.trigger && w.kind === 'gun' && w.ammo.auto && ws.cooldown <= 0 && ws.reloading <= 0 && ws.switching <= 0) {
      this._fire();
    }
    // 连击记录
    if (this.streak > (this._maxStreak || 0)) this._maxStreak = this.streak;
    // 靶 / 特效 / 模型
    this._updateTargets(dt);
    this._updateFigures(dt);
    if (this.mode === 'battle') this._updateBattle(dt);
    this._updateFx(dt);
    this._vmUpdate(dt);
    // 区域与 HUD
    this._zoneCheck();
    this._hudTick(dt);
  }
}
