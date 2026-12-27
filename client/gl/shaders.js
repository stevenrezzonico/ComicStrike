// GLSL sources. Material ids must match shared/materials.js (MAT).
//
// Comic rendering: every scene shader writes the G-buffer (client/gl/gbuffer.js) through
// GBUFFER's gbuffer(): flat albedo and how lit it is, the normal and an object id, linear
// depth and flags. INK_FS then draws the ink (lines on silhouettes, creases and object
// boundaries) at the G-buffer's resolution, and COMPOSITE_FS prints the frame to the
// canvas from both: the lines, a halftone dot screen for shade, the sky's dots, paper grain.

// Value noise, shared by the surfaces, the sky and the composite.
const NOISE = `
float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + 1.0), f.x), f.y);
}`;

// G-buffer flags (alpha of target 2), as GBUFFER_CONSTS declares them.
export const G_FLAGS = { FLAT: 1, SKY: 2, SCREEN: 4, VIEW: 8, CHAR: 16, MOVING: 32 };

export const GBUFFER_CONSTS = `
const float DEPTH_FAR = 16384.0; // linear depth range (units)
const float DEPTH_NEAR = 4.0;    // the near plane: the depth target holds DEPTH_NEAR / depth, 0..1
const uint G_FLAT = 1u;   // unshaded (lights, flames, flashes): no dots, a bolder line
const uint G_SKY = 2u;
const uint G_SCREEN = 4u; // see-through, printed as a dot screen: no ink against what lies behind
const uint G_VIEW = 8u;   // the first-person view: a bolder line, like a foreground figure
const uint G_CHAR = 16u;  // a character (player, hostage, their guns): far away, color over ink
const uint G_MOVING = 32u; // can move on the screen by itself (models, debris, lines, doors): TAA keeps no history there
const vec3 INK = vec3(0.09, 0.075, 0.06);`;

// Fragment outputs of every scene shader. The depth target is a half-float RG (1 / depth,
// read as it is by the print's dozen neighbor fetches); without half-float targets
// (DEPTH_PACKED, client/gl/gbuffer.js) 24 bits of an RGBA8, decoded at every fetch.
// (Tried and dropped: one RGBA16F target with depth, flags, id and an octahedral normal,
// a single fetch per neighbor: the 8-byte texels and the normal decode made the ink a
// third slower than the two 4-byte fetches on an Intel Iris Xe.)
const GBUFFER = `
layout(location = 0) out vec4 o_albedo; // rgb albedo, a: light 0..1
layout(location = 1) out vec4 o_normal; // normal * 0.5 + 0.5, a: object id / 255
#ifdef DEPTH_PACKED
layout(location = 2) out vec4 o_depth;  // rgb: linear depth / DEPTH_FAR in 24 bits, a: G_ flags / 255
#else
layout(location = 2) out vec2 o_depth;  // r: DEPTH_NEAR / linear depth, g: G_ flags
#endif
${GBUFFER_CONSTS}
void gbuffer(vec3 albedo, float light, vec3 n, uint id, float depth, uint flags) {
  o_albedo = vec4(albedo, light);
  o_normal = vec4(normalize(n) * 0.5 + 0.5, float(id) / 255.0);
#ifdef DEPTH_PACKED
  float x = floor(clamp(depth / DEPTH_FAR, 0.0, 1.0) * 16777215.0);
  float hi = floor(x / 65536.0);
  x -= hi * 65536.0;
  float mid = floor(x / 256.0);
  o_depth = vec4(hi, mid, x - mid * 256.0, float(flags)) / 255.0;
#else
  o_depth = vec2(DEPTH_NEAR / max(depth, 1.0), float(flags)); // (the first-person view comes nearer than the near plane)
#endif
}`;

export const WORLD_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec2 a_uv;
layout(location=2) in vec2 a_lm;
layout(location=3) in vec4 a_nrm;
layout(location=4) in vec4 a_col;
layout(location=5) in uvec4 a_mat;

uniform mat4 u_viewProj;
uniform uvec4 u_broken[2]; // 256-bit mask of broken breakable slots (a_mat.w)
uniform uint u_moverBase; // slots above it, through u_moverEnd, are doors and buttons (shared/doors.js)
uniform uint u_moverEnd; // (the killables' slots come after the movers' and stay where they are)
uniform vec4 u_movers[192]; // their 3x4 model -> world matrices, MAX_MOVERS x 3 rows
uniform vec2 u_jitter; // TAA's jitter in the view-projection, taken back out for the movers
uniform float u_time;

out vec3 v_pos;
out vec2 v_uv;
out vec2 v_lm;
out vec3 v_nrm;
out vec4 v_col;
out float v_w;
flat out uvec4 v_mat; // material, flags, seed, object id

void main() {
  uint slot = a_mat.w;
  uint word = u_broken[slot >> 7u][(slot >> 5u) & 3u];
  if (slot != 0u && (word & (1u << (slot & 31u))) != 0u) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // outside the clip volume: triangle dropped
    return;
  }
  vec3 pos = a_pos, nrm = a_nrm.xyz;
  bool mover = slot > u_moverBase && slot <= u_moverEnd;
  if (mover) {
    int m = int(slot - u_moverBase - 1u) * 3;
    vec4 p = vec4(a_pos, 1.0), r0 = u_movers[m], r1 = u_movers[m + 1], r2 = u_movers[m + 2];
    pos = vec3(dot(r0, p), dot(r1, p), dot(r2, p));
    nrm = vec3(dot(r0.xyz, nrm), dot(r1.xyz, nrm), dot(r2.xyz, nrm));
  }
  v_pos = pos;
  // Conveyor belts: the texture slides along s (a_nrm.w: SCROLL_UNIT 8ths of a tile a second).
  v_uv = vec2(a_uv.x - u_time * a_nrm.w * (127.0 / 8.0), a_uv.y);
  v_lm = a_lm;
  v_nrm = nrm;
  v_col = a_col;
  // Ids 1..127 by texture and entity: ink where the texture changes, not along the
  // BSP's splits of one surface.
  // (256 in the flags: a door or another mover, G_MOVING)
  v_mat = uvec4(a_mat.x, a_mat.y | (mover ? 256u : 0u), a_mat.z, (a_mat.z * 7u + slot * 13u) % 127u + 1u);
  gl_Position = u_viewProj * vec4(pos, 1.0);
  // G_MOVING keeps no TAA history, so a jittered mover's edges would crawl even at rest.
  if (mover) gl_Position.xy -= u_jitter * gl_Position.w;
  // Brush entity faces (FLAG_ENTITY) win over world faces in their plane, and nets,
  // fences (alpha-tested) and breakables / doors over other entities': mappers lay
  // func_walls, func_illusionaries and water flush on the world or each other, which
  // z-fought. ~25 steps of the 24-bit depth buffer a level, a constant in clip space (a
  // polygon offset within the one draw).
  if ((a_mat.y & 8u) != 0u) {
    float level = 1.0 + float(slot != 0u || (a_mat.y & 1u) != 0u);
    gl_Position.z -= 3e-6 * level * gl_Position.w;
  }
  v_w = gl_Position.w;
}`;

const SCREEN_AT = `
#define SCREEN_CELL max(u_dot * 0.6, 2.0) // its cell, in texels
// A see-through surface as a 15 degree dot screen covering 'cover' of the area.
float screenAt(vec2 frag, float cover, float size) {
  vec2 q = mat2(0.966, -0.259, 0.259, 0.966) * frag / size;
  if (cover > 0.5) return step(sqrt((1.0 - cover) / 3.14159), length(fract(q + 0.5) - 0.5));
  return step(length(fract(q) - 0.5), sqrt(cover / 3.14159));
}`;

export const WORLD_FS = `#version 300 es
precision highp float;
precision highp int;

in vec3 v_pos;
in vec2 v_uv;
in vec2 v_lm;
in vec3 v_nrm;
in vec4 v_col;
in float v_w;
flat in uvec4 v_mat;

uniform sampler2D u_lightmap;
uniform float u_time;
uniform float u_zoom; // 90 / fov: the ink fade follows the scope
uniform float u_dot;  // halftone cell (px): see-through surfaces use a finer screen
uniform float u_lightFull; // lifted map light that prints fully lit (no dots), per map
// The widest a pattern mark (brick, tile, plank, panel lines) may be, half of it in G-buffer
// texels: a share of the ink outlines' weight. Marks are sized in texture cells, so close up,
// or on a texture the mapper scaled up, they printed as bars 20-40 pixels wide.
uniform float u_mark;
// x: sun shadows' edges stepped crisp (r_crispshadows); y: wear marks on blank plaster walls
// (r_wallmarks).
uniform vec2 u_look;
// Flash lights (client/gl/flashes.js): xyz, radius; strength; how many are on.
uniform vec4 u_flash[4];
uniform float u_flashK[4];
uniform int u_flashN;

${GBUFFER}

// CUT drops the fragment. WORLD_SOLID_FS (the opaque bulk) defines SOLID: a shader that can
// discard keeps many GPUs from skipping hidden pixels before shading them, so that one has
// none (its faces never take the branches: alpha-tested and see-through faces draw apart).
#ifdef SOLID
#define CUT
#else
#define CUT discard
#endif

const uint FLAG_ALPHATEST = 1u;
const uint FLAG_FULLBRIGHT = 2u;

${NOISE}

// Distance to the nearest edge of the unit cell.
float edge(vec2 f) { return min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)); }

// Ink on the cell borders of b: half width w in cells per axis (0: none on that axis), at
// most u_mark texels, fw = fwidth(b). Lines thin out where cells get small on screen, so far
// walls stay calm.
float grid(vec2 b, vec2 w, vec2 fw) {
  w = min(w, u_mark * fw);
  vec2 d = abs(fract(b) - 0.5);
  vec2 l = smoothstep(0.5 - w - fw, 0.5 - w, d) * step(0.0001, w);
  return max(l.x, l.y) * (1.0 - smoothstep(0.1, 0.25, max(fw.x, fw.y)));
}

// Ink where v is within w of c, at most u_mark texels (fw = fwidth(v)).
float line(float v, float c, float w, float fw) {
  w = min(w, u_mark * fw);
  return 1.0 - smoothstep(w, w + fw, abs(v - c));
}

// A few short hatch strokes in some cells of a blank wall, as a comic artist marks plaster:
// three diagonal dashes about a random point of one cell in five, gone where they would crowd.
// None on ceilings and slopes, where the cells are lines, nor on doors, lifts and fans: the
// cells stand still in the world, so the strokes ran over a moving face.
float wallMarks(float seed, uint flags) {
  // In world units on the wall's plane, cells of 160: in texture cells, a texture the mapper
  // scaled up drew strokes across half the screen.
  vec3 n = normalize(v_nrm);
  vec2 c = vec2(dot(v_pos.xy, normalize(vec2(-n.y, n.x) + 1e-5)), v_pos.z) / 160.0, cell = floor(c);
  vec2 fw = fwidth(c);
  float h = h21(cell + seed * 3.1);
  if (h < 0.78 || abs(n.z) > 0.7 || (flags & 256u) != 0u) return 0.0;
  vec2 p = fract(c) - (0.3 + 0.4 * vec2(h21(cell + 7.0), h21(cell + 13.0)));
  vec2 q = vec2(p.x + p.y, p.y - p.x) * 0.7071;
  float sp = 0.07, k = floor(q.y / sp + 0.5);
  if (abs(k) > 1.0) return 0.0;
  float fq = max(fw.x, fw.y);
  float len = 0.14 - 0.035 * abs(k);
  float along = 1.0 - smoothstep(len - 0.02, len, abs(q.x + 0.03 * k));
  return line(q.y, k * sp, 0.005, fq) * along * (1.0 - smoothstep(0.016, 0.032, fq));
}

