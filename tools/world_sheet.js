// Pictures and numbers for judging the printed world (client/gl/shaders.js WORLD_FS, SKY_FS,
// INK_FS) before and after a change, from the running dev server through a headless Edge
// (Chrome DevTools Protocol), as tools/model_sheet.js does for the players:
//
// deno run --allow-run --allow-net --allow-env --allow-read --allow-write tools/world_sheet.js <label> [--bench] [map ...]
//
// For each map (by default the eight below; one missing from maps/ is skipped) it saves
// docs/world/<label>-<map>.jpg: four views in a 2 x 2 sheet, each a 960 x 540 half of a
// 1920 x 1080 frame at the game's default render scale (mat_viewportscale 2): from two CT
// spawns and two T spawns, each looking the way it sees farthest (rays traced in the map
// here, so the views are the same at every run). With --bench it also times each
// view at 1280 x 720 with every frame drawn 20 times (r_drawrepeat: the GPU at full clock) and
// prints the world, sky, ink and print passes per map, at render scale SCALE (2), with
// world / print, sky / print and ink / print, the numbers to compare (the print pass reads
// the G-buffer once a pixel whatever lies in it; absolute times drift ~3x between runs).
// EDGE (the browser), SERVER (http://127.0.0.1:27015), SCALE, SHOT (the sheets' render scale,
// 2) and CMDS (console commands run before the views, e.g. a setting to compare) can be set
// in the environment.

import { parseBSP, teamSpawns } from '../shared/bsp.js';
import { CollisionWorld, traceHull, HULL_POINT, Trace } from '../shared/trace.js';

const EDGE = Deno.env.get('EDGE') || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SERVER = Deno.env.get('SERVER') || 'http://127.0.0.1:27015';
const SCALE = +(Deno.env.get('SCALE') || 2);
const PORT = 9419;
const MAPS = ['de_dust2', 'de_inferno', 'cs_office', 'de_nuke', 'de_aztec', 'cs_italy', 'de_train', 'de_inkwell'];

const label = Deno.args.find((a) => !a.startsWith('--'));
if (!label || !/^[\w-]+$/.test(label)) {
  console.error('usage: tools/world_sheet.js <label> [--bench] [map ...]   (label: letters, digits, _ and -)');
  Deno.exit(2);
}
const bench = Deno.args.includes('--bench');
const asked = Deno.args.filter((a) => !a.startsWith('--') && a !== label);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Four views of a map: [x, y, feet z, yaw]. For each of a team's first four spawns the yaw
// (of 24) whose three rays 15 degrees apart reach farthest; the two spawns that see farthest
// of each team, CT first.
function viewsOf(bsp) {
  const world = CollisionWorld.fromBSP(bsp), spawns = teamSpawns(bsp), tr = new Trace(), out = [];
  for (const team of [2, 1]) {
    const best = [];
    for (const s of spawns[team].slice(0, 4)) {
      const eye = s[2] + 28;
      let top = -1, yaw = 0;
      for (let i = 0; i < 24; i++) {
        let seen = 0;
        for (let k = -1; k <= 1; k++) {
          const a = ((i + k) * 15 * Math.PI) / 180;
          traceHull(world, HULL_POINT, s[0], s[1], eye, s[0] + Math.cos(a) * 4096, s[1] + Math.sin(a) * 4096, eye, tr);
          seen += tr.fraction;
        }
        if (seen > top) [top, yaw] = [seen, i * 15];
      }
      best.push([top, [s[0], s[1], s[2] - 36, yaw]]);
    }
    best.sort((a, b) => b[0] - a[0]);
    for (const [, v] of best.slice(0, 2)) out.push(v);
  }
  return out;
}

const maps = (asked.length ? asked : MAPS).filter((m) => {
  try {
    Deno.statSync(`maps/${m}.bsp`);
    return true;
  } catch {
    console.log(`skipped ${m}: maps/${m}.bsp missing`);
    return false;
  }
});

const profile = await Deno.makeTempDir({ prefix: 'world-sheet-' });
const edge = new Deno.Command(EDGE, {
  args: ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1920,1080',
    '--force-device-scale-factor=1', '--no-first-run', '--disable-extensions', '--mute-audio', 'about:blank'],
  stdout: 'null', stderr: 'null',
}).spawn();

