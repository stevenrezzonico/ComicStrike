// A phone or tablet held upright plays turned on its side (after Noniv's Atlantis and Abyssal
// Garden, MIT): in a game, body.turned (index.html) turns the page a quarter turn clockwise in
// the window and lays it out landscape, as it would be with the phone turned (where the browser
// can lock the screen in landscape, Android, it does that instead: Input.landscape). Inside the
// page everything is as on a landscape screen; what the browser gives in the window's own
// coordinates (a finger, a pointer, an element's box) goes through toPage / rectToPage, and the
// page's own width and height are `page.w` / `page.h` (innerWidth and innerHeight swap).

export const PORTRAIT = globalThis.matchMedia ? matchMedia('(orientation: portrait) and (pointer: coarse)') : null;

// The page's state, kept current by setTurned and the window's resize (never read from layout
// in a frame): turned, its width and height, the window's width (CSS pixels).
export const page = { turned: false, w: 0, h: 0, winW: 0 };

export function measure() {
  page.winW = innerWidth;
  page.w = page.turned ? innerHeight : innerWidth;
  page.h = page.turned ? innerWidth : innerHeight;
}

// Turns the page or back; returns whether that changed anything.
export function setTurned(on) {
  if (on === page.turned) return false;
  page.turned = on;
  document.body.classList.toggle('turned', on);
  measure();
  return true;
}

// A point in the window (clientX, clientY) into the page's coordinates, in out[0], out[1].
// Turned, the page's top left corner is the window's top right one and its x runs down the
// window: rotate(90deg) translateY(-100%) about the page's top left corner.
export function toPage(x, y, out, turned = page.turned, winW = page.winW) {
  if (turned) {
    out[0] = y;
    out[1] = winW - x;
  } else {
    out[0] = x;
    out[1] = y;
  }
  return out;
}

// A movement in the window (a drag, movementX / Y) into the page's.
export function deltaToPage(dx, dy, out, turned = page.turned) {
  out[0] = turned ? dy : dx;
  out[1] = turned ? 0 - dx : dy; // (not -dx: no -0)
  return out;
}

// A box from getBoundingClientRect into the page's coordinates: { left, top, width, height }.
export function rectToPage(r, out = {}, turned = page.turned, winW = page.winW) {
  const w = r.right - r.left, h = r.bottom - r.top;
  if (turned) {
    out.left = r.top;
    out.top = winW - r.right;
    out.width = h;
    out.height = w;
  } else {
    out.left = r.left;
    out.top = r.top;
    out.width = w;
    out.height = h;
  }
  return out;
}

if (globalThis.addEventListener && globalThis.innerWidth !== undefined) {
  measure();
  addEventListener('resize', measure);
}