// The lightmap under the pixel with its sun shadows' edges crisp: where the four texels round
// it differ by a shadow's step (16 units a texel, filtered into a blur a texel wide), the light
// steps from the darkest to the brightest at the filter's half-way contour, about a pixel wide;
// gentle falloffs keep the filtered light.
vec3 crispLight(vec2 uv) {
  vec2 t = uv * vec2(textureSize(u_lightmap, 0)) - 0.5;
  vec3 lin = texture(u_lightmap, uv).rgb;
  // (derivatives before the branch) how much the light changes over a texel along the screen
  vec2 px = fwidth(t);
  float m = max(max(px.x, px.y), 1e-4);
  // (not close up: the GPU filters in 256 steps a texel, so there this change is 0 on most
  // pixels, and those taking the plain light drew thin rings on shaded floors)
  if (fwidth(dot(lin, vec3(0.3, 0.59, 0.11))) < 0.05 * m && m > 0.04) return lin;
  ivec2 a = ivec2(floor(t)), b = ivec2(ceil(t)); // (ceil: no gap texel past a face's block)
  vec3 c0 = texelFetch(u_lightmap, a, 0).rgb, c1 = texelFetch(u_lightmap, ivec2(b.x, a.y), 0).rgb;
  vec3 c2 = texelFetch(u_lightmap, ivec2(a.x, b.y), 0).rgb, c3 = texelFetch(u_lightmap, b, 0).rgb;
  vec4 l = vec4(dot(c0, vec3(0.3, 0.59, 0.11)), dot(c1, vec3(0.3, 0.59, 0.11)),
    dot(c2, vec3(0.3, 0.59, 0.11)), dot(c3, vec3(0.3, 0.59, 0.11)));
  float lo = min(min(l.x, l.y), min(l.z, l.w)), hi = max(max(l.x, l.y), max(l.z, l.w));
  if (hi - lo <= 0.2) return lin; // (less is a lamp's glow, or nothing)
  vec3 dim = l.x == lo ? c0 : l.y == lo ? c1 : l.z == lo ? c2 : c3;
  vec3 lit = l.x == hi ? c0 : l.y == hi ? c1 : l.z == hi ? c2 : c3;
  // The light and its change a pixel through a wider filter (four taps half a texel off: a
  // quadratic spline), whose half-way contour runs smoothly along a slanted shadow where the
  // plain filter's went round every step of its texels. (alpha: 0 in the gap round a face's block)
  vec2 o = 0.5 / vec2(textureSize(u_lightmap, 0));
  vec4 s0 = textureLod(u_lightmap, uv - o, 0.0), s1 = textureLod(u_lightmap, uv + vec2(o.x, -o.y), 0.0);
  vec4 s2 = textureLod(u_lightmap, uv + vec2(-o.x, o.y), 0.0), s3 = textureLod(u_lightmap, uv + o, 0.0);
  l = vec4(dot(s0.rgb, vec3(0.3, 0.59, 0.11)), dot(s1.rgb, vec3(0.3, 0.59, 0.11)),
    dot(s2.rgb, vec3(0.3, 0.59, 0.11)), dot(s3.rgb, vec3(0.3, 0.59, 0.11))) / max(vec4(s0.a, s1.a, s2.a, s3.a), 0.01);
  float mid = dot(l, vec4(0.25));
  float fl = 0.5 * (abs(l.y - l.x + l.w - l.z) * px.x + abs(l.z - l.x + l.w - l.y) * px.y);
  float k = smoothstep(0.2, 0.3, hi - lo) * smoothstep(0.05, 0.1, fl / m);
  float x = (mid - lo) / (hi - lo);
  float w = clamp(fl / (hi - lo), 0.01, 0.25);
  return mix(lin, mix(dim, lit, smoothstep(0.5 - w, 0.5 + w, x)), k);
}

${SCREEN_AT}
// A ladder: GoldSrc ladder textures put a rail at each side of the tile (our compiler fits
// one tile to a ladder's width), rungs every 16 units up the wall (world z, so every ladder
// texture climbs alike), holes between; the board's top and bottom are solid. Without
// rails, rungs stop short of the tile's sides (staples in a wall, bars of a gate).
vec3 ladder(bool rails, vec2 uv, vec2 fw, vec3 base, uint flags, inout float ink, inout float dark) {
  if (abs(normalize(v_nrm).z) > 0.7) return base;
  float u = fract(uv.x), fu = fw.x;
  float r = fract(v_pos.z / 16.0), fr = fwidth(v_pos.z) / 16.0;
  float side = min(u, 1.0 - u); // to the tile's edge
  float railW = rails ? 0.12 : 0.0, rungW = 0.13, rung = abs(r - 0.5);
  bool onRail = side < railW;
  bool onRung = rung < rungW && (rails || side > 0.12);
  if (!onRail && !onRung) {
    if ((flags & FLAG_ALPHATEST) != 0u) CUT;
    dark = 0.6;
    return base * 0.4;
  }
  // Inked edges (each bar outlined; the rails pass over the rungs), shade under each rung.
  float railInk = rails ? line(side, railW, 0.03, fu) : 0.0;
  float rungInk = onRail ? 0.0 : line(rung, rungW, 0.03, fr);
  ink = max(railInk, rungInk) * (1.0 - smoothstep(0.15, 0.3, max(fu, fr)));
  if (!onRail && r < 0.5 - rungW * 0.3) dark = 0.35;
  return onRail ? base : base * 0.9;
}

// Comic background art: a flat color with a few ink marks per class (some bricks outlined,
// plank seams, tile grout), 'dark' taking light away from a few parts. (Weathering blotches on
// floors, dropped: beside the sun's shadows they read as shadows of nothing.)
vec3 surface(uint mat, vec2 uv, vec2 fw, vec3 base, float seed, uint flags, inout float ink, inout float dark) {
  vec2 s = uv + seed * 7.13;
  float fwm = max(fw.x, fw.y);
  if (mat == 0u) { // PLASTER
    if (u_look.y > 0.0) ink = wallMarks(seed, flags);
    return base;
  } else if (mat == 1u) { // CONCRETE
    ink = grid(uv, vec2(0.008), fw) * step(0.55, h21(floor(uv) + seed));
    return base;
  } else if (mat == 2u) { // BRICK: only some bricks drawn
    vec2 b = uv * vec2(2.0, 4.0);
    b.x += 0.5 * mod(floor(b.y), 2.0);
    float show = step(0.62, vnoise(floor(b) * 0.45 + seed * 5.0));
    ink = show * grid(b, vec2(0.035, 0.07), fw * vec2(2.0, 4.0));
    if (show > 0.5 && h21(floor(b) + seed) > 0.72) dark = 0.3;
    return base;
  } else if (mat == 3u) { // STONE
    vec2 b = uv * vec2(2.0, 3.0);
    b.x += h21(vec2(floor(b.y), seed));
    float show = step(0.5, vnoise(floor(b) * 0.5 + seed * 3.0));
    ink = show * grid(b, vec2(0.04), fw * vec2(2.0, 3.0));
    if (h21(floor(b) + seed + 0.5) > 0.75) dark = 0.3;
    return base * (0.94 + 0.12 * h21(floor(b) + seed));
  } else if (mat == 4u) { // GROUND
    if (u_look.y > 0.0) ink = wallMarks(seed, flags); // (sandstone walls: de_dust2's)
    return base;
  } else if (mat == 5u) { // FOLIAGE
    float n = vnoise(s * 6.0);
    if ((flags & FLAG_ALPHATEST) != 0u && n < 0.42) CUT;
    if (vnoise(s * 14.0) < 0.3) dark = 0.3;
    return base * (0.9 + 0.3 * step(0.7, n));
  } else if (mat == 6u) { // WOOD: plank seams
    float p = uv.y * 4.0;
    ink = grid(vec2(0.5, p), vec2(0.0, 0.04), vec2(0.0, fw.y * 4.0));
    return base * (0.92 + 0.14 * h21(vec2(floor(p), seed)));
  } else if (mat == 7u) { // CRATE: frame, brace, planks
    vec2 f = fract(uv);
    float e = edge(f);
    float frame = step(e, 0.1);
    ink = max(line(e, 0.1, 0.008, fwm), grid(uv, vec2(0.012), fw));
    if (frame < 0.5) {
      ink = max(ink, line(abs(f.x - f.y), 0.035, 0.006, fwm)); // the diagonal brace's two edges
      ink = max(ink, 0.6 * grid(vec2(0.5, f.y * 4.0), vec2(0.0, 0.02), vec2(0.0, fw.y * 4.0)));
    }
    return base * (frame > 0.5 ? 0.82 : 1.0);
  } else if (mat == 8u) { // METAL: panel seams
    ink = grid(uv * vec2(1.0, 2.0), vec2(0.012), fw * vec2(1.0, 2.0));
    return base;
  } else if (mat == 9u) { // GRATE
    vec2 g = fract(uv * 8.0);
    bool bar = min(g.x, g.y) < 0.28;
    bool holes = (flags & FLAG_ALPHATEST) != 0u;
    if (!bar && holes) CUT;
    // (an opaque one is a railing painted on a wall, cs_office's garage parapets: holes as
    // dark as a cut-out's printed a grid of black windows)
    if (!bar) dark = holes ? 0.6 : 0.2;
    return base * (bar ? 1.0 : holes ? 0.4 : 0.8);
  } else if (mat == 10u) { // WINDOW: dark pane, frame, two glints
    if (v_col.a < 0.999) { // a pane to see through: a clear tint and a few short glints
      vec2 q = fract(uv);
      float s = q.x + q.y - 1.0;
      bool glint = abs(q.x - q.y) < 0.4 && (abs(s) < 0.03 || abs(s - 0.09) < 0.012);
      return glint ? vec3(0.8, 0.87, 0.92) : vec3(0.22, 0.3, 0.37);
    }
    vec2 g = fract(uv * 2.0);
    float e = edge(g);
    if (e < 0.07) return base * 1.1;
    ink = line(e, 0.07, 0.01, fwm * 2.0);
    float d = g.x + g.y;
    if (abs(d - 0.9) < 0.07 || abs(d - 1.12) < 0.03) return vec3(0.86, 0.9, 0.94);
    return vec3(0.2, 0.22, 0.28);
  } else if (mat == 11u) { // WATER: drifting brush strokes, pale glints and a few darker ones
    float a = vnoise(v_pos.xy * vec2(0.011, 0.016) + u_time * vec2(0.12, 0.08)) * 4.0;
    float b = vnoise(v_pos.yx * 0.021 - u_time * 0.13), fa = fwidth(a), d = abs(fract(a) - 0.5);
    // Pieces of a's contours: as wide as b is over (glints) or under (dark strokes) its middle.
    vec2 w = 0.09 * clamp(vec2(b - 0.57, 0.36 - b) * 4.0, 0.0, 1.0);
    vec2 k = (1.0 - smoothstep(w, w + fa, vec2(d))) * step(0.005, w) * (1.0 - smoothstep(0.2, 0.5, fa));
    dark = -1.0; // printed light: lightmaps under water are dark
    // (by color: the shader is not told the liquid) slime keeps its green, lava glows
    bool lava = base.r > 0.5 && base.b < 0.6 * base.r, slime = base.g > 1.5 * max(base.r, base.b);
    base = lava ? vec3(0.96, 0.4, 0.07) : slime ? base * 1.25 : mix(base, vec3(0.55, 0.78, 0.84), 0.45);
    base = mix(base, base * 0.78, k.y);
    return mix(base, lava ? vec3(1.0, 0.86, 0.3) : slime ? vec3(0.8, 0.95, 0.5) : vec3(0.9, 0.97, 0.97), k.x);
  } else if (mat == 12u) { // TILE: grout
    vec2 b = uv * 4.0;
    ink = grid(b, vec2(0.03), fw * 4.0);
    return base * (0.94 + 0.08 * mod(floor(b.x) + floor(b.y), 2.0));
  } else if (mat == 13u) { // FABRIC: hem (not on carpets: a black frame round every tile)
    if (abs(v_nrm.z) < 0.7) ink = line(edge(fract(uv)), 0.08, 0.008, fwm);
    return base;
  } else if (mat == 14u) { // LIGHT
    return min(base * 1.15, vec3(1.0));
  } else if (mat == 15u) { // DOOR: two inset panels
    vec2 f = fract(uv);
    vec2 p = vec2(f.x, fract(f.y * 2.0));
    ink = max(line(edge(p), 0.14, 0.01, fwm * 2.0), grid(uv, vec2(0.01), fw));
    if (edge(p) > 0.14 && p.y < 0.3) dark = 0.3;
    return base;
  } else if (mat == 16u) { // DECAL (signs, posters, pictures, books): a frame round a panel
    // with a heading and a few lines of print, in the texture's own tones (blocks of random
    // colors read as a test card)
    vec2 f = fract(uv);
    float e = edge(f);
    ink = line(e, 0.06, 0.01, fwm);
    if (e < 0.06) return base * 0.6;
    vec3 panel = mix(base, vec3(0.94, 0.92, 0.86), 0.3);
    float row = floor(f.y * 8.0), r = fract(f.y * 8.0);
    bool head = row == 1.0;
    float len = head ? 0.7 : 0.3 + 0.5 * h21(vec2(row, seed));
    bool bar = (head || (row >= 3.0 && row <= 6.0)) && r > (head ? 0.15 : 0.35) && r < 0.85 && f.x > 0.15 &&
      f.x < 0.15 + len;
    // (the print fades into the panel where a row gets under ~2 pixels: it would shimmer)
    return bar ? mix(base * 0.5, panel, smoothstep(0.03, 0.07, fwm)) : panel;
  } else if (mat == 17u) { // TECH: panel lines and lit cells
    vec2 c = floor(uv * 6.0);
    ink = grid(uv * 2.0, vec2(0.015), fw * 2.0);
    float on = step(0.72, h21(c + seed + floor(u_time * 1.5 * h21(c)))) * step(0.15, edge(fract(uv * 6.0)));
    vec3 led = mix(vec3(0.25, 0.86, 0.35), vec3(0.95, 0.63, 0.16), h21(c + 9.0));
    return mix(base, led, on);
  } else if (mat == 19u) { // LADDER: two side rails and rungs
    return ladder(true, uv, fw, base, flags, ink, dark);
  } else if (mat == 20u) { // RUNGS: rungs alone
    return ladder(false, uv, fw, base, flags, ink, dark);
  } else if (mat == 18u) { // ROOF: shingle rows, shadowed under each row
    float p = uv.y * 6.0;
    ink = grid(vec2(0.5, p), vec2(0.0, 0.05), vec2(0.0, fw.y * 6.0));
    if (fract(p) < 0.3) dark = 0.3;
    return base;
  }
  return base; // SNOW
}

