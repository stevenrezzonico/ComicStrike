# The printed world: pictures and numbers

`tools/world_sheet.js <label> [--bench] [map ...]` saves `docs/world/<label>-<map>.jpg` for
eight maps (de_dust2, de_inferno, cs_office, de_nuke, de_aztec, cs_italy, de_train,
de_inkwell; Valve's are skipped where maps/ lacks them): four views in a 2 x 2 sheet at the
game's default render scale 2, from the two CT spawns and the two T spawns that see farthest,
each looking the way it sees farthest (rays traced in the map by the tool, so every run
shoots the same views). `--bench` times the world, sky, ink and print passes at 1280 x 720
with every frame drawn 20 times (the GPU at full clock), at render scale `SCALE` (2), and
prints them as ratios to the print pass, which reads the G-buffer once a pixel whatever lies
in it. Absolute times drift between runs; compare ratios measured in one session.

## Baseline (2026-12-04, `before-*.jpg`)

Intel Iris Xe, Edge, render scale 2 (ms a drawing, the four views averaged):

| map | world | sky | ink | print | world / print | ink / print |
|---|---|---|---|---|---|---|
| de_dust2 | 1.93 | 0.27 | 1.31 | 0.55 | 3.53 | 2.39 |
| cs_office | 2.20 | 0.17 | 1.27 | 0.58 | 3.81 | 2.19 |
| de_nuke | 1.91 | 0.30 | 1.25 | 0.56 | 3.38 | 2.22 |
| de_aztec | 1.99 | 0.25 | 1.24 | 0.54 | 3.69 | 2.29 |
| cs_italy | 1.79 | 0.48 | 1.39 | 0.56 | 3.18 | 2.46 |
| de_train | 2.04 | 0.21 | 1.38 | 0.57 | 3.59 | 2.42 |
| de_inkwell | 1.79 | 0.52 | 1.29 | 0.58 | 3.10 | 2.23 |

The world pass is about half of the GPU frame at the default scale and the ink a third.

**Where the time goes** (each pass stubbed in turn, de_dust2, cs_office and cs_italy):

- World and sky fragments writing a constant cost what the real shaders cost (world 1.96 /
  2.25 / 1.77 ms stubbed against 1.93 / 2.20 / 1.79), so the patterns, the lightmap and the
  flash lights cost nothing measurable, and making these shaders cheaper buys nothing. What
  is left is presumably writing the G-buffer's three targets and depth (~20 bytes a texel at
  2560 x 1440 texels; an inference, not measured: no bandwidth counter was read). (A smaller G-buffer was tried in Phase 13c:
  one RGBA16F target made the ink a third slower.)
- The ink pass stubbed costs 0.14 ms of its 1.3: the rest is its texel fetches. The center
  and the four direct depth neighbors with the silhouette test alone cost 0.71; the three
  normal fetches with the crease and object-line tests 0.55 more; the diagonals, fetched only
  near lines, and the characters' terms nothing measurable on these views.

**What prints wrong** (texture names classified by `shared/materials.js`, audited per map by
drawn area):

- Pattern marks (brick, stone, tile, plank and panel lines) were sized in texture cells with
  no limit on screen: close up, or on a texture the mapper scaled up, they printed as black
  bars 20-40 pixels wide (de_nuke's rock walls, de_aztec's blocks, cs_italy's and cs_office's
  floors).
- Pictures, signs and posters (the DECAL class) print as a grid of random colors.
- Names a short key misreads: `wlstuccobrdr` (cs_italy's stucco borders, 'brd') as wood
  planks, `wlpaper` (wallpaper, 'paper') as a poster, `eastcratelgtp` (de_inferno's crate
  tops, 'lgt') as a lamp drawn fully lit, `tk_litecrate` ('lite') as a lamp, `wdwall*`
  ('wdw') as a window, `plaster_salmon1` ('mon') as a computer, `stonetrim02a` ('net') as a
  fence, `cuiflrf`, `dumpsterfront` ('rf') as roofs.

## After (`after-*.jpg`, the same views)

### Phase 1: pattern marks capped on screen

`WORLD_FS`'s `grid()` and `line()` take each mark's half width in texture cells; it is now
at most `u_mark` G-buffer texels, `MARK_WEIGHT` 0.4 of the ink's line spacing (renderer.js),
so a mark prints a little thinner than an outline at any distance, render scale and screen
height. Far marks were thinner than that already and are unchanged.

### Phase 2: pictures, signs and posters

The DECAL class printed each tile as a 4 x 4 grid of random colors mixed into the texture's
own: a test card on every sign. It is now a frame round a panel with a heading and three to
four lines of print, all in the texture's own tones (the panel a little paler, the print
half as bright), the print fading into the panel where a row gets under ~2 pixels.

