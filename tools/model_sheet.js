// Pictures and numbers for judging the player models before and after a change, from the
// running dev server through a headless Edge (Chrome DevTools Protocol):
//
// deno run --allow-run --allow-net --allow-env --allow-read --allow-write tools/model_sheet.js <label> [--bench]
//
// It saves docs/models/<label>-60.jpg, -150.jpg and -400.jpg: the model viewer's sheet
// (client/players.html?sheet=N) on a 1920 x 1080 screen, the T and the CT as a game prints them
// that many pixels tall (the 60 and 150 magnified 4 and 2.4 times, each game pixel a block). With --bench it also plays the fixed 5v5 view (CLAUDE.md, GPU time: a
// competitive practice on de_dust2 frozen at the CT spawn, teammates in view) with every frame
// drawn 20 times (r_drawrepeat) at 1280 x 720 and render scale 1, the nine bots in a row ahead,
// runs `benchmark 10 passes` with the middle meshes (what the game draws there), the near and the far ones, prints the
// lines and saves the view it measured (<label>-bench.jpg): the models
// pass against the world pass, which no model change touches, is the number to compare
// (absolute times drift ~3x between runs on a laptop). Needs maps/de_dust2.bsp for --bench.
// EDGE (the browser) and SERVER (http://127.0.0.1:27015) can be set in the environment.

const EDGE = Deno.env.get('EDGE') || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SERVER = Deno.env.get('SERVER') || 'http://127.0.0.1:27015';
const PORT = 9418; // (9334 and 9391 are in a Windows excluded port range here)
const SIZES = [60, 150, 400];

const label = Deno.args.find((a) => !a.startsWith('--'));
if (!label || !/^[\w-]+$/.test(label)) {
  console.error('usage: tools/model_sheet.js <label> [--bench]   (label: letters, digits, _ and -)');
  Deno.exit(2);
}
const bench = Deno.args.includes('--bench');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = await Deno.makeTempDir({ prefix: 'model-sheet-' });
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
  await page('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  const run = async (expr) => {
    const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const open = async (url, settle) => {
    await page('Page.navigate', { url });
    for (let i = 0; i < 100 && (await run('document.readyState')) !== 'complete'; i++) await sleep(100);
    await sleep(settle);
  };

  await Deno.mkdir('docs/models', { recursive: true });
  for (const px of SIZES) {
    await open(`${SERVER}/client/players.html?sheet=${px}`, 2500);
    // (the small sizes magnified, as they are packed into the page's corner: game pixels made bigger)
    const [width, height] = await run('viewer.area'), scale = Math.max(1, Math.min(4, 360 / px));
    const shot = await page('Page.captureScreenshot', { format: 'jpeg', quality: 88, clip: { x: 0, y: 0, width, height, scale } });
    const file = `docs/models/${label}-${px}.jpg`;
    await Deno.writeFile(file, Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0)));
    console.log(`saved ${file}`);
  }

  if (bench) {
    // (CLAUDE.md's reference: 1280 x 720 at render scale 1; the models pass is vertex-bound, the world's is not)
    await page('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await open(`${SERVER}/?practice&map=de_dust2&mode=competitive&players=10&team=ct`, 1000);
    for (let i = 0; i < 300 && !(await run('!!(globalThis.comicstrike && comicstrike.net)')); i++) await sleep(100);
    const exec = (line) => run(`comicstrike.con.exec(${JSON.stringify(line)}, { print: (t) => (globalThis.__out ||= []).push(t) })`);
    await exec('sv_pausable 0'); // (practice would pause under the pause menu: no mouse here)
    await sleep(3000); // (the bots join)
    await exec('rcon mp_freezetime 60; rcon sv_cheats 1; rcon mp_restartgame 1');
    await sleep(2500);
    // Every bot in a row ~300 units ahead (where a view 12 degrees down meets the floor), facing
    // us: nine figures in view, drawn as their middle meshes (NEAR_LOD 260, FAR_LOD 520).
    await exec('setpos 448 2464 -128; setang 12 255');
    await sleep(500);
    await exec('rcon bot_place all');
    await sleep(1000);
    await exec('setang 0 255; r_dynres 0; mat_viewportscale 1; r_drawrepeat 20');
    await sleep(3000);
    await run(`document.getElementById('menu').style.visibility = 'hidden'`); // (the pause menu: no mouse here)
    await sleep(1000);
    const shot = await page('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    await Deno.writeFile(`docs/models/${label}-bench.jpg`, Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0)));
    console.log(`saved docs/models/${label}-bench.jpg (the view measured)`);
    // Three times: as the game draws them there (the middle meshes), every figure as its near
    // mesh (r_lod_near past them: what a close fight costs), and as its far one (r_lod_dist 0).
    for (const [what, near, far] of [['middle meshes', 260, 520], ['near meshes', 100000, 520], ['far meshes', 260, 0]]) {
      await exec(`r_lod_near ${near}; r_lod_dist ${far}`);
      await sleep(1500);
      await run('globalThis.__out = []');
      await exec('benchmark 10 passes');
      let out = '';
      for (let i = 0; i < 300 && !out.includes('gpu behind'); i++) {
        await sleep(100);
        out = (await run('(globalThis.__out || []).join("\\n")')) || '';
      }
      console.log(`--- ${what}\n${out ? out.slice(0, out.indexOf('hitches')).trim() : 'benchmark: no output'}`);
      const passes = out.slice(out.indexOf('\nclear')); // (the GPU passes' line: the cpu line names models too)
      const ms = (name) => +((passes.match(new RegExp(`\\b${name} ([\\d.]+)`)) || [])[1]);
      if (ms('models') && ms('world')) console.log(`models / world (${what}): ${(ms('models') / ms('world')).toFixed(3)}`);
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
