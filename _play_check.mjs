/* 预览轴播放按钮自检：真实无头浏览器里验证播放/暂停/循环/拖动接管，
   并确认单文件版可用、video.html 逐帧模式未被播放循环污染。
   只截单张页面图用于目视，不出帧序列、不写 frames 目录、不调用 ffmpeg。 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = 'D:\\agent\\svg3d\\terrain-hd';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 10700 + (process.pid % 200);
const PROFILE = path.join(os.tmpdir(), 'edge_play_' + process.pid);
const W = 1400, H = 900;
const BASE = 'http://127.0.0.1:8766/index.html';

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--enable-unsafe-swiftshader',
  '--use-gl=angle', '--use-angle=swiftshader', '--no-first-run',
  '--no-proxy-server', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  `--user-data-dir=${PROFILE}`,
  `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, 'about:blank'
], { stdio: 'ignore' });
/* 只结束自己拉起的 Edge 主进程，不用 taskkill /T，避免误伤当前 shell */
const kill = () => { try { if (edge.exitCode === null) edge.kill('SIGKILL'); } catch { } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function cdpJson(p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'GET', timeout: 3000 }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('cdp timeout')));
    req.on('error', reject); req.end();
  });
}
let ws, pending = new Map(), seq = 0, errors = [], fails = 0;
function send(method, params = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, timeoutMs);
    pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
