// 星射击 · 训练场选址页
// 载入 web/maps/maps.json 中的候选地图 GLB，用 three.js + OrbitControls 逐张预览：
// 左键拖动旋转 / 滚轮缩放 / 右键平移，点击左侧卡片或 ← → 切换，点「选这张」记录选择。

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = (s) => document.querySelector(s);
const PICK_KEY = 'starshooter.mapPick';
const DEFAULT_DIR = new THREE.Vector3(0.74, 0.5, 1.0).normalize();

const els = {
  canvas: $('#stage'), list: $('#list'), count: $('#count'), pickName: $('#pick-name'),
  idx: $('#i-idx'), name: $('#i-name'), en: $('#i-en'), tags: $('#i-tags'), desc: $('#i-desc'),
  fit: $('#i-fit'), tris: $('#s-tris'), size: $('#s-size'), nodes: $('#s-nodes'), mats: $('#s-mats'),
  dims: $('#s-dims'), source: $('#i-source'),
  btnReset: $('#btn-reset'), btnRotate: $('#btn-rotate'), btnWire: $('#btn-wire'), btnPick: $('#btn-pick'),
  loading: $('#loading'), ldName: $('#ld-name'), ldFill: $('#ld-fill'), ldPct: $('#ld-pct'), toast: $('#toast'),
};

const state = {
  maps: [], byKey: new Map(), activeKey: null, pick: null,
  loaded: false, ready: false, error: null,
  wire: false, autoRotate: true,
  meshes: 0, mats: 0, dims: [0, 0, 0], cameraDist: 0,
};

let renderer, scene, camera, controls, pmrem;
let current = null;          // { key, root }
let loadToken = 0;
let hideLoadingOnFrame = false;
let currentLoadedBytes = 0;

// ---------- 渲染器 / 场景 ----------
function initGL() {
  renderer = new THREE.WebGLRenderer({
    canvas: els.canvas, antialias: true, powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.97;

  scene = new THREE.Scene();
  scene.background = makeBackground();
  pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.8;

  camera = new THREE.PerspectiveCamera(46, 1, 0.05, 5000);
  camera.position.set(14, 10, 18);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.82;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.8;
  controls.screenSpacePanning = true;
  controls.autoRotate = state.autoRotate;
  controls.autoRotateSpeed = 0.72;
  controls.target.set(0, 1, 0);

  // 灯光：半球环境 + 暖色主光 + 冷色轮廓光（位置在 frameModel 里跟随模型尺度）
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x2b2620, 0.3));
  const key = new THREE.DirectionalLight(0xfff0dc, 1.25);
  const rim = new THREE.DirectionalLight(0x86aaff, 0.7);
  scene.add(key, key.target, rim, rim.target);
  scene.userData.key = key;
  scene.userData.rim = rim;

  resize();
  window.addEventListener('resize', resize);
}

function makeBackground() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#0a1320');
  grad.addColorStop(0.42, '#152436');
  grad.addColorStop(0.6, '#0d1622');
  grad.addColorStop(1.0, '#04070b');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

// ---------- 取景 ----------
// 避让左右面板：把模型各网格的包围盒角点投影到屏幕，迭代缩放相机距离，
// 让模型刚好填满「左侧列表」与「右侧信息面板」之间的空白区域。
const _fitCam = new THREE.PerspectiveCamera();
const _v = new THREE.Vector3();
const _fitPoints = [];
const _fitTmp = new THREE.Vector3();

function safeRegion() {
  const w = window.innerWidth, h = window.innerHeight;
  const listR = els.list.getBoundingClientRect();
  const infoR = document.querySelector('.info').getBoundingClientRect();
  let l = 16, r = w - 16, t = 70, b = h - 52;
  if (w > 960) {
    l = Math.max(l, listR.right + 16);
    r = Math.min(r, infoR.left - 16);
  } else {
    t = Math.max(t, infoR.bottom + 8);
    b = Math.min(b, listR.top - 8);
  }
  if (r - l < 180) { l = 16; r = w - 16; }
  if (b - t < 160) { t = 64; b = h - 44; }
  return { l, r, t, b, w, h };
}

function collectFitPoints(root) {
  _fitPoints.length = 0;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const bb = o.geometry.boundingBox || (o.geometry.computeBoundingBox(), o.geometry.boundingBox);
    if (!bb || bb.isEmpty()) return;
    for (const x of [bb.min.x, bb.max.x]) {
      for (const y of [bb.min.y, bb.max.y]) {
        for (const z of [bb.min.z, bb.max.z]) {
          _fitPoints.push(new THREE.Vector3(x, y, z).applyMatrix4(o.matrixWorld));
        }
      }
    }
  });
}