void main() {
  uint mat = v_mat.x, flags = v_mat.y;
  float seed = float(v_mat.z) / 255.0;
  float ink = 0.0, dark = 0.0;
  vec3 albedo = surface(mat, v_uv, fwidth(v_uv), v_col.rgb, seed, flags, ink, dark);
  // Printed colors: lighter and a little more saturated than the originals' averages.
  albedo = pow(albedo, vec3(0.8));
  albedo = clamp(mix(vec3(dot(albedo, vec3(0.3, 0.59, 0.11))), albedo, 1.25), 0.0, 1.0);

  uint g = 0u;
  float light = 1.0;
  if ((flags & FLAG_FULLBRIGHT) != 0u) {
    g = G_FLAT;
  } else {
    // GoldSrc lightmaps are stored dark; lift them roughly like lightgamma/brightness.
    // Colored light tints the albedo; how bright it is becomes the dot screen.
    vec3 lm = pow(u_look.x > 0.0 ? crispLight(v_lm) : texture(u_lightmap, v_lm).rgb, vec3(0.6)) * 1.45;
    float lum = dot(lm, vec3(0.3, 0.59, 0.11));
    albedo = clamp(albedo * mix(vec3(1.0), clamp(lm / max(lum, 0.05), 0.0, 2.0), 0.5), 0.0, 1.0);
    light = dark < 0.0 ? 0.8 : pow(clamp(lum / u_lightFull, 0.0, 1.0), 0.8) * (1.0 - dark);
    // Muzzle flashes and explosions: the light rises toward full (the dots there thin out
    // and go), most on faces turned to the flash, with a warm cast.
    float glow = 0.0;
    for (int i = 0; i < u_flashN; i++) {
      vec3 d = u_flash[i].xyz - v_pos;
      float f = smoothstep(0.0, 1.0, 1.0 - length(d) / u_flash[i].w);
      glow += u_flashK[i] * f * (0.6 + 0.4 * max(0.0, dot(normalize(v_nrm), normalize(d))));
    }
    glow = min(glow, 1.0);
    light = mix(light, 1.0, glow);
    albedo = mix(albedo, min(albedo * vec3(1.18, 1.06, 0.82), vec3(1.0)), 0.6 * glow);
  }
  ink *= 1.0 - smoothstep(720.0 * u_zoom, 1600.0 * u_zoom, v_w);
  albedo = mix(albedo, INK, ink);
  light = mix(light, 1.0, ink);

  if (v_col.a < 0.999) { // glass, water: a dot screen over what lies behind
    if (screenAt(gl_FragCoord.xy, v_col.a, SCREEN_CELL) < 0.5) CUT;
    g |= G_SCREEN;
  }
  if ((flags & 256u) != 0u) g |= G_MOVING;
  // (a map's water has a face up and one down in one place: with their own normals the ink drew
  // a crease wherever the depth took one next to the other, patches of dark hatching)
  gbuffer(albedo, light, mat == 11u ? abs(v_nrm) : v_nrm, v_mat.w, v_w, g);
}`;

// The opaque bulk of the world: WORLD_FS without a discard (see CUT).
export const WORLD_SOLID_FS = WORLD_FS.replace('#version 300 es\n', '#version 300 es\n#define SOLID\n');

// See-through faces in two passes (Renderer.render): the depth, of the whole faces or of the
// dots they print, then WORLD_FS on the nearest one. All with GLASS_VS: the same depths to
// the bit.
export const GLASS_VS = WORLD_VS.replace('#version 300 es\n', '#version 300 es\ninvariant gl_Position;\n');
export const GLASS_DEPTH_FS = `#version 300 es
precision mediump float;
void main() {}`;
export const GLASS_DOTS_FS = `#version 300 es
precision highp float;
in vec4 v_col;
uniform float u_dot;
${SCREEN_AT}
void main() {
  if (screenAt(gl_FragCoord.xy, v_col.a, SCREEN_CELL) < 0.5) discard;
}`;

// Sky. Two vertex shaders feed one fragment shader with a world-space view ray:
// SKY_MESH_VS draws the map's sky brushes (writing depth, so they hide what lies
// behind them, as in GoldSrc); SKY_FILL_VS is a fullscreen triangle on the far plane
// that fills any pixel nothing else covered.
export const SKY_MESH_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
uniform mat4 u_viewProj;
uniform vec3 u_eye;
out vec3 v_dir;
void main() {
  v_dir = a_pos - u_eye;
  gl_Position = u_viewProj * vec4(a_pos, 1.0);
}`;

export const SKY_FILL_VS = `#version 300 es
uniform mat4 u_invViewProj;
uniform vec3 u_eye;
out vec3 v_dir;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  // Far-plane points share one w, so this ray is affine in screen space and
  // interpolates exactly across the triangle.
  vec4 far = u_invViewProj * vec4(p, 1.0, 1.0);
  v_dir = far.xyz / far.w - u_eye;
  gl_Position = vec4(p, 0.99999, 1.0); // just inside the far plane: fills only empty pixels
}`;

// A pale sky the composite screens with blue dots, thicker toward the zenith, and white
// clouds (their own id, so they get an ink outline) with a flat shaded underside: cumulus
// drawn into a texture at load (cloudMap in client/gl/renderer.js), one fetch a pixel. In
// front of them the map's sun as a comic one (a disc with a ring of spikes, its own id so it
// is outlined) where its light_environment puts it, and a far silhouette round the horizon,
// two rows deep, by the map's kind (BACKDROPS in client/gl/renderer.js: dunes, a city's
// skyline, mountains), printed like a hazy wall with its own outline.
export const SKY_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 v_dir;
uniform vec3 u_horizon;
uniform float u_time;
uniform sampler2D u_clouds;
uniform vec3 u_sun;       // toward the sun (0: none)
uniform vec4 u_backdrop;  // rgb its color, a its kind (0 none, 1 dunes, 2 skyline, 3 mountains)
${GBUFFER}
const float PI = 3.14159265;
float hashB(float n) { return fract(sin(n * 127.1) * 43758.5453); }
// The silhouette's top at azimuth a (radians), in degrees over the horizon.
float backdropTop(float a, float kind) {
  if (kind < 1.5) return 1.4 + 1.3 * (0.5 + 0.5 * sin(a * 3.0 + 1.0)) + 0.4 - 0.4 * cos(a * 14.0 + 4.0);
  if (kind < 2.5) { // blocks of towers, a few taller, some with a pitched roof or a mast
    float x = a * 72.0 / (2.0 * PI), n = floor(x), h = hashB(mod(n, 72.0)), m = abs(x - n - 0.5);
    float roof = h < 0.35 ? 1.6 * (0.5 - m) : h > 0.88 && m < 0.025 ? 1.3 : 0.0;
    return 1.0 + 3.2 * h * h + roof;
  }
  return 1.0 + 3.6 * pow(abs(sin(a * 2.0 + 0.5)), 0.7) + 1.6 * pow(abs(sin(a * 5.0 + 1.3)), 0.9) +
    0.6 * abs(sin(a * 13.0 + 0.2));
}