### Phase 3: names a short key misread

An early rule in `shared/materials.js` takes the longer words first: wallpaper, murals (a
whole painted wall, a framed poster at every tile), stucco borders and salmon plaster are
plaster, anything with `crate` a crate, `wdwall` wood; `'net'` is gone from the grates (an
alpha-tested fence is a grate anyway) and the roofs' `'rf'` is `'_rf'`. The classes also
pick the bullet surfaces (`shared/surfaces.js`): cs_italy's stucco borders are plaster to a
bullet now (penetration 0.7, was wood's 0.9), de_inferno's and cs_italy's crate tops wood
(were the default). A test checks each name. Opaque grates (railings painted on a wall,
cs_office's garage) print their holes as a shade of the wall, not the black of a cut-out's.

### Phase 4: the shaders' cost

World and sky: nothing to gain in the shaders (above). After Phases 1-3 the passes are where
they were (world / print 3.42, 3.02, 3.75 on de_dust2, cs_italy, cs_office against 3.53,
3.18, 3.81; ink / print 2.40, 2.43, 2.27 against 2.39, 2.46, 2.19).

Ink, each variant alternated twice with the code as it is (de_dust2 and cs_italy): reading
the two neighbors' normals from the center texel instead (wrong lines, a measure only) saves
0.11 ms of 1.37 (8 %), the four direct depth neighbors from the center 0.16 (12 %). The cost
is spread over every fetch and its tests; no change that keeps the picture the same comes
near a tenth, so the ink shader stays as it is. What would: running the ink at the canvas's
resolution instead of the G-buffer's when the render scale is 2 or more (a quarter of the
texels at 2), at the price of the supersampled lines' smoothing.

### Phase 4b: the ink once a screen pixel (`r_ink_lowres`, off by default)

From render scale 2 up, the ink pass now runs once a canvas pixel, reading the G-buffer
texel under it with the same line spacing in texels (`u_istep` in `INK_FS`), into an ink
target the canvas's size that the composite reads texel for texel, with the corner smoothing
(`r_inkaa` 1) on it. Under 2x (r_dynres stepping down) and with FXAA, SMAA or TAA, whose
passes work on the ink at the G-buffer's resolution, it runs per texel as before
(`lowInkAt`, renderer.js). Alternated twice on de_dust2 and cs_italy: ink 1.33-1.43 ms to
0.60-0.64, print 0.57-0.61 to 0.67-0.73 (the corner smoothing's four fetches now run), so
about 0.65 ms a drawing less, an eighth of the GPU frame at the default scale; all eight
maps: ink / print 0.84-0.90 against 2.19-2.46. The lines lose a little of the supersampled
smoothing: slanted lines step by a screen pixel with grey corners where they were a smooth
ramp (`inkres-lines.png`: de_inkwell, 4x, before over after; `inkres-players.png`: bots at
the CT spawn, before left, after right).

In motion the price is larger: turning by 0.04 degree steps at fixed views, the pixels that
change by over 80 between frames (the lower 60 % of the frame) went 716-1,170 to
3,129-3,440 on de_train and 4,102-4,287 to 4,183-5,181 on cs_italy: a line now jumps a whole
screen pixel where the supersampled one moved by a fraction, so every edge crawls as the view
turns (`inkres-motion.png`: the changed pixels, per texel left, per screen pixel right). That
gives back much of what the default 2x render scale buys the lines, so it stays off by
default; the Video tab's "Faster ink" turns it on for a GPU that needs the time.

### Phase 5: crisp sun shadows and marks on blank walls (both on by default)

`r_crispshadows` (Video: Crisp shadow edges): the lightmap is 16 units a texel, so a sun
shadow's edge was a blur a texel wide. Where the four texels round a pixel differ by a
shadow's step (`crispLight` in `WORLD_FS`), the light steps from the darkest to the brightest
at the filter's half-way contour, about a pixel wide; gentle falloffs (lamps, the sky light)
keep the filtered light, and a pixel whose light hardly changes across a texel skips the four
extra fetches. `r_wallmarks` (Video: Marks on plaster walls): three short diagonal hatch
strokes about a random point of one 160-unit cell in five on plaster and sand walls
(`wallMarks`), sized in world units (in texture cells, a scaled-up texture drew strokes across
half the screen), faded where they would crowd. `lookon-*.jpg` / `lookoff-*.jpg` compare them.
Cost, alternated twice on de_dust2 and cs_italy: the world pass 1.18-1.25 times the ink pass
with both off, 1.35-1.42 with both on, so ~15 % more world pass (~0.4-0.5 ms a drawing at the
default scale on the Iris Xe), two thirds of it the shadows.

Corrected on 2026-12-26. The crisp light drew thin bright rings on shaded floor near the eye
(`lookon-de_nuke.jpg`, the lower left view, before): the GPU filters a texture in 256 steps a
texel, so close up the light's change from pixel to pixel read 0 on most of them, and those
took the plain light. Under 0.04 texels a pixel the shader now always works the light out from
the four texels, and near the limit it blends into the plain light. The marks no longer run on
ceilings (their cells are endless lines there) nor on doors and lifts (they slid over them).
On de_dust2, on / off / on: the world pass 4.50 / 4.10 / 4.54 ms, about 11 % for both.

### The same picture, cheaper (2026-12-26)

A world shader with less to work out (the shadow-edge test only where the lightmap has a step,
the colors in the vertex shader) left the whole frame where it was, on de_dust2 and cs_italy
(9.75 against 9.70 ms, 10.49 against 10.64), as did one with no geometry shader on Direct3D 11:
like the constant outputs above, it says the world pass is held by its texels' writes. What
made frames cheaper is drawing fewer texels twice and inking fewer: CLAUDE.md, Same picture,
cheaper. The pass timings mislead for such comparisons; the benchmark's whole-frame `gpu:` line
at `r_drawrepeat 4` repeats within 0.1 ms.

### Planes apart, clean floors, smooth shadow edges (2026-12-27)

Judged on six views each of de_dust2, cs_office, de_nuke, de_inkwell, cs_italy and de_inferno.
Not timed yet.

- **Planes:** in full sun the light is capped, and in even shade it is flat, so a wall and the
  one round the corner printed the same tone. `planeTone` (`client/mapmesh.js`) scales each
  face's color once at load by the way it faces: floors and walls across y 1.06, walls across x
  0.89, ceilings 0.86; see-through and fullbright faces 1. It is in the color, not the light, so
  the players' sun shadows still match the floor's shade. A first version that only darkened
  (0.97 / 0.87) made the maps muddy.
- **Weathering blotches on floors, removed:** beside the sun's shadows they read as shadows of
  nothing, on every outdoor map.
- **Shadow edges:** `crispLight` takes its half-way contour from a wider filter (four taps half
  a texel off, a quadratic spline), so a slanted shadow no longer goes round every 16-unit step.
  The four fetches come after the test that the texels differ by over 0.2 (it was 0.1: most of
  a lamp's glow was cut into rings; a hard patch is still left right beside some lamps).
- **Classes drawn as another** (`redrawn` in `client/texcolors.js`; what bullets go through does
  not change): opaque railing walls (cs_office's garage) as concrete, `panelwood` as wood,
  `fifties_cmp3c` (de_inferno's silo) as metal.
- **Carpets** have no hem round every tile (thick black bars on cs_office's floors).