function frameModel(dir) {
  if (!current) return;
  const box = new THREE.Box3().setFromObject(current.root);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(0.001, size.length() * 0.5);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const d = (dir ? dir.clone() : DEFAULT_DIR.clone()).normalize();

  collectFitPoints(current.root);
  const pts = _fitPoints.length
    ? _fitPoints
    : [new THREE.Vector3(box.min.x, box.min.y, box.min.z), new THREE.Vector3(box.max.x, box.max.y, box.max.z)];

  const reg = safeRegion();
  const cx = (reg.l + reg.r) * 0.5, cy = (reg.t + reg.b) * 0.5;
  const hw = (reg.r - reg.l) * 0.5, hh = (reg.b - reg.t) * 0.5;

  _fitCam.fov = camera.fov;
  _fitCam.aspect = reg.w / reg.h;
  _fitCam.near = Math.max(0.02, radius / 400);
  _fitCam.far = radius * 80;
  _fitCam.updateProjectionMatrix();

  let dist = (radius / Math.sin(fov * 0.5)) * 1.3;
  let ratio = 1;
  for (let iter = 0; iter < 6; iter += 1) {
    _fitCam.position.copy(center).addScaledVector(d, dist);
    _fitCam.lookAt(center);
    _fitCam.updateMatrixWorld(true);
    ratio = 0;
    for (const p of pts) {
      _fitTmp.copy(p).project(_fitCam);
      const px = (_fitTmp.x * 0.5 + 0.5) * reg.w;
      const py = (-_fitTmp.y * 0.5 + 0.5) * reg.h;
      const ox = Math.abs(px - cx) / hw;
      const oy = Math.abs(py - cy) / hh;
      ratio = Math.max(ratio, ox, oy, _fitTmp.z > 1 ? 3 : 0);
    }
    if (ratio <= 1.0001 && ratio > 0.93) break;
    if (ratio < 0.05) ratio = 0.05;
    dist = Math.max(radius * 0.35, dist * Math.min(4, Math.max(0.3, ratio)) * 1.01);
  }
  dist *= 1.05; // 留一点余量，自动旋转时不至于立刻贴到面板上

  camera.position.copy(center).addScaledVector(d, dist);
  camera.near = Math.max(0.02, radius / 400);
  camera.far = radius * 80;
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.minDistance = radius * 0.04;
  controls.maxDistance = radius * 9;
  controls.update();

  const key = scene.userData.key;
  const rim = scene.userData.rim;
  key.position.copy(center).addScaledVector(new THREE.Vector3(0.55, 1.0, 0.4).normalize(), radius * 3.2);
  key.target.position.copy(center);
  rim.position.copy(center).addScaledVector(new THREE.Vector3(-0.7, 0.55, -0.8).normalize(), radius * 2.6);
  rim.target.position.copy(center);

  state.dims = [size.x, size.y, size.z];
  state.cameraDist = dist;
  els.dims.textContent = `${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} m`;
  els.dims.title = `中心 (${center.x.toFixed(1)}, ${center.y.toFixed(1)}, ${center.z.toFixed(1)}) · 取景占比 ${(ratio).toFixed(2)} · ${pts.length} 采样点`;
}

// ---------- 释放旧模型 ----------
function disposeRoot(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        for (const k in m) {
          const v = m[k];
          if (v && v.isTexture) v.dispose();
        }
        m.dispose();
      }
    }
  });
}

function prepareRoot(root) {
  let meshes = 0;
  const mats = new Set();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes += 1;
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.add(m));
    o.castShadow = false;
    o.receiveShadow = false;
  });
  // 线框状态应用到新模型
  for (const m of mats) m.wireframe = state.wire;
  state.meshes = meshes;
  state.mats = mats.size;
}