void main() {
  vec3 dir = normalize(v_dir);
  float elev = degrees(asin(clamp(dir.z, -1.0, 1.0))), az = atan(dir.y, dir.x);
  if (u_backdrop.a > 0.5 && elev < 12.0) { // and a paler, taller row behind it
    bool near = elev < backdropTop(az, u_backdrop.a);
    if (near || elev < 0.6 + 1.4 * backdropTop(az + 2.0, u_backdrop.a)) {
      gbuffer(near ? u_backdrop.rgb : mix(u_backdrop.rgb, vec3(0.86, 0.88, 0.87), 0.5), 0.82, vec3(0.0, 0.0, 1.0),
        near ? 4u : 5u, DEPTH_FAR, 0u);
      return;
    }
  }
  // Clouds by azimuth and Mercator height: upright, whole at the horizon, none overhead (a
  // circle of the sky there is a line of the map). They drift round, a degree in 10 s.
  vec2 n = texture(u_clouds, vec2(az + u_time * 0.0017, 2.0 * atanh(clamp(dir.z, 0.0, 0.9))) / PI).rg;
  bool cloud = n.r > 0.5 && dir.z > 0.02 && dir.z < 0.9;
  float dark = cloud ? (n.g > 0.5 ? 0.0 : 0.36) : clamp(0.06 + dir.z * 0.55, 0.03, 0.42);
  // The sun: a disc 3.5 degrees round with twelve spikes out to 6.5, in front of the clouds.
  float c = dot(dir, u_sun);
  if (c > 0.99) {
    vec3 side = normalize(cross(u_sun, abs(u_sun.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 up = cross(u_sun, side);
    float ang = atan(dot(dir, up), dot(dir, side)), off = degrees(acos(min(c, 1.0)));
    float spike = 1.0 - abs(fract(ang * 6.0 / PI) - 0.5) * 2.0; // 0..1 twelve times round
    if (off < 3.5 + 3.0 * spike * spike) {
      gbuffer(off < 3.5 ? vec3(1.0, 0.9, 0.45) : vec3(1.0, 0.78, 0.3), 1.0, vec3(0.0, 0.0, 1.0), 3u, DEPTH_FAR, G_SKY | G_FLAT);
      return;
    }
  }
  gbuffer(cloud ? vec3(0.98, 0.97, 0.93) : u_horizon, 1.0 - dark, vec3(0.0, 0.0, 1.0), cloud ? 1u : 0u,
    DEPTH_FAR, G_SKY);
}`;

// Contact shadows (client/gl/shadows.js): a disc lying on the floor under each character
// takes light away (the albedo target's alpha only, multiplied down), so the print shows it
// as shade dots like any shadow; no ink, no other target touched.
export const SHADOW_VS = `#version 300 es
layout(location=0) in vec4 a_disc; // x, y, floor height, radius (per instance)
layout(location=1) in float a_dark; // share of the light taken at its middle
uniform mat4 u_viewProj;
out vec2 v_q;
out float v_dark;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v_q = q;
  v_dark = a_dark;
  gl_Position = u_viewProj * vec4(a_disc.xy + q * a_disc.w, a_disc.z + 1.0, 1.0);
}`;

export const SHADOW_FS = `#version 300 es
precision mediump float;
in vec2 v_q;
in float v_dark;
layout(location = 0) out vec4 o_albedo;
void main() {
  // A firm edge, slightly soft: it reads as a shape, printed in dots.
  o_albedo = vec4(0.0, 0.0, 0.0, v_dark * (1.0 - smoothstep(0.75, 1.0, length(v_q))));
}`;

// Bullet holes: world-space quads, an ink star written into the albedo only (decals.js).
export const DECAL_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_uvs; // uv in [-1, 1], seed
uniform mat4 u_viewProj;
out vec3 v_uvs;
void main() {
  v_uvs = a_uvs;
  gl_Position = u_viewProj * vec4(a_pos, 1.0);
}`;

export const DECAL_FS = `#version 300 es
precision mediump float;
in vec3 v_uvs;
layout(location = 0) out vec4 o_color;
void main() {
  float r = length(v_uvs.xy);
  float a = atan(v_uvs.y, v_uvs.x);
  if (v_uvs.z >= 1.0) { // a scorch mark (Decals.add): a ragged round burn, darker in the middle
    float s = v_uvs.z * 40.0;
    float edge = 0.74 + 0.07 * sin(a * 3.0 + s) + 0.06 * sin(a * 7.0 - s * 1.7) + 0.09 * abs(sin(a * 11.0 + s * 0.6));
    if (r > edge) discard;
    o_color = vec4(r > edge * 0.68 ? vec3(0.38, 0.29, 0.2) : vec3(0.22, 0.17, 0.13), 1.0);
    return;
  }
  float spike = pow(abs(sin(a * 3.0 + v_uvs.z * 40.0)), 6.0);
  if (r > 0.38 + 0.55 * spike) discard;
  o_color = vec4(0.09, 0.075, 0.06, 1.0);
}`;

// Breakable debris and hit boxes: one unit cube, instanced (position, scale, euler
// rotation, color).
export const DEBRIS_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_nrm;
layout(location=2) in vec3 i_pos;
layout(location=3) in vec3 i_scale;
layout(location=4) in vec3 i_rot;
layout(location=5) in vec3 i_col;
uniform mat4 u_viewProj;
out vec3 v_col;
out vec3 v_nrm;
out float v_w;
flat out uint v_id;
void main() {
  vec3 c = cos(i_rot), s = sin(i_rot);
  mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, c.x, s.x, 0.0, -s.x, c.x);
  mat3 ry = mat3(c.y, 0.0, -s.y, 0.0, 1.0, 0.0, s.y, 0.0, c.y);
  mat3 rz = mat3(c.z, s.z, 0.0, -s.z, c.z, 0.0, 0.0, 0.0, 1.0);
  mat3 r = rz * ry * rx;
  v_col = i_col;
  v_nrm = r * a_nrm;
  v_id = 128u + uint(gl_InstanceID % 127);
  gl_Position = u_viewProj * vec4(i_pos + r * (a_pos * i_scale), 1.0);
  v_w = gl_Position.w;
}`;

export const DEBRIS_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 v_col;
in vec3 v_nrm;
in float v_w;
flat in uint v_id;
${GBUFFER}
void main() {
  vec3 n = normalize(v_nrm);
  float d = dot(n, normalize(vec3(0.35, 0.25, 0.9)));
  gbuffer(v_col, d > 0.2 ? 1.0 : d > -0.3 ? 0.6 : 0.35, n, v_id, v_w, G_MOVING);
}`;

// Thin lines (client/gl/practice.js: grenade arcs, landing rings; client/gl/tracers.js): a
// segment an instance, a quad u_width canvas pixels wide around it with square ends, made
// in screen space (the part behind the eye clipped off); TRAIL_FS prints it.
export const TRAIL_VS = `#version 300 es
layout(location=0) in vec3 a_a;
layout(location=1) in vec3 a_b;
layout(location=2) in vec3 a_col;
uniform mat4 u_viewProj;
uniform vec2 u_screen; // canvas pixels
uniform float u_width; // canvas pixels
out vec3 v_col;
out float v_w;
out float v_across; // -1..1 across the quad (TRAIL_FS's rim)
void main() {
  vec4 ca = u_viewProj * vec4(a_a, 1.0), cb = u_viewProj * vec4(a_b, 1.0);
  v_col = a_col;
  v_w = 1.0;
  v_across = (gl_VertexID & 2) == 0 ? -1.0 : 1.0;
  if (ca.w < 1.0 && cb.w < 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (ca.w < 1.0) ca = mix(ca, cb, (1.0 - ca.w) / (cb.w - ca.w));
  if (cb.w < 1.0) cb = mix(cb, ca, (1.0 - cb.w) / (ca.w - cb.w));
  vec2 half_ = 0.5 * u_screen;
  vec2 d = cb.xy / cb.w * half_ - ca.xy / ca.w * half_;
  float len = length(d);
  vec2 dir = len > 1e-3 ? d / len : vec2(1.0, 0.0), n = vec2(-dir.y, dir.x);
  bool end = (gl_VertexID & 1) == 1;
  float side = (gl_VertexID & 2) == 0 ? -1.0 : 1.0;
  vec4 c = end ? cb : ca;
  c.xy += (n * side + dir * (end ? 1.0 : -1.0)) * (0.5 * u_width) / half_ * c.w;
  gl_Position = c;
  v_w = c.w;
}`;


// TRAIL_VS's quad, flat in its color with a thin ink rim of its own, flagged see-through
// (G_SCREEN) so the ink pass draws no line round it (its 2-3 px a side made a thin line a
// thick black bar: tracers, grenade arcs).
export const TRAIL_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 v_col;
in float v_w;
in float v_across;
uniform float u_width; // canvas pixels
uniform float u_rim;   // canvas pixels
${GBUFFER}
void main() {
  float side = (1.0 - abs(v_across)) * 0.5 * u_width; // pixels to the quad's edge
  gbuffer(side < u_rim ? INK : v_col, 1.0, vec3(0.0, 0.0, 1.0), 125u, v_w, G_FLAT | G_SCREEN | G_MOVING);
}`;

// Crosshair: four arms and a dot generated from gl_VertexID (6 vertices each), in
// pixels. u_parts bits: 0 right, 1 left, 2 bottom, 3 top arm, 4 dot.
export const CROSSHAIR_VS = `#version 300 es
uniform vec2 u_screen;
uniform float u_gap;
uniform float u_len;
uniform float u_thick;
uniform int u_parts;
void main() {
  int part = gl_VertexID / 6;
  int k = gl_VertexID % 6;
  if ((u_parts & (1 << part)) == 0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 c = vec2(k == 1 || k == 4 || k == 5 ? 1.0 : 0.0, k == 2 || k == 3 || k == 5 ? 1.0 : 0.0);
  vec2 lo, hi;
  float h0 = -floor(u_thick * 0.5), h1 = h0 + u_thick; // whole pixels around the center
  if (part == 0) { lo = vec2(u_gap, h0); hi = vec2(u_gap + u_len, h1); }
  else if (part == 1) { lo = vec2(-u_gap - u_len, h0); hi = vec2(-u_gap, h1); }
  else if (part == 2) { lo = vec2(h0, -u_gap - u_len); hi = vec2(h1, -u_gap); }
  else if (part == 3) { lo = vec2(h0, u_gap); hi = vec2(h1, u_gap + u_len); }
  else { lo = vec2(h0); hi = vec2(h1); }
  vec2 px = floor(u_screen * 0.5) + mix(lo, hi, c);
  gl_Position = vec4(px / u_screen * 2.0 - 1.0, 0.0, 1.0);
}`;

export const CROSSHAIR_FS = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 o_color;
void main() {
  o_color = u_color;
}`;

// Skinned models (client/gl/skinned.js): every vertex follows one bone or a blend of two
// (elbows, knees, the spine bend smoothly). Two flat tones
// split by a crisp terminator, times the map's light at the model (never below
// MODEL_FLOOR: characters stay readable in dark corners), a pale rim along the shadow
// side's outline, and per finish (vertex alpha, FINISH in client/gl/meshkit.js) a shine
// streak on metal and polymer, grain strokes on wood, a woven check on patterned cloth. Ids differ per draw and per
// color, so the ink outlines every part of a model (jacket, trousers, gloves).
export const SKINNED_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_nrm;
layout(location=2) in uint a_bone;
layout(location=3) in vec4 a_col; // rgb, finish / 255
layout(location=4) in uvec4 a_blend; // second bone, its weight (0..255), the pattern coordinate
uniform mat4 u_viewProj;
uniform mat4 u_bones[24]; // bone -> world (the model matrix folded in, client/gl/skinned.js)
uniform uint u_id;
uniform float u_emissive; // 1: a glow (a flame's nested colors are one object: no line between them)
out vec3 v_nrm;
out vec3 v_col;
out vec3 v_pos; // world
out vec3 v_obj; // model space (grain)
out float v_w;
out float v_t; // the pattern coordinate (a fade's place along the gun)
flat out uint v_id;
flat out uint v_fin;
void main() {
  v_t = float(a_blend.z) / 255.0;
  // Linear blend skinning between two bones (one when the weight is 0).
  float bw = float(a_blend.y) / 255.0;
  mat4 m = u_bones[a_bone] * (1.0 - bw) + u_bones[a_blend.x] * bw;
  v_nrm = mat3(m) * a_nrm;
  v_col = a_col.rgb;
  v_fin = uint(a_col.a * 255.0 + 0.5);
  v_obj = a_pos;
  // The ink id: the draw's, mixed with the vertex color so every part of a model gets
  // its outline; an emissive draw is one object whatever its colors.
  uvec3 c = u_emissive > 0.5 ? uvec3(0u) : uvec3(a_col.rgb * 255.0 + 0.5);
  v_id = (u_id * 37u + c.r * 7u + c.g * 13u + c.b * 29u) % 127u + 128u;
  vec4 w = m * vec4(a_pos, 1.0);
  v_pos = w.xyz;
  gl_Position = u_viewProj * w;
  v_w = gl_Position.w;
}`;

export const SKINNED_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 v_nrm;
in vec3 v_col;
in vec3 v_pos;
in vec3 v_obj;
in float v_w;
in float v_t;
flat in uint v_id;
flat in uint v_fin;
uniform vec3 u_light; // map light at the model, lifted like the world's
uniform vec3 u_lightDir;
uniform vec3 u_eye;   // camera position in the draw's space
uniform float u_emissive; // 1: unlit glow (muzzle flash, LEDs, flames)
uniform float u_white;    // 0..1 toward white (spawn protection's pulse)
uniform float u_lightFull; // lifted light that prints fully lit (per map, Renderer.loadMap)
uniform uint u_flags;      // G_ flags for every pixel of the draw (G_VIEW: first person)
const float MODEL_FLOOR = 0.55; // models print at least this lit
const uint FIN_METAL = 2u, FIN_POLYMER = 3u, FIN_WOOD = 4u, FIN_PATTERN = 5u;
const uint FIN_CAMO = 6u, FIN_STRIPES = 7u, FIN_HEX = 8u, FIN_FADE = 9u, FIN_SMOKE = 10u, FIN_PUFF = 11u;
${NOISE}
${GBUFFER}
// Hex grid (q in cells): the distance from the cell's middle (0.5 at its edge) and a hash
// of the cell.
vec2 hexCell(vec2 q) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 c = floor(vec4(q, q - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(q - c.xy * s, q - (c.zw + 0.5) * s);
  vec4 r = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, c.xy) : vec4(h.zw, c.zw + 0.5);
  vec2 a = abs(r.xy);
  return vec2(max(dot(a, s * 0.5), a.x), h21(r.zw));
}
// The gun finishes (client/models/looks.js) over the painted color, in model space
// (inches), with hard comic edges; each fades to the paint alone where it would crowd
// closer than a few pixels (a gun far away).
vec3 gunFinish(vec3 c, uint fin, vec3 p, float t) {
  if (fin == FIN_FADE) {
    // Gold at the stock to pink to violet at the muzzle, the painted part's own lightness kept.
    float k = dot(c, vec3(0.3, 0.59, 0.11)) / 0.62;
    vec3 g = t < 0.5 ? mix(vec3(0.98, 0.8, 0.3), vec3(0.93, 0.45, 0.72), t * 2.0)
      : mix(vec3(0.93, 0.45, 0.72), vec3(0.5, 0.42, 0.88), t * 2.0 - 1.0);
    return clamp(g * k, 0.0, 1.0);
  }
  if (fin == FIN_HEX) {
    vec2 q = vec2(p.x + p.y * 0.5, p.z - p.y * 0.5) / 0.9;
    vec2 h = hexCell(q);
    float fw = max(fwidth(h.x), 1e-4), crowd = 1.0 - smoothstep(0.12, 0.3, length(fwidth(q)));
    float line = smoothstep(0.42 - fw, 0.42 + fw, h.x);
    vec3 cell = c * (h.y < 0.33 ? 1.18 : h.y < 0.66 ? 1.0 : 0.88);
    return mix(c, mix(cell, c * 0.35, line), crowd);
  }
  vec2 q = vec2(p.x + p.y * 0.6, p.z - p.y * 0.4);
  float crowd = 1.0 - smoothstep(0.35, 0.9, length(fwidth(q)));
  if (fin == FIN_CAMO) {
    // Two layers of blotches: dark over light over the paint.
    q *= 0.3;
    float n = vnoise(q) * 0.65 + vnoise(q * 2.3 + 7.1) * 0.35;
    float m = vnoise(q * 1.1 + 31.7) * 0.65 + vnoise(q * 2.7 + 3.3) * 0.35;
    float fn = max(fwidth(n), 1e-4), fm = max(fwidth(m), 1e-4);
    float dark = smoothstep(0.57 - fn, 0.57 + fn, n);
    float light = smoothstep(0.6 - fm, 0.6 + fm, m) * (1.0 - dark);
    return mix(c, c * (1.0 - 0.5 * dark) + light * (vec3(1.0) - c) * 0.35, crowd);
  }
  // FIN_STRIPES: wavy tiger stripes across the gun, each its own width.
  float d = (q.x * 0.5 + q.y * 0.35 + 0.8 * sin(q.y * 0.9 + q.x * 0.22) + 0.7 * vnoise(q * 0.35)) / 2.2;
  float w = 0.16 + 0.14 * h21(vec2(floor(d), 3.7));
  float s = abs(fract(d) - 0.5) * 2.0, fw = max(fwidth(d) * 2.0, 1e-4);
  float stripe = 1.0 - smoothstep(w - fw, w + fw, s);
  return mix(c, c * 0.2, stripe * crowd);
}
// A row of n smoke puffs round a cloud at elevation at (radians): where a direction (turn
// and elevation e, radians) lies in its puff, in radii from the puff's middle. Waves, whole
// ones round the cloud, make the puffs uneven.
vec2 puffAt(float turn, float e, float n, float phase, float at) {
  float f = fract(turn * n / 6.2831853 + phase + 0.3 * sin(turn * 4.0 + phase * 9.0)) - 0.5;
  float w = 6.2831853 * cos(at) / n;
  return vec2(f, 0.75 * (e - at - 0.1 * sin(turn * 3.0 + phase * 20.0)) / w) * 1.7;
}
// In it, or under it (the row above lies behind).
bool inPuff(vec2 p) { return p.y < sqrt(1.0 - p.x * p.x); }
void main() {
  vec3 n = normalize(v_nrm);
  if (u_emissive > 0.5) {
    gbuffer(min(v_col * 1.25, vec3(1.0)), 1.0, n, v_id, v_w, G_FLAT | G_MOVING | u_flags);
    return;
  }
  if (!gl_FrontFacing) n = -n;
  vec3 V = normalize(u_eye - v_pos);
  float lum = dot(u_light, vec3(0.3, 0.59, 0.11));
  vec3 albedo = clamp(v_col * mix(vec3(1.0), clamp(u_light / max(lum, 0.05), 0.0, 2.0), 0.5), 0.0, 1.0);
  if (v_fin >= FIN_SMOKE) {
    // Smoke: rows of round puffs, the lower in front, each lit but for its underside, in flat
    // tones; no rim or shine. To the ink pass one normal all over: no lines across a cloud.
    float tone;
    if (v_fin == FIN_PUFF) { // a small ball of smoke: its own lumps, by the light
      float up = dot(n, u_lightDir);
      tone = up > 0.2 ? 1.0 : up > -0.35 ? 0.8 : 0.66;
    } else {
      float turn = atan(v_obj.y, v_obj.x), e = atan(v_obj.z * 1.6667, length(v_obj.xy));
      vec2 p = puffAt(turn, e, 20.0, 0.1, -0.42);
      bool foot = inPuff(p); // the lowest row, all in shade
      if (!foot) p = puffAt(turn, e, 16.0, 0.55, -0.05);
      if (!inPuff(p)) p = puffAt(turn, e, 14.0, 0.3, 0.35);
      if (!inPuff(p)) p = puffAt(turn, e, 8.0, 0.8, 0.8);
      float under = length(p - vec2(0.0, 0.42)); // from the middle of its lit part
      tone = foot ? (under < 1.0 ? 0.78 : 0.66) : under < 0.85 ? 1.0 : under < 1.3 ? 0.82 : 0.68;
    }
    float shown = clamp(max(lum / u_lightFull, MODEL_FLOOR), 0.0, 1.0);
    tone = mix(tone, 1.0, smoothstep(1.2, 3.0, length(fwidth(v_pos))));
    gbuffer(albedo, shown * tone, vec3(0.0, 0.0, 1.0), v_id, v_w, G_MOVING | u_flags);
    return;
  }
  if (v_fin >= FIN_CAMO) albedo = gunFinish(albedo, v_fin, v_obj, v_t);
  float lit = clamp(max(lum / u_lightFull, MODEL_FLOOR), 0.0, 1.0);
  float ndl = dot(n, u_lightDir);
  // Small on screen (a far figure, a few units a pixel): the detail (two tones, rim, shine)
  // is only speckle there, so it fades to one flat tone, the lit one (the shade tone's
  // dots, taken flat by the print, turned a dark uniform black), and the silhouette
  // carries it.
  float small = smoothstep(1.2, 3.0, length(fwidth(v_pos)));
  float light = mix(ndl > 0.0 ? lit : 0.6 * lit, lit, small);
  // Rim: a pale band along the outline, all round (on the lit side too: inside the ink
  // line it keeps a dark uniform's outline readable).
  float rim = smoothstep(0.68, 0.76, 1.0 - max(dot(n, V), 0.0)) * (1.0 - small);
  light = mix(light, lit, rim);
  albedo = mix(albedo, min(albedo * 1.35 + 0.08, vec3(1.0)), rim);
  if (v_fin == FIN_METAL || v_fin == FIN_POLYMER || v_fin >= FIN_CAMO) {
    // Shine: a blue-grey sheen toward the light, a hard white streak at its peak. A flat
    // face (its normal does not bend) would turn white all over: it gets two diagonal
    // bars instead.
    float h = dot(n, normalize(u_lightDir + V));
    float curved = smoothstep(0.004, 0.03, length(fwidth(n)));
    float sheen = smoothstep(0.8, 0.84, h) * (v_fin == FIN_METAL ? 0.45 : 0.3) * mix(0.3, 1.0, curved) * (1.0 - small);
    albedo = mix(albedo, vec3(0.45, 0.5, 0.58), sheen);
    float b = fract((v_obj.x + v_obj.z + v_obj.y * 0.5) / 7.0);
    float bars = step(0.12, b) * step(b, 0.18) + step(0.24, b) * step(b, 0.27);
    float streak = smoothstep(0.955, 0.965, h) * (v_fin == FIN_METAL ? 0.9 : 0.6) * mix(bars, 1.0, curved)
      * (1.0 - small);
    albedo = mix(albedo, vec3(0.95, 0.96, 0.98), streak);
    light = mix(light, 1.0, max(streak, sheen));
  } else if (v_fin == FIN_WOOD) {
    // Grain: broken wavy strokes along the part.
    float g = v_obj.z * 2.2 + v_obj.y * 1.3 + sin(v_obj.x * 0.9 + v_obj.z) * 0.35;
    float fw = max(fwidth(g), 1e-4);
    float d = abs(fract(g) - 0.5) / fw;
    // Broken strokes, gone where they would crowd closer than a few pixels.
    float stroke = (1.0 - smoothstep(0.8, 1.6, d)) * step(0.45, vnoise(vec2(v_obj.x * 0.8, floor(g) * 3.7)))
      * (1.0 - smoothstep(0.12, 0.3, fw));
    albedo = mix(albedo, albedo * 0.3, stroke * 0.9);
  } else if (v_fin == FIN_PATTERN) {
    // Woven check (a shemagh): two families of diagonal lines, gone where they crowd.
    float g1 = dot(v_obj, vec3(1.1, 1.1, 1.1)), g2 = dot(v_obj, vec3(1.1, -1.1, 1.1));
    float f1 = max(fwidth(g1), 1e-4), f2 = max(fwidth(g2), 1e-4);
    float l1 = 1.0 - smoothstep(0.8, 1.8, abs(fract(g1) - 0.5) / f1);
    float l2 = 1.0 - smoothstep(0.8, 1.8, abs(fract(g2) - 0.5) / f2);
    albedo = mix(albedo, albedo * 0.45, max(l1, l2) * 0.85 * (1.0 - smoothstep(0.15, 0.35, max(f1, f2))));
  }
  gbuffer(mix(albedo, vec3(1.0), u_white), clamp(mix(light, 1.0, u_white), 0.0, 1.0), n, v_id, v_w, G_MOVING | u_flags);
}`;

// A character's sun shadow (client/gl/skinned.js SkinnedShadows): the vertices as
// SKINNED_VS places them (flattened onto the floor by the bones), only the light written.
export const SKINNED_SHADOW_FS = `#version 300 es
precision mediump float;
uniform float u_level;
layout(location = 0) out vec4 o_albedo;
void main() {
  o_albedo = vec4(0.0, 0.0, 0.0, u_level);
}`;

// The comic print, one fullscreen pass over the G-buffer.
export const COMPOSITE_VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// The flashbang's afterimage (client/gl/afterimage.js): the kept frame, pixel for pixel.
export const AFTERIMAGE_FS = `#version 300 es
precision mediump float;
uniform sampler2D u_img;
uniform float u_alpha;
out vec4 o_color;
void main() {
  o_color = vec4(texelFetch(u_img, ivec2(gl_FragCoord.xy), 0).rgb, u_alpha);
}`;

// The ink and the composite share the depth readers: a depth texel (DTEX) with its flags,
// its depth, and 1 / depth up to a constant (the silhouette test only compares them).
export const DEPTH_READ = `
ivec2 gsize;
ivec2 cl(ivec2 p) { return clamp(p, ivec2(0), gsize - 1); }
#ifdef DEPTH_PACKED
#define DTEX uvec4
DTEX dtex(ivec2 p) { return uvec4(texelFetch(u_depth, cl(p), 0) * 255.0 + 0.5); }
uint flagsOf(DTEX t) { return t.a; }
float depthOf(DTEX t) { return float((t.r << 16u) | (t.g << 8u) | t.b) * (DEPTH_FAR / 16777215.0); }
float invOf(DTEX t) { return 1.0 / max(depthOf(t), 1.0); }
#else
#define DTEX vec2
DTEX dtex(ivec2 p) { return texelFetch(u_depth, cl(p), 0).rg; }
uint flagsOf(DTEX t) { return uint(t.g); }
float depthOf(DTEX t) { return DEPTH_NEAR / t.r; }
float invOf(DTEX t) { return t.r; }
#endif
`;

// The ink's G-buffer readers: the depth readers, the normal texel, and the terms of the
// line tests.
const INK_COMMON = `
${DEPTH_READ}
vec4 ntex(ivec2 p) { return texelFetch(u_normal, cl(p), 0); }

uint fc;  // flags at the line sample
float wc; // 1 / depth there
// A see-through screen and what lies behind it count as one surface: no ink between them.
bool across(DTEX t) { return ((flagsOf(t) ^ fc) & G_SCREEN) != 0u; }
float invd(DTEX t) { return across(t) ? wc : invOf(t); }
bool isChar(DTEX t) { return (flagsOf(t) & G_CHAR) != 0u; }
// Crease between the line sample's normal c and a neighbor's normal texel n.
float crease(vec3 c, vec4 n) { return 1.0 - dot(c, n.xyz * 2.0 - 1.0); }

`;

// How far INK_FS reads from a texel with those flags: the ink lines' spacing in G-buffer
// texels, one canvas pixel more on what is drawn bold. INK_MASK_FS reaches as far (what is
// bold it marks whole).
const INK_SPACING = `
int spacing(uint flags) {
  return max(1, int((u_line + ((flags & (G_FLAT | G_VIEW)) != 0u ? 1.0 : 0.0)) * u_gscale + 0.5));
}`;

// The ink pass: the line coverage of every G-buffer texel (silhouettes, creases, object
// boundaries, the far characters' rings) into an R8 texture at the G-buffer's resolution,
// which the composite reads under each canvas pixel. At a lower render scale the lines
// are then filtered up (a smooth ramp instead of a staircase: the ink's anti-aliasing),
// and the dozen fetches a texel happen for the scene's pixels, not the screen's.
export const INK_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_normal;
uniform sampler2D u_depth;
uniform float u_line;   // ink line spacing (canvas px); 0: no lines
uniform float u_gscale; // G-buffer texels per canvas pixel
uniform float u_istep;  // G-buffer texels per ink texel: 1, or u_gscale (r_ink_lowres)
uniform float u_zoom;   // 90 / fov: distance fades follow the scope
out vec4 o_ink;
${GBUFFER_CONSTS}
${INK_COMMON}
${INK_SPACING}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy * u_istep);
  gsize = textureSize(u_depth, 0);
  DTEX Dp = dtex(p);
  uint fl = flagsOf(Dp);
  float dP = depthOf(Dp);
  // Ink, sampled at the pixel itself (pc; the ink plate holds still: a hand-drawn boil
  // shifting it 7 times a second was tiring to play with).
  float edge = 0.0, moving = 0.0;
  if (u_line > 0.0) {
    ivec2 pc = p;
    DTEX Dc = Dp;
    fc = flagsOf(Dc);
    int s = spacing(fc);
    float dC = dP;
    wc = invOf(Dc);
    // Silhouettes: 2nd derivative of 1 / depth (zero on any plane), on the nearer side only:
    // the object in front carries its outline, as a comic artist draws it (both sides made
    // every line twice as thick). There 1 / depth bulges above its neighbors' mean, behind
    // it dips below. Each neighbor is fetched once (an integrated GPU feels every fetch here).
    DTEX tL = dtex(pc + ivec2(-s, 0)), tR = dtex(pc + ivec2(s, 0)), tD = dtex(pc + ivec2(0, -s));
    DTEX tU = dtex(pc + ivec2(0, s));
    float w2 = 2.0 * wc;
    float lap = max(w2 - invd(tL) - invd(tR), 0.0) + max(w2 - invd(tD) - invd(tU), 0.0);
    // Creases and object boundaries: one side only, a thinner line. Inside a character, only
    // against more character (the seams between its parts): its edge to the world is the
    // silhouette's (this one-sided line made a figure's right and top edges thicker).
    bool cc = (fc & G_CHAR) != 0u;
    bool ax = across(tR) || (cc && !isChar(tR)), ay = across(tU) || (cc && !isChar(tU));
    vec4 nc = ntex(pc), nx = ntex(pc + ivec2(s, 0)), ny = ntex(pc + ivec2(0, s));
    vec3 c = nc.xyz * 2.0 - 1.0;
    float nd = 0.0;
    if (!ax) nd = max(nd, crease(c, nx));
    if (!ay) nd = max(nd, crease(c, ny));
    float eI = (!ax && abs(nx.w - nc.w) > 0.002) || (!ay && abs(ny.w - nc.w) > 0.002) ? 1.0 : 0.0;
    // The diagonals read as the sample itself (no silhouette, crease or character term from
    // them) unless fetched below.
    DTEX tDL = Dc, tUR = Dc, tUL = Dc, tDR = Dc;
    // The diagonals (5 fetches more) only where the four direct neighbors show anything at
    // all: a depth bulge, a crease or another surface well under the line's start, other
    // flags. On a plane, inside one surface (most pixels) they would add nothing.
    if (lap > 0.01 * wc || nd > 0.06 || eI > 0.0 ||
      flagsOf(tL) != fc || flagsOf(tR) != fc || flagsOf(tD) != fc || flagsOf(tU) != fc) {
      tDL = dtex(pc + ivec2(-s, -s));
      tUR = dtex(pc + ivec2(s, s));
      tUL = dtex(pc + ivec2(-s, s));
      tDR = dtex(pc + ivec2(s, -s));
      lap += 0.5 * (max(w2 - invd(tDL) - invd(tUR), 0.0) + max(w2 - invd(tUL) - invd(tDR), 0.0));
      bool ad = across(tUR) || (cc && !isChar(tUR));
      if (!ad) nd = max(nd, crease(c, ntex(pc + ivec2(s, s))));
    }
    float eD = smoothstep(0.05, 0.16, lap / wc);
    float eN = smoothstep(0.22, 0.45, nd);
    float fade = 1.0 - 0.65 * smoothstep(1000.0 * u_zoom, 3400.0 * u_zoom, dC);
    // Characters past arm's length: a crisp outline and their colors, not their ink (the
    // two-sided silhouette and the part lines are a black blob on a small figure; a thinned
    // one goes ragged, as the samples are s pixels apart). Their silhouette becomes a ring
    // just outside them, as wide as the world's ink lines (a pixel within that many texels
    // of a character in front of it; a ring one texel wide was thinner than every wall's
    // line, and all but gone on a high-DPI screen; only next to characters are these extra
    // fetches made), and the lines inside fade out. By the nearest character depth round
    // the sample, so a near one keeps its bold comic outline.
    float dChar = cc ? dC : 1e9;
    if (isChar(tL)) dChar = min(dChar, depthOf(tL));
    if (isChar(tR)) dChar = min(dChar, depthOf(tR));
    if (isChar(tD)) dChar = min(dChar, depthOf(tD));
    if (isChar(tU)) dChar = min(dChar, depthOf(tU));
    // (the diagonal samples too: the silhouette test reads them, so a character there would
    // otherwise still print its old, jittered line round the ring)
    if (isChar(tDL)) dChar = min(dChar, depthOf(tDL));
    if (isChar(tUR)) dChar = min(dChar, depthOf(tUR));
    if (isChar(tUL)) dChar = min(dChar, depthOf(tUL));
    if (isChar(tDR)) dChar = min(dChar, depthOf(tDR));
    float farC = dChar < 1e8 ? smoothstep(80.0 * u_zoom, 250.0 * u_zoom, dChar) : 0.0;
    float sil = eD;
    if (dChar < 1e8) {
      // The ring at every distance: near, it lies outside the silhouette line on the
      // figure's own edge pixels, a bold outline like the first-person view's (the depth
      // line alone was thin on a rounded limb, whose depth bulges gently toward its edge).
      float ring = 0.0;
      if ((fl & G_CHAR) == 0u) {
        // The four directions out to the ring's width, the diagonals one short of it (so
        // the ring rounds its corners instead of notching them).
        int w = max(1, int(u_line * u_gscale + 0.5));
        float lim = dP - 8.0;
        for (int k = 1; k <= w && ring == 0.0; k++) {
          DTEX r0 = dtex(p + ivec2(k, 0)), r1 = dtex(p + ivec2(-k, 0)), r2 = dtex(p + ivec2(0, k)), r3 = dtex(p + ivec2(0, -k));
          if ((isChar(r0) && depthOf(r0) < lim) || (isChar(r1) && depthOf(r1) < lim) ||
            (isChar(r2) && depthOf(r2) < lim) || (isChar(r3) && depthOf(r3) < lim)) ring = 1.0;
          if (ring == 0.0 && k < w) {
            DTEX r4 = dtex(p + ivec2(k, k)), r5 = dtex(p + ivec2(-k, k)), r6 = dtex(p + ivec2(k, -k)), r7 = dtex(p + ivec2(-k, -k));
            if ((isChar(r4) && depthOf(r4) < lim) || (isChar(r5) && depthOf(r5) < lim) ||
              (isChar(r6) && depthOf(r6) < lim) || (isChar(r7) && depthOf(r7) < lim)) ring = 1.0;
          }
        }
      }
      sil = max(ring, eD * (1.0 - farC));
    }
    // Crease and object lines: inside a far character they fade out (by 300 units, where a
    // figure is ~50 px tall and the lines between its parts were a dark speckle); beside
    // one (the background next to it) they go at once, else their jittered samples speckle
    // the ring.
    float inner = (fc & G_CHAR) != 0u ? 1.0 - smoothstep(120.0 * u_zoom, 300.0 * u_zoom, dC) : 1.0 - farC;
    edge = max(sil, max(eN, eI) * fade * inner);
    // TAA (client/gl/antialias.js): a line drawn from something that moves by itself (a model,
    // debris, a door: any sample here or a character's ring) keeps no history.
    uint any = fc | flagsOf(tL) | flagsOf(tR) | flagsOf(tD) | flagsOf(tU) | flagsOf(tDL) | flagsOf(tUR) |
      flagsOf(tUL) | flagsOf(tDR);
    moving = (any & G_MOVING) != 0u || dChar < 1e8 ? 1.0 : 0.0;
  }
  o_ink = vec4(edge, moving, 0.0, 1.0);
}`;

// The ink pass runs only where a line can be (Renderer.composite): two small passes mark the
// INK_TILE x INK_TILE tiles of the G-buffer that INK_FS may not leave blank. The first, here,
// a pixel per INK_CELL x INK_CELL cell, marks a cell unless it has one object id, one normal,
// no flags (or is all sky) and 1 / depth on one plane, which its right and upper neighbors go
// on. A fixed 40 fetches and no branches: one pixel a tile that looped over it all and stopped
// at a difference waited longer for its fetches than INK_FS takes for the screen.
//   The textures are read between texels (a LINEAR sampler), four texels a fetch, so an odd
// texel moves its fetch by a quarter of its difference and passes at most 4 * PLANE off the
// plane; INK_FS's sum over 1 / depth is then at most 12 times that (the sample off one way and
// its eight neighbors the other), under the 0.05 where its line starts. That holds within a
// cell. From one to the next the plane may also turn by a few PLANE, which adds up with the
// line spacing: not proven, but tried on random and adversarial G-buffers up to a spacing of
// INK_REACH texels (at a PLANE of 0.001 a few of those lost a texel of ink at 8 and more);
// past it the ink runs over the whole screen. Odd texels whose differences cancel out within one fetch, in id, normal and depth
// at once, could hide too (flags cannot: they are never negative). The neighbors' normals are
// read a texel at a time, so a pattern that repeats every two texels does not pass as its own
// average.
//   Whatever else has flags is marked: characters, what moves (TAA's mark in INK_FS), glass,
// and unshaded surfaces, whose lines reach a pixel farther.
export const INK_TILE = 16, INK_CELL = 8, INK_REACH = 16;
const quads = (f) => [0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => f(x, y)).join('\n')).join('\n');
export const INK_CELL_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_normal;
uniform sampler2D u_depth;
out vec4 o_mark;
${GBUFFER_CONSTS}
const float PLANE = 0.0007;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy) * ${INK_CELL};
  ivec2 last = textureSize(u_depth, 0) - 1;
  vec2 px = 1.0 / vec2(last + 1), o = (vec2(t) + 1.0) * px;
  px *= 2.0;
  // The least and the most of the normal and id, and of the flags.
  vec4 n = texelFetch(u_normal, min(t + ivec2(${INK_CELL}, 1), last), 0), n1 = texelFetch(u_normal, min(t + ivec2(1, ${INK_CELL}), last), 0);
  vec4 lo = min(n, n1), hi = max(n, n1);
  vec2 d = textureLod(u_depth, o + vec2(4.0, 0.0) * px, 0.0).rg, e = textureLod(u_depth, o + vec2(0.0, 4.0) * px, 0.0).rg;
  float flo = min(d.g, e.g), fhi = max(d.g, e.g);
  // The neighbors' corners toward this cell and one farther each: their planes are this one's.
  vec3 right = vec3(d.r, textureLod(u_depth, o + vec2(7.0, 0.0) * px, 0.0).r, textureLod(u_depth, o + vec2(4.0, 3.0) * px, 0.0).r);
  vec3 up = vec3(e.r, textureLod(u_depth, o + vec2(0.0, 7.0) * px, 0.0).r, textureLod(u_depth, o + vec2(3.0, 4.0) * px, 0.0).r);
  mat4 w; // 1 / depth, a column a row of the cell
${quads((x, y) => `  n = textureLod(u_normal, o + vec2(${x}.0, ${y}.0) * px, 0.0);
  lo = min(lo, n);
  hi = max(hi, n);
  d = textureLod(u_depth, o + vec2(${x}.0, ${y}.0) * px, 0.0).rg;
  w[${y}][${x}] = d.r;
  flo = min(flo, d.g);
  fhi = max(fhi, d.g);`)}
  // The plane through the cell's middle, by its corner fetches.
  float a = w[0][0], b = w[0][3], c = w[3][0], f = w[3][3];
  vec2 g = vec2(b - a + f - c, c - a + f - b) / 6.0;
  float m = (a + b + c + f) * 0.25 - 1.5 * (g.x + g.y);
  vec4 row = m + g.x * vec4(0.0, 1.0, 2.0, 3.0);
  vec4 off = max(max(abs(w[0] - row), abs(w[1] - row - g.y)), max(abs(w[2] - row - 2.0 * g.y), abs(w[3] - row - 3.0 * g.y)));
  vec3 off2 = max(abs(right - m - g.x * vec3(4.0, 7.0, 4.0) - g.y * vec3(0.0, 0.0, 3.0)), abs(up - m - g.y * vec3(4.0, 7.0, 4.0) - g.x * vec3(0.0, 0.0, 3.0)));
  // (half: the plane's own rounding grows with the distance)
  float most = max(max(max(off.x, off.y), max(off.z, off.w)), 0.5 * max(off2.x, max(off2.y, off2.z)));
  float least = min(min(a, b), min(c, f));
  bool sky = flo > 1.99 && fhi < 2.01 && max(max(a, b), max(c, f)) < 1.01 * DEPTH_NEAR / DEPTH_FAR;
  bool plain = all(lessThan(hi - lo, vec4(0.003, 0.003, 0.003, 0.0005))) && (fhi == 0.0 || sky) && most <= PLANE * least;
  o_mark = vec4(plain ? 0.0 : 1.0);
}`;

