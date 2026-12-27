// Procedural sound (zero assets): every sound is synthesized with WebAudio nodes, a
// handful per sound. Positional sounds go through a stereo pan and a distance gain
// from the listener (the eye), dulled by a treble shelf behind walls, behind us or far away; a bus
// filter muffles everything while flashed. Browsers start an AudioContext suspended
// until a user gesture; resume() is called on the first click.
//
// The voice is a cartoon's, not a war film's. Nothing starts with a crack: every sound
// swells in over 8-20 ms (a hard edge is what makes a step sound like a hammer), noise is
// a low "puff" (mostly under 1 kHz), and the character comes from round sine voices: a
// gunshot is a "POW" (a sine gliding down an octave or two, like a pop gun), a step a
// padded "pum". Everything also goes into a small generated room echo (wetter far away),
// a treble shelf and a gentle compressor, so loud moments round off instead of slamming.

// Gunshot voices per weapon class: pow (sine [from Hz, to Hz, seconds, level]), puff
// (low noise [low-pass Hz, level, seconds]), boom (low sine [Hz, level, seconds] or null),
// rise (s to swell in), tail (low rumble [seconds, level]). Pow and boom are played on the
// horn wave (Sounds.horn): its overtones carry the big guns on small speakers, which play
// nothing under ~200 Hz: on plain sines the AWP was quieter there than a pistol. Tuned by
// measuring rise time and spectral centroid of offline renders, then by ear.
export const STEP_RANGE = 1300; // units: footsteps farther off are not heard

export const GUN_SOUNDS = {
  pistol: { pow: [520, 170, 0.09, 0.87], puff: [900, 0.4, 0.08], boom: [110, 0.3, 0.1], rise: 0.01, tail: [0.2, 0.08] },
  heavy: { pow: [350, 120, 0.16, 1.1], puff: [900, 0.65, 0.14], boom: [80, 0.45, 0.18], rise: 0.012, tail: [0.5, 0.2] },
  smg: { pow: [640, 250, 0.06, 0.76], puff: [1200, 0.4, 0.05], boom: [120, 0.25, 0.07], rise: 0.01, tail: [0.12, 0.07] },
  rifle: { pow: [430, 150, 0.1, 1.05], puff: [900, 0.5, 0.1], boom: [95, 0.35, 0.13], rise: 0.011, tail: [0.35, 0.12] },
  sniper: { pow: [320, 80, 0.28, 1.15], puff: [900, 0.6, 0.18], boom: [70, 0.5, 0.3], rise: 0.014, tail: [0.9, 0.35] },
  shotgun: { pow: [250, 90, 0.12, 0.9], puff: [1200, 1.9, 0.36], boom: [65, 0.5, 0.2], rise: 0.014, tail: [0.4, 0.2] },
  mg: { pow: [340, 140, 0.09, 1.1], puff: [700, 0.7, 0.13], boom: [85, 0.4, 0.14], rise: 0.011, tail: [0.3, 0.15] },
  silenced: { pow: [700, 350, 0.05, 0.22], puff: [1000, 0.3, 0.07], boom: null, rise: 0.012, tail: null }, // "pfft"
  taser: { pow: [1100, 700, 0.14, 0.3], puff: [1900, 0.45, 0.16], boom: null, rise: 0.008, tail: null }, // a buzzing "bzzt"
};

// Mechanical clicks: band center (Hz), length (s), repeats. The draw (deploy) is one low soft
// click: it was three bright ones on every switch, wheel notch and buy, and tired the ear.
const CLICKS = {
  dry: [3000, 0.025, 1], magout: [1300, 0.05, 1], magin: [1700, 0.04, 2], bolt: [2100, 0.035, 2],
  deploy: [1100, 0.03, 1], zoom: [3400, 0.015, 1], shell: [1500, 0.04, 1], mode: [2500, 0.02, 2],
  pin: [3600, 0.06, 1], defuse: [2300, 0.02, 1],
};