// ---------- 选择 / 载入 ----------
async function select(key, opts = {}) {
  const meta = state.byKey.get(key);
  if (!meta) return;
  const token = ++loadToken;
  state.activeKey = key;
  state.loaded = false;
  state.ready = false;
  state.error = null;
  state.dims = [0, 0, 0];
  currentLoadedBytes = 0;

  renderList();
  renderInfo(meta);
  showLoading(meta, true, 0);

  if (opts.hash !== false) {
    try { history.replaceState(null, '', '#' + key); } catch { /* file:// 下忽略 */ }
  }

  const loader = new GLTFLoader();
  try {
    const gltf = await new Promise((resolve, reject) => {
      loader.load(
        './' + meta.file,
        resolve,
        (ev) => {
          if (token !== loadToken) return;
          if (ev && ev.total) {
            showLoading(meta, true, Math.min(1, ev.loaded / ev.total));
          } else if (ev && ev.loaded) {
            currentLoadedBytes = ev.loaded;
            els.ldPct.textContent = `${(ev.loaded / 1048576).toFixed(1)} MB`;
          }
        },
        reject,
      );
    });
    if (token !== loadToken) { disposeRoot(gltf.scene); return; }

    if (current) {
      scene.remove(current.root);
      disposeRoot(current.root);
      current = null;
    }
    const root = gltf.scene;
    prepareRoot(root);
    scene.add(root);
    current = { key, root };
    state.loaded = true;
    frameModel();
    hideLoadingOnFrame = true;
  } catch (err) {
    if (token !== loadToken) return;
    console.error('[maps] load failed', key, err);
    state.error = String((err && err.message) || err);
    showLoading(meta, false, 0);
    els.ldPct.textContent = '载入失败';
    els.ldName.textContent = meta.name + ' · 载入失败（' + state.error.slice(0, 80) + '）';
    toast('载入失败：' + meta.name);
  }
}

function showLoading(meta, on, progress) {
  els.ldName.textContent = on ? `正在载入 · ${meta.name}` : meta.name;
  els.loading.classList.toggle('on', !!on);
  if (on) {
    els.ldFill.style.width = `${Math.round(progress * 100)}%`;
    els.ldPct.textContent = `${Math.round(progress * 100)}%`;
  }
}

// ---------- DOM 渲染 ----------
function buildList() {
  const frag = document.createDocumentFragment();
  const head = document.createElement('div');
  head.className = 'list-head';
  head.innerHTML = '<span>候选地图 · 点击切换</span><b>CC0 可商用</b>';
  frag.appendChild(head);

  state.maps.forEach((m, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card';
    btn.dataset.key = m.key;
    btn.innerHTML =
      `<span class="no">${String(i + 1).padStart(2, '0')}</span>` +
      `<span class="ct">` +
        `<span class="cn">${m.name}</span>` +
        `<span class="ce">${m.en}</span>` +
        `<span class="cm">${m.tags.map((t) => `<i>${t}</i>`).join('')}<em>${fmtTris(m.tris)}面 · ${fmtSize(m.bytes)}</em></span>` +
      `</span>` +
      `<span class="tick" aria-hidden="true">▸</span>`;
    btn.addEventListener('click', () => { if (state.activeKey !== m.key) select(m.key); });
    frag.appendChild(btn);
  });
  els.list.innerHTML = '';
  els.list.appendChild(frag);
  els.count.textContent = String(state.maps.length);
}

function renderList() {
  for (const card of els.list.querySelectorAll('.card')) {
    const key = card.dataset.key;
    const active = key === state.activeKey;
    const picked = key === state.pick;
    card.classList.toggle('active', active);
    card.classList.toggle('picked', picked);
    const tick = card.querySelector('.tick');
    tick.textContent = picked ? '★' : '▸';
    tick.title = picked ? '已选定' : '';
    if (active) card.setAttribute('aria-current', 'true'); else card.removeAttribute('aria-current');
  }
  const active = els.list.querySelector('.card.active');
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function renderInfo(m) {
  const i = state.maps.indexOf(m);
  els.idx.textContent = String(i + 1).padStart(2, '0');
  els.name.textContent = m.name;
  els.en.textContent = m.en;
  els.en.title = m.kit;
  els.tags.innerHTML = m.tags.map((t) => `<span>${t}</span>`).join('');
  els.desc.textContent = m.desc;
  els.fit.textContent = m.fit;
  els.tris.textContent = m.tris.toLocaleString('en-US');
  els.size.textContent = fmtSize(m.bytes);
  els.nodes.textContent = String(m.nodes);
  els.mats.textContent = `${m.mats} / ${m.imgs}`;
  els.dims.textContent = '载入后实测…';
  els.source.href = m.source;
  els.source.textContent = `素材来源：${m.kit} @ 3DAssets.dev ↗`;
  renderPickUI();
}

function renderPickUI() {
  const picked = state.pick ? state.byKey.get(state.pick) : null;
  els.pickName.textContent = picked ? picked.name : '未选择';
  const isPicked = !!picked && picked.key === state.activeKey;
  els.btnPick.classList.toggle('picked', isPicked);
  els.btnPick.textContent = isPicked ? '★ 已选定为训练场' : '选这张作为训练场';
  els.btnRotate.textContent = state.autoRotate ? '自动旋转：开' : '自动旋转：关';
  els.btnRotate.classList.toggle('on', state.autoRotate);
  els.btnWire.classList.toggle('on', state.wire);
}

function pick() {
  if (!state.activeKey) return;
  const m = state.byKey.get(state.activeKey);
  state.pick = state.activeKey;
  try { localStorage.setItem(PICK_KEY, state.pick); } catch { /* 隐私模式忽略 */ }
  renderPickUI();
  renderList();
  toast(`★ 已选定「${m.name}」`);
}

function toggleRotate() {
  state.autoRotate = !state.autoRotate;
  controls.autoRotate = state.autoRotate;
  renderPickUI();
}

function resetView() {
  frameModel();
}

function toggleWire() {
  state.wire = !state.wire;
  if (current) {
    current.root.traverse((o) => {
      if (o.isMesh && o.material) {
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.wireframe = state.wire; });
      }
    });
  }
  renderPickUI();
}