// The second: a tile is marked if any cell it or its line spacing beyond each side touches is
// (four cells a fetch), or if INK_FS's reads clamp at the screen's edge there.
export const INK_MASK_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_cells; // LINEAR
uniform sampler2D u_depth;
uniform float u_line;   // as INK_FS's
uniform float u_gscale;
out vec4 o_mark;
${GBUFFER_CONSTS}
${INK_SPACING}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy) * ${INK_TILE};
  int s = spacing(0u), m = (s + ${INK_CELL - 1}) / ${INK_CELL};
  vec2 o = vec2(t / ${INK_CELL} - m + 1), px = 1.0 / vec2(textureSize(u_cells, 0));
  float hit = 0.0;
  for (int j = 0; j < ${INK_TILE / INK_CELL / 2} + m; j++) {
    for (int i = 0; i < ${INK_TILE / INK_CELL / 2} + m; i++) hit += textureLod(u_cells, (o + 2.0 * vec2(i, j)) * px, 0.0).r;
  }
  bool edge = any(lessThan(t, ivec2(s))) || any(greaterThan(t + ${INK_TILE} + s, textureSize(u_depth, 0)));
  o_mark = vec4(hit > 0.0 || edge ? 1.0 : 0.0);
}`;

// The ink pass's vertices: the marked tiles as two triangles each (six vertices a tile, in
// rows), the others clipped away; u_tiled 0: one fullscreen triangle.
export const INK_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_mask;
uniform sampler2D u_depth;
uniform int u_tiled;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  if (u_tiled != 0) {
    int i = gl_VertexID / 6, k = gl_VertexID % 6, w = textureSize(u_mask, 0).x;
    ivec2 t = ivec2(i % w, i / w);
    ivec2 c = ivec2(k == 1 || k == 2 || k == 4, k == 2 || k == 4 || k == 5);
    p = texelFetch(u_mask, t, 0).r > 0.5 ? vec2((t + c) * ${INK_TILE}) / vec2(textureSize(u_depth, 0)) : vec2(-1.0);
  }
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D u_albedo;
uniform sampler2D u_depth;
uniform sampler2D u_ink;
uniform vec2 u_res;    // the canvas (px)
uniform vec2 u_gscale; // G-buffer texels per canvas pixel (1; less at a lower render scale, more supersampling)
uniform float u_line;  // ink line spacing (px); 0: no lines (the ink pass did not run)
uniform float u_dot;   // halftone cell (px); 0: flat tones
uniform float u_zoom;  // 90 / fov: distance fades follow the scope
uniform float u_bands; // light posterized into this many bands (0: smooth)
uniform float u_lift;  // share of the darkness taken away (r_shadowlift): dark corners stay readable
uniform int u_style;   // 0: plain lit colors (r_comic 0)
uniform vec3 u_calm;   // calm zone round the crosshair: center, radius (px; 0: none): dots there go flat
uniform float u_soft;  // shade dots: 0 bold, 1 soft (a finer screen, a paler print, less ink)
uniform float u_dead;  // 0..1: our death (client/deathpanel.js): a red-brown duotone, a darker vignette
uniform vec4 u_fog;   // the medium the camera is in (a smoke cloud, water, slime, lava): its tone, how far in (a: 0..1)
uniform vec2 u_sight; // its e-fold (units), and how much it tints the first-person view
uniform vec4 u_mapfog; // the map's env_fog: its color and density (GL_EXP2; 0: none)
uniform float u_inkaa; // 1: smooth the lines at the canvas's own render scale (r_inkaa)
uniform float u_inklow; // 1: the ink is the canvas's size (r_ink_lowres): read texel for texel
uniform vec4 u_blast;  // the bomb's shockwave (client/bombfx.js): its center, the front's radius
uniform vec4 u_blastR; // the farthest it kills through kevlar, without, the farthest it hurts; the marks' strength (0: none)
uniform vec3 u_blastK; // the impact frame (0..1), the dome's strength (0..1), a pixel's width at depth 1 (units)
uniform mat4 u_invViewProj; // the scene's (unjittered): a pixel's world position from its depth
uniform vec3 u_eye;
out vec4 o_color;
const float INK_CORNER = 0.35; // smoothInk: the ink a step's inside corner takes
${GBUFFER_CONSTS}
${NOISE}
${DEPTH_READ}
// Smooth ink (r_inkaa) at the canvas's own render scale, where a line is a staircase of
// whole texels (at any other scale the ink is filtered between texels): a pixel off the
// line in the inside corner of a step (ink on two sides at right angles) takes INK_CORNER
// of the lesser of the two, a grey tread between the risers. A pixel on a line keeps its
// ink (a blur faded a 1 px line to a quarter), and a pixel beside a straight line, with
// ink on one side only, stays paper: straight lines are untouched. Four R8 fetches, only
// off the lines' own pixels.
float inkOf(ivec2 p) { return texelFetch(u_ink, clamp(p, ivec2(0), textureSize(u_ink, 0) - 1), 0).r; }
float smoothInk(ivec2 p, float m) {
  if (m >= 1.0) return m;
  float n = inkOf(p + ivec2(0, 1)), s = inkOf(p - ivec2(0, 1)), e = inkOf(p + ivec2(1, 0)), w = inkOf(p - ivec2(1, 0));
  float corner = max(max(min(n, e), min(n, w)), max(min(s, e), min(s, w)));
  return max(m, INK_CORNER * corner);
}

// Halftone: round dots on a screen at angle 'ang', area growing with 'dark' (they touch
// at full dark: the paper always shows between them).
// The screen's rotation is a constant (turn: cos, sin of the angle; see the callers).
float dots(vec2 frag, float dark, float size, vec2 turn) {
  if (dark < 0.02) return 0.0;
  vec2 q = mat2(turn.x, -turn.y, turn.y, turn.x) * frag / size;
  float d = length(fract(q) - 0.5);
  float r = sqrt(clamp(dark, 0.0, 1.0)) * 0.6;
  float aa = 0.9 / size;
  return 1.0 - smoothstep(r - aa, r + aa, d);
}
// ... turning into its own average (flat) tone with distance (where it has turned all the
// way, or with the dots off, r_halftone 0, the dots are not computed).
float tone(vec2 frag, float dark, float size, vec2 turn, float far) {
  float cov = 1.13 * clamp(dark, 0.0, 1.0);
  return far >= 1.0 || u_dot < 1.0 ? cov : mix(dots(frag, dark, size, turn), cov, far);
}
const vec2 TURN_SHADE = vec2(0.70738827, 0.70682518); // 45 degrees (0.785 rad)
const vec2 TURN_SKY = vec2(0.96638998, 0.25708055);   // 0.26 rad

// The bomb's shockwave (u_blast...): a pixel's world position is rebuilt from its linear
// depth (the clip w) as TAA_FS does it.
const float BZA = (DEPTH_FAR + DEPTH_NEAR) / (DEPTH_FAR - DEPTH_NEAR);
const float BZB = -2.0 * DEPTH_FAR * DEPTH_NEAR / (DEPTH_FAR - DEPTH_NEAR);
const vec3 HEAT_KILL = vec3(0.86, 0.16, 0.08); // kills through kevlar
const vec3 HEAT_BARE = vec3(0.95, 0.42, 0.1);  // kills without
const vec3 HEAT_HURT = vec3(0.98, 0.72, 0.25); // hurts
const vec3 BLAST_INK = vec3(0.55, 0.03, 0.02); // the kill lines' red ink
const vec3 SHOCK = vec3(1.0, 0.97, 0.82);      // the front's glow and the dome
const float FRONT_GLOW = 160.0; // the surfaces glow this far behind the front (units, e-fold)
const float DASH = 48.0;        // the outer line's dashes (units)
vec3 worldAt(vec2 frag, float d) {
  vec4 q = u_invViewProj * vec4((frag / u_res * 2.0 - 1.0) * d, BZA * d + BZB, d);
  return q.xyz / q.w;
}
// Ink at dist from a line at at: w and w + 1.2 times g (the distance's change over a pixel) wide.
float ring(float dist, float at, float g, float w) {
  return 1.0 - smoothstep(g * w, g * (w + 1.2), abs(dist - at));
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  gsize = textureSize(u_depth, 0);
  // The G-buffer may be smaller than the canvas (a lower render scale) or larger
  // (supersampling): the dots are printed per canvas pixel, the depth and flags read from
  // the texel under it, the colors and the ink filtered between texels (which smooths the
  // edges of the flat colors and the lines); at the canvas's own size, texel for texel.
  ivec2 p = ivec2(frag * u_gscale);
  DTEX Dp = dtex(p);
  uint fl = flagsOf(Dp);
  float dP = depthOf(Dp);
  bool exact = u_gscale.x == 1.0;
  // The color plate is printed 1 px off the ink plate; not on characters (on a small figure
  // that left a pale sliver of the background inside its outline).
  ivec2 off = ivec2((fl & G_CHAR) != 0u ? 0 : 1, 0);
  // Over 2x the plates are read through their mipmaps: the level whose texel is the pixel
  // (a box filter over the texels under it; LINEAR alone reads 4 of them and aliases).
  float lod = u_gscale.x > 2.0 ? log2(u_gscale.x) : 0.0;
  vec4 C = exact ? texelFetch(u_albedo, cl(p + off), 0) : textureLod(u_albedo, (frag + vec2(off)) / u_res, lod);
  vec3 alb = C.rgb;
  float light = C.a;
  if (u_bands > 0.5) light = floor(light * u_bands + 0.5) / u_bands;
  light = 1.0 - (1.0 - light) * (1.0 - u_lift);
  if (u_style == 0) {
    o_color = vec4(alb * mix(0.3, 1.15, light), 1.0);
    return;
  }
  bool inkExact = exact || u_inklow > 0.0;
  ivec2 ip = exact ? p : ivec2(frag);
  float edge = u_line > 0.0 ? (inkExact ? texelFetch(u_ink, ip, 0).r : textureLod(u_ink, frag / u_res, lod).r) : 0.0;
  if (inkExact && u_inkaa > 0.0 && u_line > 0.0) edge = smoothInk(ip, edge);
  vec3 col;
  float size = max(u_dot, 1.0) * (1.0 - 0.25 * u_soft);
  // Round the crosshair the dots melt into their own average tone (same brightness, no
  // pattern for it to get lost in).
  float calm = u_calm.z > 0.0 ? 1.0 - smoothstep(u_calm.z * 0.55, u_calm.z, distance(frag, u_calm.xy)) : 0.0;
  float far = max(smoothstep(500.0 * u_zoom, 1300.0 * u_zoom, dP), calm);
  // A character past 300-800 units: flat colors sooner, and its shade printed in its own
  // color with the darkness capped (the shade tone's ink and its full coverage turned a
  // navy uniform into a black blob at that size).
  float farChar = (fl & G_CHAR) != 0u ? smoothstep(300.0 * u_zoom, 800.0 * u_zoom, dP) : 0.0;
  far = max(far, farChar);
  if ((fl & G_SKY) != 0u) {
    col = mix(alb, alb * vec3(0.43, 0.71, 0.89), tone(frag, 1.0 - light, size * 1.15, TURN_SKY, calm));
  } else if ((fl & G_FLAT) != 0u) {
    col = alb * (0.62 + 0.38 * light);
  } else {
    float dark = mix(1.0 - light, min(1.0 - light, 0.35), farChar);
    // (A flat tone reads darker than the same tone in dots: the calm zone prints lighter.)
    float m = tone(frag, dark, size, TURN_SHADE, far) * (1.0 - 0.15 * calm);
    // What the light falls on prints brighter than its color, a dark color more, white not at all
    // (one factor: the hue stays): sun and shade read apart and dark corners stay as they are.
    // Not the first-person view: it has a light and paints of its own (viewmodel.js, guns.js), and a black gun turned pale blue.
    float lit = 1.0 + ((fl & G_VIEW) != 0u ? 0.0 : 0.6) * light * light * (1.0 - max(alb.r, max(alb.g, alb.b)));
    vec3 base = alb * (0.84 + 0.16 * light) * lit;
    // Shade dots: a cool, darker print of the color, only a little ink even at full dark
    // (soft: paler still, and less ink); a far character's shade is its color, a bit darker.
    vec3 shade = mix(alb * vec3(0.52, 0.53, 0.62), base, 0.3 * u_soft);
    vec3 print = mix(shade, INK, (0.12 + 0.28 * smoothstep(0.5, 0.9, dark)) * (1.0 - 0.6 * u_soft));
    col = mix(base, mix(print, alb * 0.72, farChar), m);
  }
  // The map's fog (env_fog): GoldSrc's GL_EXP2 by distance, the ink fading with it; the sky and
  // the first-person view stay clear, as in GoldSrc.
  if (u_mapfog.a > 0.0 && (fl & (G_SKY | G_VIEW)) == 0u) {
    float k = dP * u_mapfog.a, fog = 1.0 - exp(-k * k);
    col = mix(col, u_mapfog.rgb, fog);
    edge *= 1.0 - fog;
  }
  // Inside a smoke cloud or under water: the print fogs toward the medium's tone with the
  // pixel's distance, printed with a faint dot screen so it still looks printed; the sky
  // goes. The first-person view (its depth is cleared before it draws) and its ink stay,
  // tinted by a liquid.
  if (u_fog.a > 0.0) {
    if ((fl & G_VIEW) == 0u) {
      float fog = u_fog.a * ((fl & G_SKY) != 0u ? 1.0 : 1.0 - exp(-dP / u_sight.x));
      vec3 medium = mix(u_fog.rgb, u_fog.rgb * vec3(0.52, 0.53, 0.62), tone(frag, 0.15, size, TURN_SHADE, 0.0));
      col = mix(col, medium, fog);
      edge *= 1.0 - fog;
    } else {
      col = mix(col, u_fog.rgb, u_fog.a * u_sight.y);
    }
  }
  // The bomb's shockwave: inside the front the surfaces take the heat of their zone (kills
  // through kevlar, kills without, hurts), the front itself glows with an ink line, the kill
  // lines stay in red ink and the outer edge dashed; in the air the front is a pale dome with
  // an inked outline. By the 3D distance, through walls, as the blast's damage.
  if (u_blastR.w > 0.0) {
    vec3 wp = worldAt(frag, dP);
    float px = u_blastK.z * dP + 1e-3; // a pixel's width there
    float dist = distance(wp, u_blast.xyz), R = u_blast.w, mk = u_blastR.w;
    float g = clamp(fwidth(dist), px * 0.5, px * 4.0); // (here, in uniform control flow)
    if ((fl & G_SKY) == 0u) {
      bool still = (fl & G_MOVING) == 0u; // (the fireball, the smoke and the bodies keep their colors)
      if (dist < R) {
        vec3 heat = dist < u_blastR.x ? HEAT_KILL : dist < u_blastR.y ? HEAT_BARE : HEAT_HURT;
        float lum = dot(col, vec3(0.3, 0.59, 0.11));
        if (still) col = mix(col, heat * (0.45 + 0.75 * lum), 0.55 * mk);
        if (u_blastK.y > 0.0) col = mix(col, SHOCK, 0.85 * exp(-(R - dist) / FRONT_GLOW) * u_blastK.y);
      }
      float kill = 0.0, outer = 0.0;
      if (still && R >= u_blastR.x) kill = ring(dist, u_blastR.x, g, 1.2);
      if (still && R >= u_blastR.y) kill = max(kill, ring(dist, u_blastR.y, g, 0.8));
      if (still && R >= u_blastR.z * 0.999) {
        vec3 v = wp - u_blast.xyz;
        outer = ring(dist, u_blastR.z, g, 0.8);
        if (outer > 0.0) outer *= step(0.5, fract((atan(v.y, v.x) * length(v.xy) + v.z) / DASH));
      }
      col = mix(col, BLAST_INK, kill * mk);
      edge = max(edge, max(u_blastK.y > 0.0 ? ring(dist, R, g, 1.0) * u_blastK.y : 0.0, outer * mk));
    }
    if (u_blastK.y > 0.0 && R > 1.0) {
      vec3 dir = wp - u_eye;
      float sd = length(dir);
      dir /= max(sd, 1e-3);
      vec3 oc = u_eye - u_blast.xyz;
      float b = dot(oc, dir), c = dot(oc, oc) - R * R, h = b * b - c;
      if (h > 0.0) {
        float sh = sqrt(h), t = c > 0.0 ? -b - sh : -b + sh; // outside: its near side; inside: its far side
        if (t > 0.0 && t < sd) {
          float rim = 1.0 - sh / R; // 0 facing us, 1 grazing
          col = mix(col, SHOCK, u_blastK.y * (0.12 + 0.55 * rim * rim * rim));
          if (c > 0.0) { // seen from outside: its outline, where the view grazes it
            float ang = (R - sqrt(max(dot(oc, oc) - b * b, 0.0))) / max(t, 1.0);
            edge = max(edge, (1.0 - smoothstep(1.5, 3.0, ang * dP / px)) * u_blastK.y);
          }
        }
      }
    }
  }
  if (u_dead > 0.0) {
    float g = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(col, vec3(0.08, 0.0, 0.0) + g * vec3(1.15, 0.7, 0.58), u_dead * 0.8);
  }
  col *= 0.965 + 0.035 * h21(frag); // paper grain
  vec2 uv = frag / u_res - 0.5;
  col *= 1.0 - dot(uv, uv) * (0.3 + 0.9 * u_dead);
  col = mix(col, INK, edge);
  // The impact frame as the bomb's front hits the camera: the print in negative, ink and paper.
  // (a soft step: a hard one speckled the mid tones with the paper grain)
  if (u_blastK.x > 0.0) {
    col = mix(col, mix(vec3(0.98, 0.95, 0.86), INK, smoothstep(0.4, 0.6, dot(col, vec3(0.3, 0.59, 0.11)))), u_blastK.x);
  }
  o_color = vec4(col, 1.0);
}`;

// The G-buffer shaders, for test/comic.test.js.
export const GBUFFER_SHADERS = { WORLD_FS, SKY_FS, DEBRIS_FS, SKINNED_FS };