try {
  let version = null;
  for (let i = 0; i < 50 && !version; i++) {
    version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()).catch(() => null);
    if (!version) await sleep(200);
  }
  if (!version) throw new Error(`no DevTools endpoint on port ${PORT}`);
  const cdp = await connect(version.webSocketDebuggerUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params = {}) => cdp.send(method, params, sessionId);
  await page('Page.enable');
  await page('Runtime.enable');
  const run = async (expr) => {
    const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const exec = (line) => run(`comicstrike.con.exec(${JSON.stringify(line)}, { print: (t) => (globalThis.__out ||= []).push(t) })`);
  const size = (width, height) => page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await Deno.mkdir('docs/world', { recursive: true });

  for (const map of maps) {
    const views = viewsOf(parseBSP(Deno.readFileSync(`maps/${map}.bsp`).buffer));
    await size(1920, 1080);
    await page('Page.navigate', { url: `${SERVER}/?practice&map=${map}&mode=demo&players=0&team=ct` });
    await sleep(1000);
    for (let i = 0; i < 300 && !(await run('!!(globalThis.comicstrike && comicstrike.net)').catch(() => false)); i++) await sleep(100);
    await exec('sv_pausable 0');
    await sleep(2500);
    await exec(`r_dynres 0; mat_viewportscale ${Deno.env.get('SHOT') || 2}; cl_drawhud 0; noclip`);
    if (Deno.env.get('CMDS')) await exec(Deno.env.get('CMDS'));
    await run(`document.getElementById('menu').style.visibility = 'hidden'`); // (the pause menu: no mouse here)
    const parts = [];
    for (const [x, y, z, yaw] of views) {
      await exec(`setpos ${x} ${y} ${z}; setang 0 ${yaw}`);
      await sleep(900);
      parts.push((await page('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 0.5 } })).data);
    }
    // (the four halves into one sheet, in the page: Deno has no image code)
    const sheet = await run(`(async () => {
      const c = new OffscreenCanvas(1920, 1080), g = c.getContext('2d');
      const parts = ${JSON.stringify(parts)};
      for (let i = 0; i < 4; i++) {
        const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + parts[i])).blob());
        g.drawImage(img, (i % 2) * 960, (i >> 1) * 540);
      }
      const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
      const u = new Uint8Array(await b.arrayBuffer());
      let s = '';
      for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
      return btoa(s);
    })()`);
    const file = `docs/world/${label}-${map}.jpg`;
    await Deno.writeFile(file, Uint8Array.from(atob(sheet), (c) => c.charCodeAt(0)));
    console.log(`saved ${file}`);

    if (bench) {
      await size(1280, 720);
      await exec(`mat_viewportscale ${SCALE}; r_drawrepeat 20`);
      await sleep(1500);
      const sum = {};
      for (const [x, y, z, yaw] of views) {
        await exec(`setpos ${x} ${y} ${z}; setang 0 ${yaw}`);
        await sleep(800);
        await run('globalThis.__out = []');
        await exec('benchmark 4 passes');
        let out = '';
        for (let i = 0; i < 150 && !out.includes('gpu behind'); i++) {
          await sleep(100);
          out = (await run('(globalThis.__out || []).join(String.fromCharCode(10))')) || '';
        }
        const passes = out.slice(out.indexOf('\nclear'));
        for (const name of ['world', 'sky', 'ink', 'print']) sum[name] = (sum[name] || 0) + +((passes.match(new RegExp(`\\b${name} ([\\d.]+)`)) || [])[1] || NaN);
      }
      await exec('r_drawrepeat 1');
      const ms = (n) => (sum[n] / views.length).toFixed(2), r = (n) => (sum[n] / sum.print).toFixed(2);
      console.log(`${map} at scale ${SCALE}: world ${ms('world')} sky ${ms('sky')} ink ${ms('ink')} print ${ms('print')} ms; ` +
        `world / print ${r('world')}, sky / print ${r('sky')}, ink / print ${r('ink')}`);
    }
  }
  cdp.close();
} finally {
  try {
    edge.kill();
  } catch { /* already gone */ }
  await edge.status;
  await Deno.remove(profile, { recursive: true }).catch(() => {});
}

// A DevTools connection: send(method, params, session) resolves with the result.
function connect(url) {
  const ws = new WebSocket(url), waiting = new Map();
  let next = 1;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const w = m.id && waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w[1](new Error(`${m.error.message} (${w[2]})`));
    else w[0](m.result);
  };
  return new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error(`cannot connect to ${url}`));
    ws.onopen = () => resolve({
      send(method, params = {}, sessionId) {
        const id = next++;
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        return new Promise((ok, fail) => waiting.set(id, [ok, fail, method]));
      },
      close: () => ws.close(),
    });
  });
}