let toastTimer = 0;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('on'), 2200);
}

function fmtTris(n) {
  if (n >= 10000) return (n / 10000).toFixed(1) + ' 万';
  return String(n);
}
function fmtSize(b) {
  return (b / 1048576).toFixed(2) + ' MB';
}

function step(delta) {
  if (!state.maps.length) return;
  const i = state.maps.findIndex((m) => m.key === state.activeKey);
  const next = (i + delta + state.maps.length) % state.maps.length;
  select(state.maps[next].key);
}

// ---------- 输入绑定 ----------
function bindUI() {
  els.btnReset.addEventListener('click', resetView);
  els.btnRotate.addEventListener('click', toggleRotate);
  els.btnWire.addEventListener('click', toggleWire);
  els.btnPick.addEventListener('click', pick);
  els.canvas.addEventListener('dblclick', resetView);

  window.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const k = ev.key;
    if (k === 'ArrowLeft') { ev.preventDefault(); step(-1); }
    else if (k === 'ArrowRight') { ev.preventDefault(); step(1); }
    else if (k === ' ') { ev.preventDefault(); toggleRotate(); }
    else if (k === 'r' || k === 'R') resetView();
    else if (k === 'w' || k === 'W') toggleWire();
  });
  window.addEventListener('hashchange', () => {
    const key = location.hash.slice(1);
    if (state.byKey.has(key) && key !== state.activeKey) select(key, { hash: false });
  });
}

// ---------- 主循环 ----------
function animate() {
  controls.update();
  renderer.render(scene, camera);
  if (hideLoadingOnFrame) {
    hideLoadingOnFrame = false;
    state.ready = true;
    els.loading.classList.remove('on');
  }
}

// ---------- 启动 ----------
async function boot() {
  try {
    const res = await fetch('./maps/maps.json', { cache: 'no-cache' });
    const data = await res.json();
    state.maps = data.maps || [];
    state.maps.forEach((m) => state.byKey.set(m.key, m));
  } catch (err) {
    console.error(err);
    document.body.classList.add('no-webgl');
    toast('maps.json 载入失败');
    return;
  }

  try {
    try { state.pick = localStorage.getItem(PICK_KEY); } catch { state.pick = null; }
    if (!state.byKey.has(state.pick)) state.pick = null;

    buildList();
    initGL();
    bindUI();
    renderPickUI();
    renderer.setAnimationLoop(animate);

    const hashKey = location.hash.slice(1);
    const first = state.byKey.has(hashKey) ? hashKey : (state.pick || state.maps[0].key);
    await select(first, { hash: false });
  } catch (err) {
    console.error(err);
    document.body.classList.add('no-webgl');
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:50%;top:58%;transform:translate(-50%,-50%);color:#93a3b1;font-size:14px;z-index:2';
    box.textContent = '初始化 WebGL 失败：' + ((err && err.message) || err);
    document.body.appendChild(box);
  }
}

// 验证 / 调试句柄
window.__maps = {
  select,
  setCamera(px, py, pz, tx, ty, tz) {
    state.autoRotate = false;
    controls.autoRotate = false;
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    controls.update();
    renderPickUI();
  },
  step,
  pick,
  toggleWire,
  toggleRotate,
  resetView,
  state: () => ({
    activeKey: state.activeKey, loaded: state.loaded, ready: state.ready, error: state.error,
    pick: state.pick, wire: state.wire, autoRotate: state.autoRotate,
    meshes: state.meshes, mats: state.mats, dims: state.dims.map((v) => +v.toFixed(2)),
    cameraDist: +state.cameraDist.toFixed(2),
    cameraPos: camera ? [+camera.position.x.toFixed(2), +camera.position.y.toFixed(2), +camera.position.z.toFixed(2)] : null,
    count: state.maps.length,
    loadingOn: els.loading.classList.contains('on'),
  }),
};

boot();
