// A page that died while loading a map (the tab ran out of memory, the GPU hung) or lost its
// WebGL context starts its next game lighter (after Noniv's Atlantis and Abyssal Garden, MIT,
// whose pages reload a detail level lower after either). `lighterVideo` picks the step; the
// guard tells whether the last load died: each tab marks its loads in localStorage under a key
// of its own, holding a Web Lock of the same name while the mark is there. A key whose lock
// nobody holds was left by a tab that died (its locks went with it); another tab that is still
// loading holds its lock, so it never reads as a crash.

const PREFIX = 'comicstrike.loading.';
const SETTLE_MS = 15000; // a load counts as survived once the game has run this long after it

// The render resolutions the step goes down through (mat_viewportscale).
export const SCALE_STEPS = [8, 6, 4, 3, 2, 1.5, 1, 0.75, 0.5];

// One step lighter: r_hidpi (up to 4x the pixels) off first, else the render resolution
// to the next lower step. cv: the client cvars. Returns what changed, or '' (nothing left).
export function lighterVideo(cv) {
  if (cv.r_hidpi.bool) {
    cv.r_hidpi.set(0);
    return 'Use every screen pixel is now off (Settings, Video)';
  }
  const s = cv.mat_viewportscale.number, to = SCALE_STEPS.find((v) => v < s - 1e-6);
  if (to === undefined) return '';
  cv.mat_viewportscale.set(to);
  return `the render resolution is now ${to}x`;
}

export class LoadGuard {
  // storage: localStorage; locks: navigator.locks (null where missing: plain HTTP to a LAN
  // address is no secure context, and without locks a crash cannot be told from a tab loading).
  constructor(storage, locks) {
    this.storage = storage;
    this.locks = locks || null;
    this.key = PREFIX + Math.random().toString(36).slice(2, 10);
    this.release = null; // lets the lock go
    this.timer = 0;
  }

  // Whether a page died while loading: every mark nobody holds is taken away.
  async crashed() {
    if (!this.locks) return false;
    try {
      const held = new Set((await this.locks.query()).held.map((l) => l.name));
      const dead = [];
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k && k.startsWith(PREFIX) && !held.has(k)) dead.push(k);
      }
      for (const k of dead) this.storage.removeItem(k);
      return dead.length > 0;
    } catch {
      return false; // storage blocked: nothing was marked either
    }
  }

  // A map load starts: marked until SETTLE_MS after `settle`. The mark is written once the lock
  // is held, so no other page sees it without the lock.
  begin() {
    clearTimeout(this.timer);
    if (!this.locks || this.release) return;
    this.release = () => {}; // asked for: a second begin before it comes asks for nothing
    this.locks.request(this.key, () => new Promise((done) => {
      if (!this.release) return done(); // ended before the lock came
      this.release = done;
      try {
        this.storage.setItem(this.key, String(Date.now()));
      } catch { /* storage blocked */ }
    })).catch(() => {
      this.release = null;
    });
  }

  // The load is done: the mark goes once the game has run SETTLE_MS on it.
  settle() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.end(), SETTLE_MS);
  }

  // No longer at risk (survived, or the page is going away on purpose).
  end() {
    clearTimeout(this.timer);
    try {
      this.storage.removeItem(this.key);
    } catch { /* storage blocked */ }
    const release = this.release;
    this.release = null;
    if (release) release();
  }
}