const ATTACK = 0.008; // s a noise burst takes to swell to its level (tones: 3/4 of it)
const ROOM = 0.18; // room echo send near the listener
const ROOM_FAR = 0.35; // more of it far away
// How a place dulls a voice: dB off everything over DULL_HZ. Our sounds live under 1 kHz, so
// a low-pass at the 900 Hz it was behind a wall changed nothing to be heard.
const DULL_HZ = 350, DULL_WALL = 12, DULL_BEHIND = 6, DULL_FAR = 12; // (the far share: at 2000 units half of it)
const UNDER_CUTOFF = 600; // Hz: the bus's low-pass with the head under water (HL's waterroom_type)
const MUSIC_LEVEL = 0.6; // the jingles at snd_musicvolume 1: their chords stay under the compressor's knee
const HURT_GAP = 0.2; // s between two hurt sounds
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// The comic jingles (client/jingles.js says when): short synthesized stingers, each under 2 s,
// played by Sounds.jingle into `out` from time t; each returns its length. A cartoon
// brass section (two detuned saws through a lowpass that opens on the attack), plucks,
// a drone, ticks.
export const JINGLES = {
  // The round goes live: a two-note brass hit, up a fourth, on a soft kick.
  start(out, t) {
    this.brass(out, t, 67, 0.1, 0.07);
    for (const m of [72, 76]) this.brass(out, t + 0.13, m, 0.38, m === 72 ? 0.08 : 0.05);
    this.tone(out, t, 110, 55, 0.22, 0.18, 0.13);
    return 0.7;
  },
  // The bomb is planted: a low drone on A with its fifth, pulsing, under a ticking clock.
  planted(out, t) {
    this.drone(out, t, 45, 1.6, 0.11);
    this.drone(out, t, 52, 1.6, 0.05);
    for (let i = 0; i < 6; i++) this.tone(out, t, 1500, 1500, 0.05, 0.03, 0.15 + i * 0.25, 'triangle');
    return 1.75;
  },
  // The last 10 seconds: a rising run of plucks over a rising swish.
  ten(out, t) {
    [72, 74, 76, 79, 81, 84].forEach((m, i) => this.pluck(out, t + i * 0.08, m, 0.06));
    this.riser(out, t, 0.65, 0.05);
    return 0.85;
  },
  // Our side won the round: a major cadence, IV - V - I.
  won(out, t) {
    this.chord(out, t, [65, 69, 72], 0.18, 0.055);
    this.chord(out, t + 0.22, [67, 71, 74], 0.18, 0.055);
    this.chord(out, t + 0.44, [72, 76, 79], 0.62, 0.055);
    return 1.2;
  },
  // Our side lost: the minor one, iv - V - i, duller, the last chord sagging.
  lost(out, t) {
    this.chord(out, t, [65, 68, 72], 0.22, 0.05, 0.7);
    this.chord(out, t + 0.27, [67, 71, 74], 0.22, 0.05, 0.7);
    this.chord(out, t + 0.54, [60, 63, 67], 0.5, 0.055, 0.6, -60);
    return 1.2;
  },
  // The match is over (won, or a mode without sides): a fanfare up the C major triad to a
  // held chord with a cymbal.
  match(out, t) {
    [[67, 0, 0.1], [72, 0.13, 0.1], [76, 0.26, 0.1], [79, 0.39, 0.22], [76, 0.66, 0.12]]
      .forEach(([m, at, d]) => this.brass(out, t + at, m, d, 0.07));
    this.chord(out, t + 0.84, [72, 76, 79, 84], 0.75, 0.045);
    this.tone(out, t, 110, 50, 0.22, 0.25, 0.84);
    this.burst(out, t, 5000, 12000, 0.05, 0.9, 0.84);
    return 1.85;
  },
};

export class Sounds {
  constructor() {
    this.ctx = null;
    this.noise = null; // 1 s of white noise, shared by every noisy sound
    this.master = null; // every sound goes through it (the volume cvar)
    this.bus = null; // low-pass before the master: flashbangs muffle the world
    this.open = 20000; // the bus's cutoff at rest: UNDER_CUTOFF with the head under water
    this.horn = null; // a sine with a few soft overtones (a PeriodicWave), for the big low voices
    this.lastHurt = -1; // when the last hurt() played (the context's clock)
    this.room = null; // the room echo (a convolver), fed by every voice
    this.stepVolume = 1; // footsteps, ours and others' (snd_footstep_volume)
    this.volume = 1;
    // Listener: eye position and view axes (world space), set every frame.
    this.lx = 0;
    this.ly = 0;
    this.lz = 0;
    this.rightX = 0;
    this.rightY = -1;
    this.fwdX = 1;
    this.fwdY = 0;
    this.occluded = null; // (x, y, z) -> true when a wall is between it and the listener
    this.ring = null; // the flashbang's ear ring (oscillator + gain), while it lasts
    this.music = 0.5; // snd_musicvolume: the jingles
    this.musicBus = null;
    this.jingleOut = null; // the jingle playing (its gain), until jingleEnd
    this.jingleEnd = 0;
  }

