// The turned page (client/turn.js): a phone held upright lays the game out landscape, turned a
// quarter turn clockwise in the window by index.html's body.turned; points, movements and boxes
// the browser gives in the window's coordinates map into the page's at all four corners.
import assert from 'node:assert/strict';
import { deltaToPage, rectToPage, toPage } from '../client/turn.js';

const WIN_W = 375, WIN_H = 812; // an upright phone; the turned page is 812 x 375

Deno.test("turned page: the window's corners are the page's, a quarter turn clockwise", () => {
  const at = (x, y, turned = true) => [...toPage(x, y, [0, 0], turned, WIN_W)];
  assert.deepEqual(at(WIN_W, 0), [0, 0], "the page's top left is the window's top right");
  assert.deepEqual(at(WIN_W, WIN_H), [WIN_H, 0], 'top right: bottom right');
  assert.deepEqual(at(0, 0), [0, WIN_W], 'bottom left: top left');
  assert.deepEqual(at(0, WIN_H), [WIN_H, WIN_W], 'bottom right: bottom left');
  assert.deepEqual(at(100, 200, false), [100, 200], 'not turned: as it is');
});

Deno.test('turned page: a drag across the window runs up and down the page, and a box keeps its size', () => {
  const d = (dx, dy, turned = true) => [...deltaToPage(dx, dy, [0, 0], turned)];
  assert.deepEqual(d(10, 0), [0, -10], "rightwards in the window is up the page");
  assert.deepEqual(d(0, 10), [10, 0], 'down the window is rightwards on the page');
  assert.deepEqual(d(3, 4, false), [3, 4]);
  // A page box at (10, 20), 100 x 50, seen in the window: its corners turned, then their bounds.
  const win = { left: WIN_W - 70, right: WIN_W - 20, top: 10, bottom: 110 };
  assert.deepEqual(rectToPage(win, {}, true, WIN_W), { left: 10, top: 20, width: 100, height: 50 });
  assert.deepEqual(rectToPage(win, {}, false, WIN_W), { left: WIN_W - 70, top: 10, width: 50, height: 100 });
});

Deno.test('turned page: the style sheet turns the page the way the mapping expects', () => {
  const html = Deno.readTextFileSync(new URL('../client/index.html', import.meta.url));
  const rule = html.match(/body\.turned \{([^}]*)\}/);
  assert.ok(rule, 'a body.turned rule');
  assert.match(rule[1], /transform-origin: 0 0;/);
  assert.match(rule[1], /transform: rotate\(90deg\) translateY\(-100%\);/);
  assert.match(rule[1], /width: 100dvh; height: 100dvw;/);
  // The window's units and notch insets swap: the page's top is the window's right, and so on round.
  assert.match(rule[1], /--vw: 1dvh; --vh: 1dvw;/);
  assert.match(rule[1], /--safe-t: env\(safe-area-inset-right, 0px\); --safe-r: env\(safe-area-inset-bottom, 0px\);/);
  assert.match(rule[1], /--safe-b: env\(safe-area-inset-left, 0px\); --safe-l: env\(safe-area-inset-top, 0px\);/);
  // No window unit left outside the custom properties (they would not turn).
  const css = html.slice(0, html.indexOf('</style>')).replace(/:root \{[^}]*\}/, '').replace(/body\.turned \{[^}]*\}/, '');
  assert.equal(css.match(/(?<![\w.])-?(\d+\.?\d*|\.\d+)d?v[hw]\b/g), null);
  assert.equal(css.match(/env\(safe-area/g), null);
});
