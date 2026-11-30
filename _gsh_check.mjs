/* 接地柔影回归：可见性矩阵 / EX0 跟随 / 切片互斥 / 参数串 / 羽化宽度 + 4 张效果图
   node _gsh_check.mjs   → _gsh_*.png */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = 'D:\\agent\\svg3d\\terrain-hd';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 11500 + (process.pid % 60);
const PROFILE = path.join(os.tmpdir(), 'gsh_chk_' + process.pid);
const W = 1400, H = 900;
const BASE = `http://127.0.0.1:${process.env.SRV || '8766'}/index.html`;
const COMMON = 'asp=0&tk=0&mk=0&ends=0&wpshow=0&lblk=0&lbln=0';

const edge = spawn(EDGE, ['--headless=new', '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
  '--use-angle=d3d11', '--no-first-run', '--no-proxy-server', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, 'about:blank'
], { stdio: 'ignore' });
const kill = () => { try { if (edge.exitCode === null) edge.kill('SIGKILL'); } catch { } };
process.on('exit', kill);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function cdpJson(p) {
  return new Promise((res, rej) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, timeout: 3000 }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('cdp timeout')));
    req.on('error', rej); req.end();
  });
}
let ws, pending = new Map(), seq = 0; const errs = [];
function send(method, params = {}, t = 45000) {
  return new Promise((res, rej) => {
    const id = ++seq; const tm = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, t);
    pending.set(id, { resolve: v => { clearTimeout(tm); res(v); }, reject: e => { clearTimeout(tm); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(e) {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
}
async function ready(ms = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await ev('!!(window.__gshProbe&&document.querySelector("canvas"))')) return true; } catch { } await sleep(300); }
  return false;
}
async function go(qs, wait = 1100) {
  await send('Page.navigate', { url: `${BASE}?${COMMON}&${qs}&v=${Math.random().toString(36).slice(2)}` });
  if (!await ready()) throw new Error('页面未就绪: ' + qs);
  await sleep(wait);
}
const probe = () => ev('window.__gshProbe()');
const near = (a, b, t = 0.35) => Math.abs(a - b) <= t;

const CLEAN = `(()=>{
  document.body.classList.add('hideL','hideR');
  if(window.__hideGrid) window.__hideGrid();
  const s=document.createElement('style');
  s.textContent='#tip,#compass,.pHandle,.panel,.hintBox{display:none!important}'
    +'body,html{background:#fff!important}';
  document.head.appendChild(s); return true;})()`;

let bad = 0;
const ok = (c, m, extra) => { if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); };

async function shot(name) {
  await ev(CLEAN); await sleep(260);
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  writeFileSync(path.join(ROOT, `_gsh_${name}.png`), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}

async function main() {
  for (let i = 0; i < 80; i++) { try { const v = await cdpJson('/json/version'); if (v && v.Browser) break; } catch { } await sleep(250); }
  const list = await cdpJson('/json/list');
  const page = list.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errs.push(JSON.stringify(m.params.exceptionDetails).slice(0, 200));
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  /* 1 卫星默认：开、无托盘、贴地 */
  await go('art=sat&ex=1');
  const p1 = await probe();
  ok(p1.on === 1 && p1.vis === 1, '卫星默认显示柔影', p1);
  ok(p1.base === 0 && p1.soft === 0, '卫星无托盘、不叠旧柔影', { base: p1.base, soft: p1.soft });
  ok(near(p1.worldY, -22.6, 0.2), '贴地高度 = base_m-0.6', p1.worldY);

  /* 2 EX0 跟随 */
  await go('art=sat&ex=2');
  const p2 = await probe();
  ok(near(p2.worldY, -45.2, 0.3), 'ex=2 时随 group.scale.y 下移', p2.worldY);
  ok(p2.plane[0] === p1.plane[0] && p2.plane[1] === p1.plane[1], '平面尺寸不随 ex 变', p2.plane);

  /* 3 插画 + 托盘：让位 */
  await go('art=art&pal=autumn');
  const p3 = await probe();
  ok(p3.vis === 0 && p3.base === 1, '插画有托盘时柔影隐藏', { vis: p3.vis, base: p3.base });

  /* 4 取消勾选底座 → 柔影接管；再勾回来 → 隐藏 */
  await ev(`(()=>{document.getElementById('base').click();return true;})()`); await sleep(500);
  const p4 = await probe();
  ok(p4.vis === 1 && p4.base === 0 && p4.soft === 0, '取消底座后柔影出现', { vis: p4.vis, base: p4.base, soft: p4.soft });
  await ev(`(()=>{document.getElementById('base').click();return true;})()`); await sleep(500);
  const p4b = await probe();
  ok(p4b.vis === 0 && p4b.base === 1, '勾回底座后柔影再次让位', { vis: p4b.vis, base: p4b.base });

  /* 5 切片 etk=60：单层影，压在真底面下 */
  await go('art=sat&ex=1&etk=60');
  const p5 = await probe();
  ok(p5.vis === 1 && p5.soft === 0, '切片模式只有一层柔影', { vis: p5.vis, soft: p5.soft });
  ok(near(p5.worldY, -60.6, 0.3), '切片时贴到真底面 -thk-0.6', p5.worldY);

  /* 6 gsh=0：关掉 + 参数串带 gsh=0 */
  await go('art=sat&gsh=0');
  const p6 = await probe();
  const qs6 = await ev('window.__edgeQS()');
  const cb6 = await ev(`document.getElementById('gsh').checked`);
  ok(p6.vis === 0 && p6.on === 0, 'URL gsh=0 关闭柔影', { vis: p6.vis, on: p6.on });
  ok(cb6 === false, '面板开关同步为未勾选', cb6);
  ok(/gsh=0/.test(qs6), '__edgeQS 带 gsh=0', qs6);

  /* 7 默认参数串不被污染（老链接零回归）。先清存档：带 gsh=0 打开会被 applyArt 写进 localStorage */
  await ev(`(()=>{try{localStorage.removeItem('terrain_hd_art_v1')}catch(e){};return true})()`);
  await go('art=sat&ex=1');
  const qs7 = await ev('window.__edgeQS()');
  ok(!/gsh=/.test(qs7), '默认参数串不含 gsh', qs7);
  ok(/edge=1/.test(qs7) && /erad=170/.test(qs7) && /etk=0/.test(qs7), '边缘字段仍在', qs7);

  /* 8 开关三下：可见性同步 + 存档 */
  const seqVis = [];
  for (let i = 0; i < 3; i++) {
    await ev(`(()=>{document.getElementById('gsh').click();return true;})()`); await sleep(320);
    seqVis.push((await probe()).vis);
  }
  const ls = await ev(`(()=>{try{return JSON.parse(localStorage.getItem('terrain_hd_art_v1')||'{}').gsh}catch(e){return 'err'}})()`);
  ok(seqVis.join('') === '010', '开关三下 关→开→关', seqVis);
  ok(ls === 0, 'localStorage 记下 gsh=0', ls);

  /* 9 纹理：实心 / 边界 / 角落 / 羽化 */
  const pt = await probe();
  ok(pt.nz > 0.45 && pt.nz < 0.85, '覆盖像素占比合理', pt.nz);
  ok(pt.aC > 0.5, '轮廓内部是实心的', pt.aC);
  ok(pt.aEdge > 0.35 && pt.aEdge < 0.75, '边界内侧有足够浓度', pt.aEdge);
  ok(pt.aCorner < 0.02, '画布角落没被裁出硬边', pt.aCorner);
  ok(pt.featherM >= 25 && pt.featherM <= 85, '羽化宽度在 25–85 m 目标带内', pt.featherM);

  /* 10 效果图：卫星开/关 + 低机位 + 插画无底座（显式带 gsh，别被上一步的存档带走） */
  await go('art=sat&gsh=1&ex=1&cam=315_26_2500_0_115_0_45', 1500); await shot('sat_on');
  await go('art=sat&gsh=0&ex=1&cam=315_26_2500_0_115_0_45', 1500); await shot('sat_off');
  await go('art=sat&gsh=1&cam=330_12_1300_-240_95_1000_48', 1500); await shot('sat_low');
  await go('art=art&pal=autumn&gsh=1&cam=315_26_2500_0_115_0_45', 1500);
  await ev(`(()=>{const b=document.getElementById('base');if(b.checked)b.click();return true;})()`); await sleep(500);
  await shot('art_nobase');

  ok(errs.length === 0, '无 JS 异常', errs.slice(0, 2));
  console.log(bad ? `\n${bad} 项未通过` : '\n全部通过');
  kill(); await sleep(200); process.exit(bad ? 1 : 0);
}
main().catch(e => { console.error('FAIL', e.message); kill(); process.exit(1); });