const probe = () => ev('window.__camProbe()');
const click = id => ev(`document.getElementById('${id}').click()`);
const setRange = (id, v) => ev(`(()=>{const e=document.getElementById('${id}');` +
  `e.value=${v};e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
const setNum = (id, v) => ev(`(()=>{const e=document.getElementById('${id}');` +
  `e.value=${v};e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
const setChk = (id, v) => ev(`(()=>{const e=document.getElementById('${id}');` +
  `e.checked=${v};e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
const shot = async name => {
  const s = await send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 60000);
  const out = path.join(ROOT, 'play_' + name + '.png');
  writeFileSync(out, Buffer.from(s.data, 'base64'));
  return out;
};
const check = (name, ok, extra = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
  if (!ok) fails++;
};
async function ready(url, expr = 'window.__camProbe ? window.__camProbe() : null') {
  await send('Page.navigate', { url });
  for (let i = 0; i < 90; i++) {
    try { const p = await ev(expr); if (p && p.shots !== undefined) return p; } catch { }
    await sleep(250);
  }
  throw new Error('page not ready: ' + url);
}

async function main() {
  let ver = null;
  for (let i = 0; i < 80; i++) {
    try { ver = await cdpJson('/json/version'); if (ver && ver.Browser) break; } catch { }
    await sleep(250);
  }
  if (!ver) throw new Error('CDP not reachable');
  const page = (await cdpJson('/json/list')).find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push((m.params.exceptionDetails || {}).text || 'exception');
    }
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  // ---------- 1. 主页面：初始状态 ----------
  let p = await ready(BASE);
  check('初始未播放', p.playing === false && p.playBtn.indexOf('播放') >= 0,
    JSON.stringify({ playBtn: p.playBtn }));
  check('常显播放条存在且可见',
    await ev("(()=>{const e=document.getElementById('camPlayBtn');" +
      "const r=e.getBoundingClientRect();return r.width>40&&r.height>10&&" +
      "getComputedStyle(e).display!=='none'})()"));
  check('播放按钮与循环勾选同一行',
    await ev("(()=>{const a=document.getElementById('camPlayBtn').getBoundingClientRect()," +
      "b=document.getElementById('camLoop').getBoundingClientRect();" +
      "return Math.abs(a.top-b.top)<14})()"));
  const p0 = p;

  // ---------- 2. 播放推进 ----------
  await click('camPlayBtn');
  await sleep(1300);
  p = await probe();
  check('点击后进入播放态', p.playing === true && p.playBtn.indexOf('⏸') >= 0,
    JSON.stringify({ playBtn: p.playBtn }));
  check('播放头按真实时间推进', p.play > 0.7 && p.play < 2.4, 'play=' + p.play.toFixed(2));
  check('镜头跟随分镜移动',
    JSON.stringify(p.camPos) !== JSON.stringify(p0.camPos),
    p0.camPos + ' -> ' + p.camPos);
  check('按钮文字同步显示进度', p.playBtn.indexOf('/') > 0 && /\d/.test(p.playBtn), p.playBtn);
  await shot('running');

  // ---------- 3. 暂停后时间冻结 ----------
  await click('camPlayBtn');
  const frozen = (await probe()).play;
  await sleep(600);
  p = await probe();
  check('暂停后播放头冻结', p.playing === false && Math.abs(p.play - frozen) < 0.02,
    'frozen=' + frozen.toFixed(2) + ' now=' + p.play.toFixed(2));

  // ---------- 4. 展开面板：轴旁小按钮 + 拖动接管 ----------
  await click('camToggle');
  check('折叠区内小播放按钮可见', await ev(
    "document.getElementById('camPlayBtn2').getBoundingClientRect().width>15"));
  await click('camPlayBtn2');
  await sleep(700);
  p = await probe();
  check('轴旁按钮也能播放', p.playing === true && p.play > frozen + 0.3, 'play=' + p.play.toFixed(2));
  const sync = await ev("({play:window.__camProbe().play, v:+document.getElementById('camPlay').value})");
  check('range 播放头同步', Math.abs(sync.v - sync.play) < 0.05, JSON.stringify(sync));
  await shot('expanded');
  await setRange('camPlay', 5);
  p = await probe();
  check('手动拖播放头会暂停并接管',
    p.playing === false && Math.abs(p.play - 5) < 0.02, 'play=' + p.play.toFixed(2));

  // ---------- 5. 循环 / 播完自动停 ----------
  await setNum('camDur', 3);
  await setChk('camLoop', true);
  await setRange('camPlay', 0);
  await click('camPlayBtn');
  await sleep(3600);
  p = await probe();
  check('循环播放到结尾会回绕',
    p.playing === true && p.play >= 0 && p.play < 1.6, 'play=' + p.play.toFixed(2));
  await setChk('camLoop', false);
  await click('camPlayBtn');           // 暂停
  await setRange('camPlay', 0);
  await click('camPlayBtn');           // 从头播
  await sleep(3500);
  p = await probe();
  check('不循环时播完自动停在末帧',
    p.playing === false && Math.abs(p.play - 3) < 0.05, 'play=' + p.play.toFixed(2));
  await click('camPlayBtn');           // 末帧再点应从头重播
  await sleep(500);
  p = await probe();
  check('末帧再点从头重播', p.playing === true && p.play < 1.0, 'play=' + p.play.toFixed(2));
  await click('camPlayBtn');

  // ---------- 6. 画幅 + 播放并存 ----------
  await ev("document.querySelector('.camAsp button[data-a=\"916\"]').click()");
  await click('camPlayBtn');
  await sleep(700);
  p = await probe();
  check('9:16 安全框下仍可播放', p.playing === true && p.asp === '916' && p.aspVisible === 'block');
  await shot('916');
  await click('camPlayBtn');

  // ---------- 7. 单文件离线版 ----------
  const fileUrl = 'file:///' + ROOT.replace(/\\/g, '/') + '/index_standalone.html';
  let sp = await ready(fileUrl);
  check('单文件版初始正常', sp.playing === false && sp.shots.length >= 2,
    await ev('location.href'));
  await click('camPlayBtn');
  await sleep(900);
  sp = await probe();
  check('单文件版播放可用', sp.playing === true && sp.play > 0.4, 'play=' + sp.play.toFixed(2));
  await shot('standalone');
  await click('camPlayBtn');

  // ---------- 8. video.html 逐帧模式不受污染 ----------
  await send('Page.navigate', { url: BASE.replace('index.html', 'video.html') + '?fps=24' });
  let vinfo = null;
  for (let i = 0; i < 90; i++) {
    try { vinfo = await ev('window.__videoInfo || null'); if (vinfo) break; } catch { }
    await sleep(250);
  }
  check('视频页逐帧接口就绪', !!vinfo && vinfo.shots >= 2, JSON.stringify(vinfo));
  if (vinfo) {
    await sleep(600);
    const vp = await probe();
    check('视频页不会被自动播放', vp.playing === false, 'play=' + vp.play.toFixed(2));
    const f0 = await ev('window.__setFrame(0)');
    const f24 = await ev('window.__setFrame(24)');
    check('逐帧渲染仍可调用', f0 === true && f24 === true);
  }

  check('无 JS 运行时异常', errors.length === 0, errors.join(' | ').slice(0, 300));
  console.log('\n' + (fails ? 'FAILURES: ' + fails : 'ALL PASS'));
}

main().then(() => { kill(); process.exit(fails ? 1 : 0); })
  .catch(e => { console.error('ERROR', e); kill(); process.exit(2); });
