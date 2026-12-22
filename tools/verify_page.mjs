// 星射击 · 页面验证工具（CDP 直连无头 Edge，不依赖第三方浏览器插件）
//
// 用法：
//   node tools/verify_page.mjs <url> <out.png> [--wait=毫秒] [--eval="<js>"] [--eval2="<js>"]
//
// 做的事：
//   1. 起无头 Edge（SwiftShader 软件 WebGL），打开 url，真实等待 --wait 毫秒
//   2. 在页面里执行 --eval 表达式（可 awaitPromise、可返回 JSON 字符串），打印结果
//   3. 再执行可选 --eval2，最后把整页截图写到 out.png
//
// 例：
//   node tools/verify_page.mjs "http://127.0.0.1:8137/index.html#armory" ".workbuddy/shots/maps/armory.png" --wait=6000 --eval="JSON.stringify({bgLive:document.body.classList.contains('bg-live')})"
//
// 截图统一放 .workbuddy/shots/ 下，别提交到仓库。
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith('--'));
const out = args.find((a) => !a.startsWith('--') && a !== url);
const wait = Number((args.find((a) => a.startsWith('--wait=')) || '--wait=4000').slice(7));
const evalExpr = (args.find((a) => a.startsWith('--eval=')) || '').slice(7);
const eval2Expr = (args.find((a) => a.startsWith('--eval2=')) || '').slice(8);
if (!url || !out) { console.error('usage: node vp.mjs <url> <out.png>'); process.exit(2); }

const PORT = 9333;
const profile = mkdtempSync(join(tmpdir(), 'ss-verify-'));
const edge = spawn(EDGE, [
  '--headless=new', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--hide-scrollbars', '--window-size=1600,900',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* waiting */ }
    await sleep(250);
  }
  throw new Error('Edge CDP not ready');
}
function cdp(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    id += 1; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
try {
  const ws = new WebSocket(await getWsUrl());
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const send = cdp(ws);
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url });
  await sleep(wait);
  const report = {};
  if (evalExpr) {
    const r = await send('Runtime.evaluate', { expression: evalExpr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) report.evalError = r.exceptionDetails.text; else report.eval = r.result.value;
  }
  if (eval2Expr) {
    const r = await send('Runtime.evaluate', { expression: eval2Expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) report.eval2Error = r.exceptionDetails.text; else report.eval2 = r.result.value;
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log(JSON.stringify(report, null, 2));
  console.log(`shot -> ${out}`);
  ws.close();
} finally {
  edge.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}
