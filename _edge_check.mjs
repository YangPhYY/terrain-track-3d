/* 沙盘边缘自检（5 组）
   1 默认档几何  2 卫星取色  3 插画取色  4 面板控件重载  5 导出 GLB 面数一致
   用法：node _edge_check.mjs        （需要 8768 静态服务） */
import { spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 11400 + (process.pid % 60);
const PROFILE = path.join(os.tmpdir(), 'edge_chk_' + process.pid);
const W = 1400, H = 900;
const BASE = `http://127.0.0.1:${process.env.SRV || '8766'}/index.html`;
const COMMON = 'ex=1&tk=0&mk=0&ends=0&wpshow=0&lblk=0&lbln=0&dur=10';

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
function send(method, params = {}, t = 60000) {
  return new Promise((res, rej) => {
    const id = ++seq; const tm = setTimeout(() => { pending.delete(id); rej(new Error('timeout ' + method)); }, t);
    pending.set(id, { resolve: v => { clearTimeout(tm); res(v); }, reject: e => { clearTimeout(tm); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(e) {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description || '').slice(0, 300));
  return r.result.value;
}
async function ready(ms = 50000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await ev('!!(window.__shellProbe&&document.querySelector("canvas"))')) return true; } catch { }
    await sleep(300);
  }
  return false;
}
async function go(qs) {
  errs.length = 0;
  await send('Page.navigate', { url: BASE + '?' + COMMON + (qs ? '&' + qs : '') });
  if (!await ready()) throw new Error('页面未就绪: ' + qs);
  await sleep(1400);
}
let bad = 0;
const ok = (c, m, extra) => { if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); };
const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

async function main() {
  for (let i = 0; i < 80; i++) { try { const v = await cdpJson('/json/version'); if (v && v.Browser) break; } catch { } await sleep(250); }
  const list = await cdpJson('/json/list');
  const page = list.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errs.push(JSON.stringify(m.params.exceptionDetails).slice(0, 220));
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  /* ---------- 1 默认档几何 ---------- */
  await go('');
  const p1 = await ev('window.__shellProbe()');
  ok(p1.edge === 1, '默认开启新边缘', { edge: p1.edge, qs: p1.qs });
  ok(/erad=170/.test(p1.qs) && /etk=0/.test(p1.qs), '默认圆角 170 m / 原厚度', p1.qs);
  ok(p1.nonmanifold === 0, '无非流形边', p1.nonmanifold);
  ok(p1.ring > 100, '边界是单一闭环（环长随区域变化）', p1.ring);
  ok(p1.minArea > 0.05, '最小三角面 > 0.05 m²', p1.minArea);
  ok(p1.volRatio > 0.85 && p1.volRatio <= 1.001, '体积比在 0.85–1.0（直壁=1.0；小窗口圆角占比更大）', p1.volRatio);
  ok(p1.bottomDelta === 0 && p1.ccw, '底盖贴合 + 绕序正确', { bd: p1.bottomDelta, ccw: p1.ccw });

  /* ---------- 2 卫星取色 ---------- */
  const c2 = await ev('window.__satProbe()');
  ok(c2.ok === 1 && c2.fail === 0 && c2.n === p1.ring, '卫星边界逐点全部采到色',
     { ok: c2.ok, n: c2.n, ring: p1.ring, fail: c2.fail });
  const spread = Math.max(...c2.avg) - Math.min(...c2.avg);
  ok(spread > 8, '顶面均值是彩色影像（非灰）', c2.avg);
  const dot = (() => {
    const a = c2.avg, w = c2.wall;
    const na = Math.hypot(a[0], a[1], a[2]) || 1, nw = Math.hypot(w[0], w[1], w[2]) || 1;
    return (a[0] * w[0] + a[1] * w[1] + a[2] * w[2]) / (na * nw);
  })();
  ok(dot > 0.98, '侧壁与顶面同色相（只压暗不偏色）', { dot: +dot.toFixed(4), avg: c2.avg, wall: c2.wall });
  const ratio = lum(c2.wall) / lum(c2.avg);
  ok(ratio > 0.6 && ratio < 0.92, '侧壁比顶面暗一档 (0.6–0.92)', { wall: c2.wall, avg: c2.avg, r: +ratio.toFixed(3) });

  /* ---------- 3 插画取色 ---------- */
  await go('art=art&pal=autumn');
  const c3 = await ev('window.__satProbe()');
  ok(c3.art === 1, '切到插画模式', c3.sch);
  ok(c3.wall[0] > c3.wall[1] && c3.wall[1] > c3.wall[2], '插画侧壁是暖赭褐（R>G>B）', c3.wall);
  const warmDiff = Math.abs(c3.wall[0] - c2.wall[0]) + Math.abs(c3.wall[1] - c2.wall[1]) + Math.abs(c3.wall[2] - c2.wall[2]);
  ok(warmDiff > 25, '两套配色的侧壁明显不同', { art: c3.wall, sat: c2.wall, d: warmDiff });

  /* ---------- 4 面板控件 ---------- */
  await go('art=sat');
  const ui = await ev(`(()=>{
    const ids=['edRad','edThk','edSch','edOn','edReset'];
    return ids.map(i=>{const e=document.getElementById(i); if(!e)return [i,false];
      const r=e.getBoundingClientRect(); return [i, !!(r.width&&r.height)];});
  })()`);
  ok(ui.every(x => x[1]), '面板「沙盘边缘」5 个控件都在', ui);
  await ev(`(()=>{const r=document.getElementById('edRad'); r.value=220; r.dispatchEvent(new Event('change')); return true;})()`);
  await sleep(400);
  if (!await ready()) throw new Error('改圆角后页面没起来');
  await sleep(1200);
  const p4 = await ev('window.__shellProbe()');
  const search4 = await ev('location.search');
  ok(/erad=220/.test(search4) && /erad=220/.test(p4.qs), '改圆角 → 重载后参数生效', { search: search4.slice(0, 60) });
  ok(p4.nonmanifold === 0 && p4.ring > 100, '改半径后依然水密', { nm: p4.nonmanifold, ring: p4.ring });
  await ev(`(()=>{const b=document.getElementById('edReset'); b.click(); return true;})()`);
  await sleep(400);
  if (!await ready()) throw new Error('重置后页面没起来');
  await sleep(1000);
  const p5 = await ev('window.__shellProbe()');
  ok(/erad=170/.test(p5.qs), '重置回 170 m', p5.qs);

  /* ---------- 5 导出 GLB 面数 ---------- */
  const glb = await ev(`(async()=>{
    const keep=URL.createObjectURL;
    let blob=null;
    URL.createObjectURL=b=>{blob=b;return keep.call(URL,b);};
    document.getElementById('glb').click();
    await new Promise(r=>setTimeout(r,1800));
    URL.createObjectURL=keep;
    if(!blob) return {err:'no blob'};
    const buf=new Uint8Array(await blob.arrayBuffer());
    const dv=new DataView(buf.buffer);
    if(dv.getUint32(0,true)!==0x46546C67) return {err:'not glb'};
    const jlen=dv.getUint32(12,true);
    const json=JSON.parse(new TextDecoder().decode(buf.subarray(20,20+jlen)));
    let tri=0, prim=0;
    (json.meshes||[]).forEach(m=>m.primitives.forEach(pr=>{
      prim++;
      const n=json.accessors[pr.indices!==undefined?pr.indices:pr.attributes.POSITION].count;
      tri += pr.mode===4||pr.mode===undefined ? n/3 : 0;
    }));
    return {bytes:buf.length, meshes:(json.meshes||[]).length, prim:prim, tri:Math.round(tri)};
  })()`);
  ok(!glb.err, '导出 GLB 成功', glb);
  if (!glb.err) ok(Math.abs(glb.tri - p5.tris) <= 4, 'GLB 面数 = 运行期面数', { glb: glb.tri, probe: p5.tris });

  ok(errs.length === 0, '全程无 JS 异常', errs.slice(0, 2));
  console.log(bad ? `\n${bad} 项未通过` : '\n全部通过');
  kill(); await sleep(200); process.exit(bad ? 1 : 0);
}
main().catch(e => { console.log('FAIL', e.message); kill(); process.exit(1); });
