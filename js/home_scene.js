// 星射击 · 主界面实景背景：加载训练场整合地图（training_ground.glb），四页共用一张图：
//   home     基地全景慢环绕
//   armory   广场西侧 3D 武器展台（5 把实模武器旋转展示，面板与展台用锚线相连）
//   scores   俯瞰实弹靶场弹道
//   settings 霓虹激光馆与广场星徽
// 只在主界面（未进入训练/对战）时渲染。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { optimizeStatic } from './glb_opt.js';

function skyTexture() {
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

// 武器展台落点：拱廊后院（训练场南端，地面 y=0.105）
const STAGE = { x: 0, y: 0.105, z: 18.2 };
const GUN_Y = 2.75;            // 武器悬浮高度（相对展台地面）
// 展台主题：随等级解锁（Lv6 冰蓝 / Lv10 翡翠），默认琥珀
const STAGE_THEMES = {
  amber:   { accent: 'rgba(231, 161, 60, 0.95)', stroke: 'rgba(231, 161, 60, 0.55)', text: '#f8c877' },
  ice:     { accent: 'rgba(110, 200, 255, 0.95)', stroke: 'rgba(110, 200, 255, 0.6)', text: '#a8dcff' },
  emerald: { accent: 'rgba(73, 224, 160, 0.95)', stroke: 'rgba(73, 224, 160, 0.6)', text: '#a5f5d0' },
};
const STAGE_COLORS = {
  amber:   { ring: 0xe7a13c, ring2: 0x6ec8ff, beam: 0xffbe70, light: 0xffb066, dust: 0xffc57e },
  ice:     { ring: 0x6ec8ff, ring2: 0xb388ff, beam: 0x8fd0ff, light: 0x8fc8ff, dust: 0xa8dcff },
  emerald: { ring: 0x49e0a0, ring2: 0xe7a13c, beam: 0x7dffcb, light: 0x7dffc0, dust: 0x9df5cf },
};

// 各导航页对应的机位：同一张训练场实景，切页时镜头飞到对应区域
// tx/ty/tz = 看向的目标点，r/h = 环绕半径与机位高度，a0 = 初始方位角，aRate = 环绕角速度
const VIEW_CAM = {
  home:     { tx: 8,   ty: 2.4, tz: -18,   r: 62, h: 23, a0: 0.62,  rAmp: 5,   hAmp: 4,   aRate: 0.042, yawShift: 0 },
  // 武器库：俯看拱廊后院的展台，镜头右偏把展台让到左侧舞台区
  armory:   { tx: STAGE.x, ty: STAGE.y + GUN_Y, tz: STAGE.z, r: 14.6, h: 9.8, a0: 0.32, rAmp: 0.6, hAmp: 0.35, aRate: 0.06, swing: 0.3, yawShift: -0.24 },
  // 战绩：从广场上方俯瞰整条靶场弹道与 10/25/50 米钢靶
  scores:   { tx: 34,  ty: 1.8, tz: -16.5, r: 48, h: 21, a0: -1.42, rAmp: 3,   hAmp: 1.6, aRate: 0.05,  yawShift: 0 },
  // 设置：镜头略向左偏，让霓虹激光馆落在右侧面板外可见区域
  settings: { tx: 0,   ty: 2.6, tz: -26,   r: 32, h: 15, a0: 0.3,   rAmp: 2,   hAmp: 1.2, aRate: 0.05,  yawShift: 0.34 },
};

export class HomeScene {
  constructor(canvas, data = null) {
    this.canvas = canvas;
    this.data = data;
    this.ready = false;
    this.active = false;
    this.view = 'home';
    this._raf = 0;
    this._last = 0;
    this._t = 0;
    this.stats = null;
    this._camPos = new THREE.Vector3();
    this._camTarget = new THREE.Vector3();
    this._camReady = false;
    this._tmpP = new THREE.Vector3();
    this._tmpT = new THREE.Vector3();
    this._tmpV = new THREE.Vector3();
    this.weaponModels = {};
    this.currentWeapon = null;
    this._pendingWeapon = null;
    this._spinBoost = 0;
    this._swapT = 1;
    this._animT = 0;
    this.onWeaponPick = null;
    this._themeName = 'amber';
    this._theme = STAGE_THEMES.amber;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;

    const scene = new THREE.Scene();
    this.scene = scene;
    scene.background = skyTexture();
    scene.fog = new THREE.Fog(0x0e1724, 70, 235);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.82;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x2b2620, 0.32));
    const sun = new THREE.DirectionalLight(0xfff0dc, 1.15);
    sun.position.set(40, 85, 28);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x86aaff, 0.5);
    rim.position.set(-35, 42, -45);
    scene.add(rim);

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 620);
    this._resize();
    window.addEventListener('resize', () => { this._resize(); if (this.active) this._renderOnce(); });

    // 武器展台与武器模型不依赖地图加载，先把舞台搭起来
    this._buildStage();
    this._loadWeapons();
    this._bindPointer();

    const loader = new GLTFLoader();
    loader.load('./maps/training_ground.glb', (gltf) => {
      const map = gltf.scene;
      map.traverse((o) => {
        if (o.isMesh && o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) if (m.envMapIntensity !== undefined) m.envMapIntensity = 1.0;
        }
      });
      scene.add(map);
      try {
        const opt = optimizeStatic(map);
        scene.remove(map);
        scene.add(opt.root);
        this.stats = { before: opt.before, after: opt.after, materials: opt.materials, tris: opt.tris };
      } catch (err) {
        console.warn('[home] optimizeStatic failed', err);
      }
      this.ready = true;
      if (typeof this.onReady === 'function') this.onReady();
      if (this.active) { this._last = 0; this._loop(); }
    }, undefined, (err) => console.warn('[home] training ground load failed', err));
  }

  // ------------------------------------------------------------ 3D 武器展台
  _buildStage() {
    const g = new THREE.Group();
    g.name = 'armory-stage';
    g.position.set(STAGE.x, STAGE.y, STAGE.z);

    // 金属圆台
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x1a212b, metalness: 0.85, roughness: 0.36 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.72, 0.26, 48), baseMat);
    base.position.y = 0.13;
    g.add(base);
    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(1.36, 1.36, 0.07, 48),
      new THREE.MeshStandardMaterial({ color: 0x2a323d, metalness: 0.7, roughness: 0.42 }));
    deck.position.y = 0.3;
    g.add(deck);

    // 琥珀主光环 + 冰蓝外环（和主界面配色一致）
    this._ringMat = new THREE.MeshBasicMaterial({ color: 0xe7a13c, transparent: true, opacity: 0.85 });
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.035, 10, 80), this._ringMat);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.y = 0.36;
    g.add(ring1);
    this._ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(2.05, 0.02, 8, 96),
      new THREE.MeshBasicMaterial({ color: 0x6ec8ff, transparent: true, opacity: 0.55 }));
    this._ring2.rotation.x = Math.PI / 2;
    this._ring2.position.y = 0.12;
    g.add(this._ring2);

    // 全息光柱
    this._beamMat = new THREE.MeshBasicMaterial({
      color: 0xffbe70, transparent: true, opacity: 0.05, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.42, GUN_Y + 0.6, 36, 1, true), this._beamMat);
    beam.position.y = 0.34 + (GUN_Y + 0.6) / 2;
    g.add(beam);

    // 悬浮尘埃
    const N = 72;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const rad = 0.45 + Math.random() * 1.55;
      pos[i * 3] = Math.cos(a) * rad;
      pos[i * 3 + 1] = 0.35 + Math.random() * 3.5;
      pos[i * 3 + 2] = Math.sin(a) * rad;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this._dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      color: 0xffc57e, size: 0.06, transparent: true, opacity: 0.72,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    g.add(this._dust);

    // 悬浮武器转台（模型加载后挂进来）
    this._gunPivot = new THREE.Group();
    this._gunPivot.position.y = GUN_Y;
    g.add(this._gunPivot);

    // 全息铭牌：武器名 + 中文类别
    const nc = document.createElement('canvas');
    nc.width = 1024; nc.height = 160;
    this._nameCanvas = nc;
    this._nameTex = new THREE.CanvasTexture(nc);
    this._nameTex.colorSpace = THREE.SRGBColorSpace;
    this._namePlate = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 0.5),
      new THREE.MeshBasicMaterial({ map: this._nameTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this._namePlate.position.y = 1.18;
    g.add(this._namePlate);

    // 展台补光：暖色主光打在武器上，冷色勾边
    this._stageLight = new THREE.PointLight(0xffb066, 95, 14, 2);
    this._stageLight.position.set(0.8, GUN_Y + 1.1, 2.2);
    g.add(this._stageLight);
    const rimL = new THREE.PointLight(0x7cc4ff, 45, 12, 2);
    rimL.position.set(-1.6, 1.4, -1.6);
    g.add(rimL);

    this.scene.add(g);
    this.stage = g;
  }

  _loadWeapons() {
    const catalog = this.data && this.data.weapons && this.data.weapons.catalog;
    if (!catalog || !this._gunPivot) return;
    const loader = new GLTFLoader();
    for (const key of Object.keys(catalog)) {
      const spec = catalog[key];
      const file = (spec.model || '').split('/').pop();
      if (!file) continue;
      loader.load(`./models/${file}`, (gltf) => {
        const root = gltf.scene;
        root.traverse((o) => {
          if (o.isMesh) {
            o.frustumCulled = false;
            if (o.material) {
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              for (const m of mats) {
                if (m.envMapIntensity !== undefined) m.envMapIntensity = 1.65;
                if (m.roughness !== undefined) m.roughness = Math.max(m.roughness, 0.36);
              }
            }
          }
        });
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const c = box.getCenter(new THREE.Vector3());
        // 各类武器展示长度不同：主武器最长、手枪最短，避免刺刀看起来像大剑
        const want = spec.slot === 'primary' ? 3.9 : spec.slot === 'melee' ? 2.7 : 2.55;
        const k = want / Math.max(0.001, size.x, size.y, size.z);
        root.position.set(-c.x, -c.y, -c.z);
        const wrap = new THREE.Group();
        wrap.add(root);
        wrap.scale.setScalar(k);
        wrap.visible = false;
        this._gunPivot.add(wrap);
        this.weaponModels[key] = wrap;
        const wantKey = this._pendingWeapon || this.currentWeapon;
        if (wantKey === key) this.setWeapon(key);
        else if (!this.currentWeapon && !wantKey) this.setWeapon(key);
      }, undefined, () => console.warn('[home] weapon model load failed', file));
    }
  }

  // 切换展台上的 3D 武器（由武器库页面调用）
  setWeapon(key) {
    if (!key) return;
    this._pendingWeapon = key;
    const model = this.weaponModels && this.weaponModels[key];
    if (!model) return;
    if (this.currentWeapon === key && model.visible && this._swapT >= 1) return;
    this.currentWeapon = key;
    for (const [k, m] of Object.entries(this.weaponModels)) m.visible = (k === key);
    this._swapT = 0;
    this._spinBoost = Math.max(this._spinBoost, 2.6);
    this._drawNameplate(key);
  }

  boostSpin() { this._spinBoost = Math.max(this._spinBoost, 2.4); }

  _drawNameplate(key) {
    const spec = this.data && this.data.weapons.catalog[key];
    const g = this._nameCanvas && this._nameCanvas.getContext('2d');
    if (!spec || !g) return;
    const th = this._theme || STAGE_THEMES.amber;
    const W = 1024, H = 160;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(8, 12, 18, 0.62)';
    g.fillRect(0, 0, W, H);
    g.fillStyle = th.accent;
    g.fillRect(0, 0, 10, H);
    g.textBaseline = 'middle';
    g.font = "700 86px Rajdhani, 'Microsoft YaHei', 'PingFang SC', sans-serif";
    g.fillStyle = th.text;
    g.textAlign = 'left';
    g.fillText(spec.name, 46, H / 2 + 4);
    g.font = "600 42px 'Microsoft YaHei', 'PingFang SC', sans-serif";
    g.fillStyle = 'rgba(196, 212, 228, 0.92)';
    g.textAlign = 'right';
    g.fillText(spec.cn, W - 44, H / 2 + 4);
    g.strokeStyle = th.stroke;
    g.lineWidth = 2;
    g.strokeRect(1, 1, W - 2, H - 2);
    this._nameTex.needsUpdate = true;
  }

  // 展台主题（等级解锁）：琥珀 / 冰蓝 / 翡翠
  setStageTheme(name) {
    const c = STAGE_COLORS[name] || STAGE_COLORS.amber;
    if (this._themeName === name) return;
    this._themeName = STAGE_COLORS[name] ? name : 'amber';
    this._theme = STAGE_THEMES[this._themeName];
    if (this._ringMat) this._ringMat.color.setHex(c.ring);
    if (this._ring2) this._ring2.material.color.setHex(c.ring2);
    if (this._beamMat) this._beamMat.color.setHex(c.beam);
    if (this._dust) this._dust.material.color.setHex(c.dust);
    if (this._stageLight) this._stageLight.color.setHex(c.light);
    if (this.currentWeapon) this._drawNameplate(this.currentWeapon);
  }

  // 画质档位：切渲染倍率
  applyQuality(q) {
    const cap = q === 'low' ? 1 : q === 'high' ? 2 : 1.25;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this._resize();
    if (this.active) this._renderOnce();
  }

  _animateStage(dt) {
    if (!this._gunPivot) return;
    this._animT += dt;
    const sp = 0.55 + this._spinBoost;
    this._gunPivot.rotation.y += dt * sp;
    if (this._spinBoost > 0) this._spinBoost = Math.max(0, this._spinBoost - dt * 1.8);
    this._gunPivot.position.y = GUN_Y + Math.sin(this._animT * 1.25) * 0.07;
    // 换枪时从 0.55 倍弹性放大到 1 倍
    if (this._swapT < 1) {
      this._swapT = Math.min(1, this._swapT + dt * 4.2);
      const e = 1 - Math.pow(1 - this._swapT, 3);
      this._gunPivot.scale.setScalar(0.55 + 0.45 * e);
    } else {
      this._gunPivot.scale.setScalar(1);
    }
    if (this._ringMat) this._ringMat.opacity = 0.68 + 0.24 * Math.sin(this._animT * 2.2);
    if (this._ring2) { this._ring2.rotation.z += dt * 0.7; }
    if (this._dust) { this._dust.rotation.y += dt * 0.22; }
    if (this._stageLight) this._stageLight.intensity = 92 + Math.sin(this._animT * 1.7) * 8;
    if (this._namePlate) {
      const cam = this.camera.position;
      this._namePlate.rotation.y = Math.atan2(cam.x - STAGE.x, cam.z - STAGE.z);
    }
  }

  // ------------------------------------------------------------ 指针交互（武器库页：点展台 / 悬停武器）
  _bindPointer() {
    this._ndc = new THREE.Vector2();
    this._ray = new THREE.Raycaster();
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active || this.view !== 'armory') return;
      if (e.button !== 0) return;
      if (typeof this.onWeaponPick === 'function') this.onWeaponPick(this.currentWeapon);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.active || this.view !== 'armory') { if (this.canvas.style.cursor) this.canvas.style.cursor = ''; return; }
      const hit = this._hitGun(e.clientX, e.clientY);
      this.canvas.style.cursor = hit ? 'pointer' : '';
      if (hit) this.boostSpin();
    });
    this.canvas.addEventListener('pointerleave', () => { this.canvas.style.cursor = ''; });
  }

  _hitGun(cx, cy) {
    const cur = this.weaponModels && this.weaponModels[this.currentWeapon];
    if (!cur || !this.camera) return false;
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    this._ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this._ray.setFromCamera(this._ndc, this.camera);
    return this._ray.intersectObject(cur, true).length > 0;
  }

  // ------------------------------------------------------------ 机位与锚点
  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setActive(on) {
    const next = !!on && this.ready;
    if (this.active === next) return;
    this.active = next;
    if (next) {
      this._last = 0;
      if (!this._raf) this._raf = requestAnimationFrame(this._loop);
    } else if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
  }

  // 主界面四页共用训练场实景，按当前页面切机位
  setView(name) {
    const v = VIEW_CAM[name] ? name : 'home';
    if (this.view === v) return;
    this.view = v;
    if (this.canvas && this.canvas.style.cursor) this.canvas.style.cursor = '';
    if (!this.active && this.ready) this._renderOnce();
  }

  // 仅更新视角、不改当前页面（供调试 / 验证）
  setCameraView(name) { this.view = VIEW_CAM[name] ? name : 'home'; this._camReady = false; }

  _desired() {
    const t = this._t || 0;
    const c = VIEW_CAM[this.view] || VIEW_CAM.home;
    // swing 存在时机位在 a0 两侧缓慢摆动（避免绕到建筑后面被挡），否则持续环绕
    const a = c.swing != null ? c.a0 + Math.sin(t * c.aRate) * c.swing : c.a0 + t * c.aRate;
    const r = c.r + Math.sin(t * 0.11) * c.rAmp;
    const h = c.h + Math.sin(t * 0.17) * c.hAmp;
    this._tmpP.set(c.tx + Math.sin(a) * r, h, c.tz + Math.cos(a) * r);
    this._tmpT.set(c.tx, c.ty, c.tz);
  }

  _place(dt = 0) {
    this._desired();
    if (!this._camReady) {
      this._camPos.copy(this._tmpP);
      this._camTarget.copy(this._tmpT);
      this._camReady = true;
    } else if (dt > 0) {
      // 切页时镜头平滑飞向新机位（指数阻尼），不是为了硬切
      const k = 1 - Math.exp(-dt * 2.2);
      this._camPos.lerp(this._tmpP, k);
      this._camTarget.lerp(this._tmpT, k);
    } else {
      this._camPos.copy(this._tmpP);
      this._camTarget.copy(this._tmpT);
    }
    this.camera.position.copy(this._camPos);
    this.camera.lookAt(this._camTarget);
    const c = VIEW_CAM[this.view] || VIEW_CAM.home;
    if (c.yawShift) this.camera.rotateY(c.yawShift);
  }

  // 3D 锚点在屏幕上的像素坐标（面板锚线用）
  getAnchorScreen(name) {
    if (!this.ready || !this.camera) return null;
    let wx; let wy; let wz;
    if (name === 'armory') { wx = STAGE.x; wy = STAGE.y + GUN_Y; wz = STAGE.z; }
    else if (name === 'scores') { wx = 23.55; wy = 1.45; wz = -16.5; }     // 10 m 钢靶一线
    else if (name === 'settings') { wx = 2; wy = 3.1; wz = -26.2; }        // 激光馆霓虹门楣
    else return null;
    this._tmpV.set(wx, wy, wz).project(this.camera);
    const x = (this._tmpV.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-this._tmpV.y * 0.5 + 0.5) * window.innerHeight;
    const visible = this._tmpV.z < 1 && x > -40 && x < window.innerWidth + 40 && y > -40 && y < window.innerHeight + 40;
    return { x, y, visible };
  }

  _renderOnce() {
    if (!this.ready) return;
    this._place();
    this._animateStage(0);
    this.renderer.render(this.scene, this.camera);
  }

  _loop = () => {
    this._raf = 0;
    if (!this.active) return;
    this._raf = requestAnimationFrame(this._loop);
    const now = performance.now();
    const dt = this._last ? Math.min(0.05, (now - this._last) / 1000) : 0;
    this._last = now;
    this._t += dt;
    this._place(dt);
    this._animateStage(dt);
    this.renderer.render(this.scene, this.camera);
  };
}