  setMusic(v) {
    this.music = v;
    if (this.musicBus) this.musicBus.gain.value = v * MUSIC_LEVEL;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  resume() {
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      this.attach(new AC());
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // Builds the output chain on an audio context (an OfflineAudioContext renders sounds
  // for measuring): bus (flash muffle) -> treble shelf -> compressor -> master.
  attach(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -22;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    comp.connect(this.master);
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = 4500;
    shelf.gain.value = -6;
    shelf.connect(comp);
    this.bus = ctx.createBiquadFilter();
    this.bus.type = 'lowpass';
    this.bus.frequency.value = this.open;
    this.bus.connect(shelf);
    const n = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, n, n);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.horn = ctx.createPeriodicWave(new Float32Array(6), new Float32Array([0, 1, 0.45, 0.3, 0.15, 0.08]));
    // The room: a convolver over a generated impulse (0.7 s of dark noise dying away,
    // each ear its own), fed by every voice's send, back into the bus.
    const len = Math.round(n * 0.7), ir = ctx.createBuffer(2, len, n), k = 1 - Math.exp(-2 * Math.PI * 2200 / n);
    for (let c = 0; c < 2; c++) {
      const ch = ir.getChannelData(c);
      let lo = 0;
      for (let i = 0; i < len; i++) {
        lo += k * (Math.random() * 2 - 1 - lo);
        ch[i] = lo * Math.exp(-i / (n * 0.16)) * Math.min(1, i / (n * 0.006));
      }
    }
    this.room = ctx.createConvolver();
    this.room.buffer = ir;
    this.room.connect(this.bus);
    // The jingles: dry, through the same chain as the game (muffled by a flash too).
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.music * MUSIC_LEVEL;
    this.musicBus.connect(this.bus);
  }

  get ready() {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  // Volume for a sound at distance `dist` (units).
  static falloff(dist, ref = 400) {
    return ref / (ref + dist);
  }

  // The listener: the eye (x, y, z in an array) and the view (pitch, yaw in degrees, an
  // array): as arguments the four doubles were boxed every frame.
  listen(eye, view) {
    this.lx = eye[0];
    this.ly = eye[1];
    this.lz = eye[2];
    const r = view[1] * Math.PI / 180;
    this.fwdX = Math.cos(r);
    this.fwdY = Math.sin(r);
    this.rightX = Math.sin(r);
    this.rightY = -Math.cos(r);
  }

  // A voice at (x, y, z) (null: at the listener) with `volume` and distance reference
  // `ref`: returns the node to connect sources to and the start time, or null when it
  // would be inaudible. Behind walls and far away it is muffled (`through`: walls ignored,
  // the rest halved, for what must be heard anywhere: the bomb).
  voice(x, y, z, volume, ref = 600, maxDist = 6000, through = false) {
    if (!this.ready) return null;
    const ctx = this.ctx;
    let gain = volume, pan = 0, dull = 0, wet = ROOM;
    if (x !== null) {
      const dx = x - this.lx, dy = y - this.ly, dz = z - this.lz, dist = Math.hypot(dx, dy, dz);
      if (dist > maxDist) return null;
      gain *= Sounds.falloff(dist, ref);
      wet += ROOM_FAR * dist / (dist + 1500);
      const flat = Math.hypot(dx, dy) || 1;
      pan = Math.max(-1, Math.min(1, (dx * this.rightX + dy * this.rightY) / flat)) * Math.min(1, dist / 60) * 0.8;
      dull = DULL_BEHIND * Math.max(0, -(dx * this.fwdX + dy * this.fwdY) / flat) + DULL_FAR * dist / (dist + 2000);
      if (through) dull *= 0.5;
      gain *= 1 + 0.03 * dull; // part of the loudness back: what the shelf takes is most of a voice
      if (!through && dist > 40 && this.occluded && this.occluded(x, y, z)) {
        dull += DULL_WALL;
        gain *= 0.9;
      }
    }
    if (gain < 0.004) return null;
    const g = ctx.createGain();
    g.gain.value = gain;
    let head = g;
    if (dull > 0.5) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.value = DULL_HZ;
      shelf.gain.value = -dull;
      g.connect(shelf);
      head = shelf;
    }
    if (pan !== 0 && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      head.connect(p);
      head = p;
    }
    head.connect(this.bus);
    if (this.room) {
      const send = ctx.createGain();
      send.gain.value = wet;
      head.connect(send).connect(this.room);
    }
    return { out: g, t: ctx.currentTime };
  }

  // Filtered noise burst into `out`: band hp..lp, swelling to `level` over `attack`,
  // then dying away over `decay`.
  burst(out, t, hp, lp, level, decay, delay = 0, attack = ATTACK) {
    const ctx = this.ctx, src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const h = ctx.createBiquadFilter(), l = ctx.createBiquadFilter(), g = ctx.createGain();
    h.type = 'highpass';
    h.frequency.value = hp;
    l.type = 'lowpass';
    l.frequency.value = lp;
    const t0 = t + delay, end = t0 + attack + decay;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(level, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.001, end);
    src.connect(h).connect(l).connect(g).connect(out);
    src.start(t0, Math.random() * 0.5);
    src.stop(end + 0.02);
  }

  // Sine sweep into `out`: f0 -> f1, swelling over `attack`, dying over `decay`. `type`: an
  // oscillator's, or a PeriodicWave (this.horn).
  tone(out, t, f0, f1, level, decay, delay = 0, type = 'sine', attack = ATTACK * 0.75) {
    const ctx = this.ctx, osc = ctx.createOscillator(), g = ctx.createGain();
    if (typeof type === 'string') osc.type = type;
    else osc.setPeriodicWave(type);
    const t0 = t + delay, end = t0 + attack + decay;
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), end);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(level, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.001, end);
    osc.connect(g).connect(out);
    osc.start(t0);
    osc.stop(end + 0.02);
  }

  // A gunshot of profile `p` (GUN_SOUNDS) at (x, y, z) (null: our own gun). `pitch`
  // varies weapons of a class; no two shots are quite alike, or a spray is one sample
  // hammered ten times a second.
  gun(p, x, y, z, volume = 1, pitch = 1) {
    const v = this.voice(x, y, z, volume * (0.54 + Math.random() * 0.12), 900, 8000);
    if (!v) return;
    pitch *= 0.95 + Math.random() * 0.1;
    const [f0, f1, powTime, powLevel] = p.pow, [lp, puffLevel, puffTime] = p.puff;
    this.tone(v.out, v.t, f0 * pitch, f1 * pitch, powLevel, powTime, 0, p.boom ? this.horn : 'sine', p.rise);
    this.burst(v.out, v.t, 50, lp * pitch, puffLevel, puffTime, 0, p.rise * 1.4);
    if (p.boom) this.tone(v.out, v.t, p.boom[0], p.boom[0] * 0.6, p.boom[1], p.boom[2], 0, this.horn, p.rise * 1.6);
    if (p.tail) this.burst(v.out, v.t, 50, 450, p.tail[1], p.tail[0], 0.01, 0.04);
  }

  // Mechanical click `name` (CLICKS) at (x, y, z) (null: ours), after `delay` seconds.
  // Returns its output (null: not heard), to disconnect if what it goes with is broken off.
  click(name, x = null, y = 0, z = 0, volume = 1, delay = 0) {
    const v = this.voice(x, y, z, volume * 0.35, 250, 1200);
    if (!v) return null;
    const [f, len, n] = CLICKS[name];
    for (let i = 0; i < n; i++) { // a wooden "clok" more than a metal click
      this.burst(v.out, v.t, f * 0.4, f, 0.3, len, delay + i * 0.06, 0.005);
      this.tone(v.out, v.t, f * 0.45, f * 0.38, 0.35, len * 1.5, delay + i * 0.06, 'sine', 0.004);
    }
    if (name === 'pin') this.tone(v.out, v.t, 1800, 1750, 0.12, 0.25, delay);
    return v.out;
  }

  // A footstep on a surface kind: 'soft' (sand, dirt), 'metal', 'wood', 'water' (a
  // splash), 'wade' (a bigger one), else hard. Heard
  // all game long, so it is quiet, dark and never quite the same twice: a heel and a toe
  // scuff (two low noise puffs 30-50 ms apart, each swelling in over ~20 ms; a sharp start
  // sounds like a hammer) and no repeated note, which is what tires the ear. Wood adds a
  // hollow knock, metal a ring, sand and dirt a longer, softer
  // brush. `stepVolume` is the snd_footstep_volume cvar.
  step(kind, x = null, y = 0, z = 0, volume = 1) {
    const v = this.voice(x, y, z, volume * this.stepVolume * 0.45, 220, STEP_RANGE);
    if (!v) return;
    const r = 0.85 + Math.random() * 0.3;
    if (kind === 'water' || kind === 'wade') return this.splash(v.out, v.t, kind === 'wade' ? 1 : 0.4, r);
    const soft = kind === 'soft', lp = (soft ? 550 : kind === 'wood' ? 340 : kind === 'metal' ? 520 : 400) * r;
    this.burst(v.out, v.t, soft ? 200 : 60, lp, soft ? 0.16 : kind === 'wood' ? 0.38 : 0.5, soft ? 0.12 : 0.06, 0, soft ? 0.04 : 0.02);
    this.burst(v.out, v.t, 90, lp * 1.25, soft ? 0.08 : 0.3, 0.05, 0.03 + Math.random() * 0.02, 0.018);
    if (kind === 'wood') this.tone(v.out, v.t, 230 * r, 200 * r, 0.075, 0.09, 0, 'sine', 0.015);
    if (kind === 'metal') this.tone(v.out, v.t, 620 * r, 610 * r, 0.04, 0.2, 0, 'sine', 0.015);
  }

  // A cartoon splash into `out`, `size` 0.4 (a step in shallow water: "splish") to 1
  // (wading: "sploosh") or more (landing): noise through a low-pass sweeping down from
  // ~900 to ~200 Hz, swelling in over 35 ms (a 1.5 kHz band-pass with a 20 ms attack was
  // a hiss, too sharp for a landing), then a tail of low bubbles, rising sine chirps at
  // 250-450 Hz, over up to 0.4 s (more and later the bigger the splash). `r` varies the
  // pitch from step to step.
  splash(out, t, size, r) {
    const ctx = this.ctx, src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    const rise = 0.035, len = 0.1 + 0.15 * size;
    src.buffer = this.noise;
    src.loop = true;
    lp.type = 'lowpass';
    lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(900 * r, t);
    lp.frequency.exponentialRampToValueAtTime(200 * r, t + rise + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35 + 0.3 * size, t + rise);
    g.gain.exponentialRampToValueAtTime(0.001, t + rise + len);
    src.connect(lp).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + rise + len + 0.05);
    const big = size > 1, n = big ? 4 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * 2);
    const spread = big ? 0.35 : 0.15 * size;
    for (let i = 0; i < n; i++) {
      const f = (250 + Math.random() * 200) * r;
      this.tone(out, t, f, f * 1.5, 0.03 + 0.02 * Math.min(size, 1), 0.05, 0.04 + Math.random() * spread, 'sine', 0.01);
    }
  }

  // Landing from a jump or fall at (x, y, z) (null: ours), heard as far as a step; in
  // water (`kind` 'water' / 'wade') a big splash over a low "whoomp" falling 160 -> 60 Hz.
  land(volume = 1, kind = 'hard', x = null, y = 0, z = 0) {
    const v = this.voice(x, y, z, volume * (x === null ? 0.5 : 0.3 * this.stepVolume), 220, STEP_RANGE);
    if (!v) return;
    if (kind === 'water' || kind === 'wade') {
      this.splash(v.out, v.t, 1.4, 0.9 + Math.random() * 0.2);
      this.tone(v.out, v.t, 160, 60, 0.4, 0.2, 0, 'sine', 0.03);
      return;
    }
    this.burst(v.out, v.t, 40, 400, 0.8, 0.14, 0, 0.02);
    this.tone(v.out, v.t, 100, 55, 0.6, 0.14, 0, 'sine', 0.018);
  }

  // Water at (x, y, z) (null: ours): 'in' / 'out' a splash going in or coming out (HL's
  // PM_PlayWaterSounds), 'stroke' a swim stroke (a low push of water and a bubble or two),
  // 'bubbles' air escaping under water (three to five rising chirps), 'gasp' a breath drawn
  // on coming up after long under (noise through a band-pass rising 700 -> 1500 Hz).
  water(kind, x = null, y = 0, z = 0, volume = 1) {
    const v = this.voice(x, y, z, volume * 0.5, 400, 2500);
    if (!v) return;
    const r = 0.9 + Math.random() * 0.2, t = v.t;
    if (kind === 'in' || kind === 'out') return this.splash(v.out, t, kind === 'in' ? 1.1 : 0.7, r);
    if (kind === 'stroke') {
      this.burst(v.out, t, 80, 500 * r, 0.3, 0.18, 0, 0.06);
      for (let i = 0; i < 2; i++) {
        const f = (260 + Math.random() * 120) * r;
        this.tone(v.out, t, f, f * 1.5, 0.03, 0.05, 0.08 + Math.random() * 0.15, 'sine', 0.01);
      }
      return;
    }
    if (kind === 'bubbles') {
      const n = 3 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const f = (300 + Math.random() * 300) * r;
        this.tone(v.out, t, f, f * 1.7, 0.04, 0.04, i * 0.05 + Math.random() * 0.04, 'sine', 0.008);
      }
      return;
    }
    const ctx = this.ctx, src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    src.loop = true;
    bp.type = 'bandpass';
    bp.Q.value = 2.5;
    bp.frequency.setValueAtTime(700 * r, t);
    bp.frequency.exponentialRampToValueAtTime(1500 * r, t + 0.35);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    src.connect(bp).connect(g).connect(v.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.5);
  }

  // Knife or throw through the air.
  swish(x = null, y = 0, z = 0, volume = 1) {
    const v = this.voice(x, y, z, volume * 0.35, 250, 1200);
    if (!v) return;
    const ctx = this.ctx, src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    src.loop = true;
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(700, v.t);
    bp.frequency.exponentialRampToValueAtTime(1800, v.t + 0.18);
    g.gain.setValueAtTime(0.001, v.t);
    g.gain.exponentialRampToValueAtTime(0.9, v.t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, v.t + 0.22);
    src.connect(bp).connect(g).connect(v.out);
    src.start(v.t);
    src.stop(v.t + 0.25);
  }

  // Our bullet hit a player: a dull thwack; a helmet rings.
  hit(helmet, volume = 1) {
    const v = this.voice(null, 0, 0, volume * 0.45);
    if (!v) return;
    if (helmet) { // a cartoon "ding"
      this.tone(v.out, v.t, 2600, 2500, 0.3, 0.4);
      this.tone(v.out, v.t, 3900, 3800, 0.1, 0.25);
    } else { // a padded "thup"
      this.burst(v.out, v.t, 80, 600, 0.75, 0.1, 0, 0.012);
      this.tone(v.out, v.t, 180, 90, 0.55, 0.12, 0, 'sine', 0.01);
    }
  }

  // We killed someone (a headshot's is the "ding"): two soft round notes, a fifth up, clear
  // of the hit's thup.
  kill() {
    const v = this.voice(null, 0, 0, 0.24);
    if (!v) return;
    this.tone(v.out, v.t, 392, 392, 0.3, 0.16, 0.05, 'sine', 0.012);
    this.tone(v.out, v.t, 587, 587, 0.34, 0.26, 0.14, 'sine', 0.012);
  }

  // We were hurt from (x, y): a low padded "oomph" from that side, as loud from any distance;
  // at most one every HURT_GAP (a fire hurts all the time).
  hurt(x, y) {
    if (!this.ready || this.ctx.currentTime - this.lastHurt < HURT_GAP) return;
    this.lastHurt = this.ctx.currentTime;
    const dx = x - this.lx, dy = y - this.ly, d = Math.hypot(dx, dy);
    const v = d < 1 ? this.voice(null, 0, 0, 0.5) : this.voice(this.lx + dx / d * 60, this.ly + dy / d * 60, this.lz, 0.55, 6000, 6000, true);
    if (!v) return;
    const r = 0.92 + Math.random() * 0.16;
    this.tone(v.out, v.t, 210 * r, 95 * r, 0.75, 0.16, 0, this.horn, 0.012);
    this.burst(v.out, v.t, 60, 420, 0.5, 0.12, 0, 0.015);
  }

  // A bullet striking the world near us.
  impact(x, y, z) {
    const v = this.voice(x, y, z, 0.25, 150, 700);
    if (!v) return;
    this.burst(v.out, v.t, 600, 2000, 0.35, 0.05, 0, 0.008);
    this.tone(v.out, v.t, 420, 300, 0.25, 0.06, 0, 'sine', 0.007); // "tok"
  }

  // A spent casing landing: a small high "tink".
  tink(x, y, z) {
    const v = this.voice(x, y, z, 0.12, 100, 500);
    if (!v) return;
    const f = 2400 + Math.random() * 500;
    this.tone(v.out, v.t, f, f * 0.96, 0.2, 0.05);
  }

  // A grenade bouncing.
  bounce(x, y, z) {
    const v = this.voice(x, y, z, 0.45, 200, 1200);
    if (!v) return;
    const f = 850 + Math.random() * 250; // "bonk"
    this.tone(v.out, v.t, f, f * 0.75, 0.4, 0.12);
    this.burst(v.out, v.t, 300, 1200, 0.2, 0.05, 0, 0.008);
  }

  // A flashbang going off.
  bang(x, y, z) {
    const v = this.voice(x, y, z, 0.9, 600, 6000);
    if (!v) return;
    this.burst(v.out, v.t, 250, 2000, 0.8, 0.35, 0, 0.025); // "POOF"
    this.tone(v.out, v.t, 700, 280, 0.45, 0.35, 0, 'sine', 0.02);
  }

  // A smoke grenade's hiss.
  hiss(x, y, z) {
    const v = this.voice(x, y, z, 0.6, 300, 2000);
    if (!v) return;
    this.burst(v.out, v.t, 1500, 5000, 0.35, 2.4, 0, 0.15);
  }

  // One crackle of a fire.
  crackle(x, y, z) {
    const v = this.voice(x, y, z, 0.35, 200, 1500);
    if (!v) return;
    this.burst(v.out, v.t, 500 + Math.random() * 600, 1800, 0.4 + Math.random() * 0.3, 0.04 + Math.random() * 0.05, 0, 0.007);
  }

  // A door moving for `seconds`: a sliding door rumbles, a swinging one creaks (pitch
  // wandering) over a softer rumble.
  doorMove(x, y, z, seconds, swinging) {
    const v = this.voice(x, y, z, 0.5, 300, 2500);
    if (!v) return;
    const ctx = this.ctx, t = v.t, end = t + Math.min(Math.max(seconds, 0.2), 6);
    const src = ctx.createBufferSource(), l = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    src.loop = true;
    l.type = 'lowpass';
    l.frequency.value = swinging ? 300 : 500;
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(swinging ? 0.25 : 0.6, t + 0.08);
    g.gain.setValueAtTime(swinging ? 0.25 : 0.6, end - 0.1);
    g.gain.exponentialRampToValueAtTime(0.001, end);
    src.connect(l).connect(g).connect(v.out);
    src.start(t, Math.random() * 0.5);
    src.stop(end + 0.02);
    if (!swinging) return;
    const osc = ctx.createOscillator(), og = ctx.createGain(), bp = ctx.createBiquadFilter();
    osc.type = 'sawtooth';
    const f = 150 + Math.random() * 60;
    osc.frequency.setValueAtTime(f, t);
    for (let k = 1, tk = t + 0.15; tk < end; k++, tk += 0.15) osc.frequency.linearRampToValueAtTime(f * (k & 1 ? 1.35 : 0.85), tk);
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 2;
    og.gain.setValueAtTime(0.001, t);
    og.gain.exponentialRampToValueAtTime(0.12, t + 0.1);
    og.gain.setValueAtTime(0.12, end - 0.15);
    og.gain.exponentialRampToValueAtTime(0.001, end);
    osc.connect(bp).connect(og).connect(v.out);
    osc.start(t);
    osc.stop(end + 0.02);
  }

  // A door or button reaching the end of its travel.
  // A locked door or button tried (its locked_sound): a metal latch rattling twice.
  locked(x, y, z) {
    const v = this.voice(x, y, z, 0.6, 300, 2000);
    if (!v) return;
    for (const d of [0, 0.09]) {
      this.burst(v.out, v.t, 900, 3200, 0.5, 0.05, d, 0.003);
      this.tone(v.out, v.t, 520, 380, 0.25, 0.06, d);
    }
  }

  doorStop(x, y, z) {
    const v = this.voice(x, y, z, 0.7, 300, 2500);
    if (!v) return;
    this.burst(v.out, v.t, 60, 600, 0.7, 0.18, 0, 0.01);
    this.tone(v.out, v.t, 140, 60, 0.5, 0.15);
  }

  // Flashed for `seconds`: a ringing in the ears, the world muffled meanwhile.
  earRing(seconds) {
    if (!this.ready || seconds <= 0) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (this.ring) {
      this.ring.osc.stop();
      this.ring = null;
    }
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.value = 2800;
    g.gain.setValueAtTime(0.04 * Math.min(1, seconds / 3), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds + 0.5);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + seconds + 0.6);
    this.ring = { osc };
    osc.onended = () => {
      if (this.ring && this.ring.osc === osc) this.ring = null;
    };
    const f = this.bus.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(500, t);
    f.exponentialRampToValueAtTime(this.open, t + seconds + 0.5);
  }

  // The head under water (or not): the whole world muffled, as HL's waterroom_type. Going
  // under or coming up cuts a flashbang's muffle short.
  setUnder(on) {
    const open = on ? UNDER_CUTOFF : 20000;
    if (open === this.open) return;
    this.open = open;
    if (!this.bus) return;
    const f = this.bus.frequency, t = this.ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(open, t, 0.03);
  }

  // Jingle `name` (JINGLES; client/jingles.js), unless the music is off or a flashbang's
  // ringing is on: one at a time, a new one cutting the last short. Returns whether it plays.
  jingle(name) {
    if (!this.ready || this.music <= 0 || !JINGLES[name] || this.ring) return false;
    const ctx = this.ctx, t = ctx.currentTime + 0.02;
    if (this.jingleOut && t < this.jingleEnd) {
      const g = this.jingleOut.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(0, t + 0.06);
    }
    const out = ctx.createGain();
    out.connect(this.musicBus);
    this.jingleOut = out;
    this.jingleEnd = t + JINGLES[name].call(this, out, t);
    return true;
  }

  // A brass note (midi) into `out` at t for dur s: two saws a little apart through a
  // lowpass that opens on the attack (`bright` scales it), swelling in, settling, dying
  // after; `bend`: cents it sags by the end.
  brass(out, t, midi, dur, level, bright = 1, bend = 0) {
    const ctx = this.ctx, f = mtof(midi), end = t + dur + 0.15;
    const g = ctx.createGain(), lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(f * 1.2, t);
    lp.frequency.linearRampToValueAtTime(f * 5 * bright, t + 0.035);
    lp.frequency.exponentialRampToValueAtTime(f * 2.5 * bright, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.02);
    g.gain.linearRampToValueAtTime(level * 0.75, t + Math.min(0.12, dur));
    g.gain.setValueAtTime(level * 0.75, t + dur);
    g.gain.exponentialRampToValueAtTime(0.001, end);
    lp.connect(g).connect(out);
    for (const det of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.setValueAtTime(det, t);
      if (bend) o.detune.linearRampToValueAtTime(det + bend, t + dur);
      o.connect(lp);
      o.start(t);
      o.stop(end + 0.02);
    }
  }

  chord(out, t, notes, dur, level, bright = 1, bend = 0) {
    for (const m of notes) this.brass(out, t, m, dur, level, bright, bend);
  }

  // A plucked note: a triangle and a quieter octave over it, dying fast.
  pluck(out, t, midi, level, decay = 0.25) {
    const f = mtof(midi);
    this.tone(out, t, f, f, level, decay, 0, 'triangle');
    this.tone(out, t, f * 2, f * 2, level * 0.3, decay * 0.6);
  }

  // A low drone (midi) for dur s: a saw under a dark lowpass, swelling in, pulsing four
  // times a second, dying at the end.
  drone(out, t, midi, dur, level) {
    const ctx = this.ctx, o = ctx.createOscillator(), lp = ctx.createBiquadFilter();
    const trem = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain(), env = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.value = mtof(midi);
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    trem.gain.value = 0.7;
    lfo.frequency.value = 4;
    depth.gain.value = 0.3;
    lfo.connect(depth).connect(trem.gain);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.4);
    env.gain.setValueAtTime(level, t + dur - 0.3);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(lp).connect(trem).connect(env).connect(out);
    for (const s of [o, lfo]) {
      s.start(t);
      s.stop(t + dur + 0.02);
    }
  }

  // Noise through a band that rises from 400 Hz to 4 kHz over dur s, swelling and fading.
  riser(out, t, dur, level) {
    const ctx = this.ctx, src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    src.loop = true;
    bp.type = 'bandpass';
    bp.Q.value = 1.5;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(4000, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + dur * 0.8);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(bp).connect(g).connect(out);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  // A teammate's ping: two soft rising notes.
  ping() {
    const v = this.voice(null, 0, 0, 0.3);
    if (!v) return;
    this.tone(v.out, v.t, 880, 880, 0.18, 0.08);
    this.tone(v.out, v.t, 1320, 1320, 0.16, 0.12, 0.07);
  }

  // The C4's beep at (x, y, z): a short triangle-wave chirp, from its side, through walls.
  beep(x = null, y = 0, z = 0) {
    const v = this.voice(x, y, z, 1.3, 600, 20000, true); // (a panned voice is 3 dB quieter)
    if (v) this.tone(v.out, v.t, 1700, 1700, 0.16, 0.112, 0, 'triangle', 0.008);
  }

  // The bomb at (x, y, z): the explosion's BOOM slowed down (client/bombfx.js): a deeper falling sine, a
  // longer tail, and a rumble swelling under it while the shockwave grows.
  bomb(x = null, y = 0, z = 0) {
    const v = this.voice(x, y, z, 1.4, 3000, 50000, true);
    if (!v) return;
    this.tone(v.out, v.t, 60, 16, 0.8, 2.4, 0, 'sine', 0.03);
    this.tone(v.out, v.t, 110, 40, 0.3, 1.6, 0.05, 'triangle', 0.02);
    this.burst(v.out, v.t, 20, 700, 0.75, 3.8, 0, 0.03);
    this.burst(v.out, v.t, 20, 140, 0.5, 3, 0.4, 1.2);
  }

  // The bomb's shockwave passing the listener: a whoomp and a rushing crack, `hit` (0..1)
  // how hard; the ears ring after a hard one.
  blastPass(hit) {
    if (!this.ready) return;
    const out = this.bus, t = this.ctx.currentTime, v = 0.35 + 0.5 * hit;
    this.tone(out, t, 90, 30, 0.7 * v, 0.6, 0, 'sine', 0.01);
    this.burst(out, t, 300, 3000, 0.45 * v, 0.5, 0, 0.04);
    this.burst(out, t, 40, 400, 0.5 * v, 1.4, 0.05, 0.08);
    if (hit > 0.3) this.earRing(1 + 3 * hit);
  }

  // Explosion at (x, y, z) (null: here): a round "BOOM": low-passed noise swelling in with a long tail, plus a
  // falling sine.
  explosion(volume = 1, x = null, y = 0, z = 0) {
    const v = this.voice(x, y, z, x === null ? volume : volume * 1.6, 1500, 20000);
    if (!v) return;
    const ctx = this.ctx, t = v.t;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + 2.5);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.7, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 3);
    src.connect(lp).connect(gain).connect(v.out);
    src.start(t);
    src.stop(t + 3);
    this.tone(v.out, t, 90, 32, 0.8, 0.885, 0, this.horn, 0.015); // (its overtones are what a small speaker plays)
  }
}
