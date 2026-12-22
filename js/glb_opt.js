// 星射击 · 静态地图优化：把按材质分组的网格烘焙合并成少量大网格（降低 draw call），
// 并把透射玻璃改成普通半透明（省掉整屏透射渲染通道）。
// 供 training.js（训练场/对战图）与 home_scene.js（主界面实景）共用。
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _nm = new THREE.Matrix3();

export function optimizeStatic(root, opts = {}) {
  root.updateMatrixWorld(true);
  const groups = new Map();     // material -> 累积顶点
  const keep = [];
  const merged = [];
  let before = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    before += 1;
    const m = o.material;
    const geo = o.geometry;
    if (Array.isArray(m) || !m || o.userData.noMerge || m.vertexColors || !geo.attributes.position || !geo.attributes.normal) {
      keep.push(o);
      return;
    }
    // 透射玻璃降级为半透明普通材质
    if (m.transmission && m.transmission > 0) {
      m.transmission = 0;
      m.transparent = true;
      m.opacity = 0.34;
      m.depthWrite = false;
      m.roughness = 0.18;
      m.metalness = 0.1;
      m.needsUpdate = true;
    }
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const uv = geo.attributes.uv;
    const count = pos.count;
    const P = new Float32Array(count * 3);
    const N = new Float32Array(count * 3);
    const U = new Float32Array(count * 2);
    _nm.getNormalMatrix(o.matrixWorld);
    for (let i = 0; i < count; i += 1) {
      _v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
      _v.fromBufferAttribute(nor, i).applyMatrix3(_nm).normalize();
      N[i * 3] = _v.x; N[i * 3 + 1] = _v.y; N[i * 3 + 2] = _v.z;
      if (uv) { U[i * 2] = uv.getX(i); U[i * 2 + 1] = uv.getY(i); }
    }
    let idx;
    if (geo.index) {
      const ia = geo.index.array;
      idx = new Uint32Array(ia.length);
      for (let i = 0; i < ia.length; i += 1) idx[i] = ia[i];
    } else {
      idx = new Uint32Array(count);
      for (let i = 0; i < count; i += 1) idx[i] = i;
    }
    let g = groups.get(m);
    if (!g) { g = { mat: m, pos: [], nor: [], uv: [], idx: [], verts: 0, hasUv: false }; groups.set(m, g); }
    g.pos.push(P); g.nor.push(N); g.uv.push(U); g.idx.push(idx);
    g.verts += count;
    merged.push(o);
    g.hasUv = g.hasUv || !!uv;
  });

  const out = new THREE.Group();
  out.name = 'optimized-static';
  let tris = 0;
  for (const g of groups.values()) {
    let totalIdx = 0;
    for (const a of g.idx) totalIdx += a.length;
    const P = new Float32Array(g.verts * 3);
    const N = new Float32Array(g.verts * 3);
    const U = new Float32Array(g.verts * 2);
    const I = new Uint32Array(totalIdx);
    let vo = 0, io = 0;
    for (let k = 0; k < g.pos.length; k += 1) {
      P.set(g.pos[k], vo * 3);
      N.set(g.nor[k], vo * 3);
      if (g.hasUv) U.set(g.uv[k], vo * 2);
      const src = g.idx[k];
      for (let j = 0; j < src.length; j += 1) I[io + j] = src[j] + vo;
      io += src.length;
      vo += g.pos[k].length / 3;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    if (g.hasUv || g.mat.map) geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    geo.setIndex(new THREE.BufferAttribute(I, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, g.mat);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    out.add(mesh);
    tris += totalIdx / 3;
  }
  // 消费模式：把已烘焙的原始网格从原父节点摘掉（用于人形靶/敌人模板的局部合并）
  if (opts.consume) {
    for (const o of merged) { if (o.parent) o.parent.remove(o); }
  }
  // 未合并的保持原样（保留世界变换）
  for (const o of keep) {
    if (o.parent) o.parent.remove(o);
    out.add(o);
    o.matrixAutoUpdate = true;
  }
  return { root: out, before, after: groups.size + keep.length, materials: groups.size, tris: Math.round(tris), kept: keep.length };
}
