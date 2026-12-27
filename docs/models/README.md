# Player models: measures and pictures

The T and CT models (`client/models/players.js`) are judged three ways before and after a change:

- **The sheet.** `client/players.html?sheet=60|150|400` shows both teams as a game prints them on a
  1080-line screen when they stand that many pixels tall. Each is seen from the front, three-quarter,
  side and back, plus crouched, and once more with another mesh. Each sheet draws the mesh the game
  draws at its distance: the far one past 520 units (the 60 px sheet), the middle one past 260 (150 px),
  else the near one (400 px). The last column shows the next finer mesh (on the 400 px sheet the
  middle one). The figures are drawn as the game
  draws characters (the print's character flag). The camera stands at a standing eye's height and
  at the distance the game's fov needs for that size: 864 units for 60 px, 346 for 150, 130 for 400.
  So the print's distance rules act as in a game.
  - `deno run --allow-run --allow-net --allow-env --allow-read --allow-write tools/model_sheet.js <label>`
    saves them as `<label>-60.jpg`, `-150.jpg` and `-400.jpg` here, through a headless Edge. The dev
    server must be running. The 60 and 150 px sheets are magnified 4 and 2.4 times. Keep the `before-*`
    set; later phases overwrite one `after-*` set.
- **The GPU cost.** The same tool with `--bench` plays the fixed 5v5 view: a competitive practice on
  de_dust2, frozen at the CT spawn, at 1280 x 720 and render scale 1. The nine bots stand in a row about
  300 units ahead (`bot_place all`), and every frame is drawn 20 times.
  - It runs `benchmark 10 passes` three times: with the middle meshes (what the game draws at that
    distance), with every figure as its near mesh (`r_lod_near 100000`) and as its far one
    (`r_lod_dist 0`).
  - It saves the measured view as `<label>-bench.jpg`.
  - Compare the models pass as a share of the world pass (no model change touches the world pass):
    absolute times drift up to 3x between runs on the laptop.
- **The proportions.** `deno run --allow-read tools/model_measure.js` measures the meshes in their bind
  pose against a man's proportions, as shares of the height to the crown. The man's numbers are
  approximate means of US Army men (ANSUR II) and Drillis and Contini's segment lengths, written from
  memory and not yet checked against the published data (the ANSUR II public CSV has them). The
  shoulder joints are compared with the breadth across the acromion tips, which lie outside the joint
  centers, so the joints' true excess is if anything larger. The models wear clothes, so widths a
  little over 1 are right; "!" marks a ratio under 0.8 or over 1.3.

## Baseline (2026-12-03, before the model work)

Sheets: [60 px](before-60.jpg), [150 px](before-150.jpg), [400 px](before-400.jpg); bench view:
[before-bench.jpg](before-bench.jpg).

Triangles (the near mesh's budget is 6,000, the far mesh's 1,700):

| | near | far |
|---|---|---|
| T | 5,908 | 1,480 |
| CT (helmet) | 5,830 | 1,510 |
| CT (no helmet) | 5,570 | 1,390 |
| hostage | 4,742 | 1,338 |

The skeleton uses 21 of the shader's 24 bones.

GPU per drawing at the bench view (Iris Xe, headless Edge, four runs; the bots held their pistols):

| | world | models | models / world |
|---|---|---|---|
| near meshes | 0.39-0.45 ms | 0.25-0.27 ms | 0.60-0.65 |
| far meshes | 0.41-0.46 ms | 0.11-0.13 ms | 0.27-0.28 |

So runs differ by about 8 %: a change under that is noise, and the plan's gate (the models pass at
most 20 % dearer) is well above it.

Proportions (the ratio is the model's share of its height over a man's; T and CT share one body):

| measure | man | T | CT |
|---|---|---|---|
| head height (chin to crown) | 13.1 % | 1.05 | 1.09 |
| head breadth | 8.8 % | 1.28 | 1.36 ! |
| head length | 11.3 % | 1.01 | 1.09 |
| shoulder joints apart | 23.1 % | 1.22 | 1.21 |
| shoulders across the deltoids | 28.5 % | 1.35 ! | 1.34 ! |
| chest breadth | 19.1 % | 1.32 ! | 1.31 ! |
| chest depth | 14.5 % | 1.13 | 1.13 |
| waist breadth | 18.2 % | 1.14 | 1.13 |
| waist depth | 13.7 % | 1.03 | 1.03 |
| hips across | 20.2 % | 1.23 | 1.23 |
| upper arm length | 18.6 % | 0.93 | 0.92 |
| forearm length | 14.6 % | 1.14 | 1.13 |
| thigh length | 24.5 % | 0.97 | 0.96 |
| shin length | 24.6 % | 0.97 | 0.96 |
| upper arm width | 6.0 % | 1.52 ! | 1.45 ! |
| forearm width | 5.4 % | 1.53 ! | 1.52 ! |
| wrist width (glove cuff) | 3.2 % | 1.86 ! | 1.85 ! |
| thigh width | 10.8 % | 1.14 | 1.13 |
| knee width | 6.8 % | 1.39 ! | 1.43 ! |
| calf width | 7.0 % | 1.43 ! | 1.43 ! |
| hand breadth | 5.1 % | 1.11 | 1.10 |
| foot length | 15.4 % | 0.84 | 0.83 |

### What the baseline shows

- **At 60 px (about 860 units, a long sightline) both teams read by their colors**: olive top, tan
  trousers and a red head against navy. Checked in a game at that distance (bots placed on de_dust2).
  A first capture printed the upper bodies near black: the viewer drew the figures without the
  character flag, so the print inked them as objects. The viewer now draws them as the game does.
- **The arms and lower legs are about 1.5 times a man's width**, more than clothes explain. The forearm is
  as thick as the upper arm, and the wrist cuffs are nearly twice a wrist's width.
- **The shoulders are 22 % too wide at the joints themselves** (the skeleton: `arm_upper` at y ±9.75),
  35 % across the deltoids. Slimmer deltoids and arms can bring the outline to about 1.2. Below that the
  joints must move (choice B2 of the plan), which re-tunes the holds and their clearance tests.
- **The feet are 16 % short**, and the forearm 14 % long against an upper arm 7 % short (the elbow sits
  high).
- **The head, the waist, the thighs and the leg lengths are about right.**
- **The near mesh costs about 2.4 times the far one**: 0.26 against 0.11 ms for nine figures.

## Phase 1: the body (2026-12-03)

The skeleton was unchanged in this phase (choice B1: mesh only), so no hold, animation or hit box
moved. Its sheets were overwritten by the next step's (git keeps them: commit `e3c9ad6`).

What changed:

- **Arms.** One tube with a man's widths in a sleeve: deeper than wide over the biceps and triceps,
  narrow at the elbow, a forearm that swells below it and tapers to the wrist. The deltoid is a cap
  over the joint and down the arm's outside, not a ball.
- **Trunk.** A narrower chest and waist, the chest deepest in front, a seat behind the hips, and
  shoulders that slope into the neck. The skull's base rises to the nape, so a neck shows (most on
  the hostage; the T's shemagh and the CT's balaclava cover it).
- **Legs and feet.** A full thigh narrowing to a knee set forward, a calf behind the shin, a slim
  ankle; the boots a man's length.
- **Hands.** Fingers and a thumb in place of a box (the near mesh only), from the first-person
  hands' joints (`client/models/handshape.js`). The right hand is bent down at the wrist onto the
  pistol grip, 0.9 below its top; before, the fist sat round the grip's top and the receiver's
  bottom. No lower: a grenade and the knife's handle are put at the same place in the hand, and with
  the hand 1.4 down they lay on top of the fist. The viewer's zoom 5 frames the hands.

Triangles (the near mesh's budget is now 6,900):

| | near | far |
|---|---|---|
| T | 6,708 | 1,602 |
| CT (helmet) | 6,630 | 1,632 |
| CT (no helmet) | 6,370 | 1,512 |
| hostage | 5,542 | 1,460 |

GPU at the bench view, models / world, old and new meshes measured in the same session (the laptop's
absolute times were twice the baseline's that day, the ratios about 5 % higher):

| | old meshes (2 runs) | new meshes (2 runs) | change |
|---|---|---|---|
| near | 0.66, 0.66 | 0.72, 0.71 | +8 % |
| far | 0.30, 0.30 | 0.32, 0.32 | +8 % |

The cost follows the triangles: a first version of the hands (6-sided fingers, 6,924 triangles for
the T) measured +17 %. So the kit of the next phases needs a middle mesh for figures 250-520 units
away, or it will pass the gate of 20 %.

Proportions after (before in brackets):

| measure | T | CT |
|---|---|---|
| shoulders across the deltoids | 1.22 (1.35) | 1.21 (1.34) |
| chest breadth | 1.22 (1.32) | 1.22 (1.31) |
| chest depth | 1.09 (1.13) | 1.09 (1.13) |
| waist breadth | 1.08 (1.14) | 1.07 (1.13) |
| hips across | 1.17 (1.23) | 1.16 (1.23) |
| upper arm width | 1.16 (1.52) | 1.16 (1.45) |
| forearm width | 1.14 (1.53) | 1.13 (1.52) |
| wrist width (glove cuff) | 1.41 ! (1.86) | 1.41 ! (1.85) |
| thigh width | 1.07 (1.14) | 1.07 (1.13) |
| knee width | 1.24 (1.39) | 1.26 (1.43) |
| calf width | 1.21 (1.43) | 1.20 (1.43) |
| hand breadth | 1.04 (1.11) | 1.03 (1.10) |
| foot length | 0.95 (0.84) | 0.95 (0.83) |

The head, the joints' distances and the segment lengths are the skeleton's and the hit boxes', and
did not change.

### What mesh-only work cannot fix

- **The shoulders are too high and too wide** (fixed in the next step, below).
- **The left hand on a rifle** closes on the handguard from the side. A hand cupped under it needs the
  animator: it puts the left wrist itself on the gun's support point, where the palm should be.
- **The right hand's place on a rifle's grip** is a compromise: a real hand sits lower, the index
  finger at the trigger. The animator puts every held thing at one place in the palm, so a hand that
  low would drop off a grenade and the knife. The knife's handle comes out of the fist's front
  between thumb and index finger, as the hold points the knife along the forearm.

## Phase 1b: the shoulder joints (2026-12-03)

Sheets: [60 px](after-60.jpg), [150 px](after-150.jpg), [400 px](after-400.jpg); bench view:
[after-bench.jpg](after-bench.jpg).

The skeleton's shoulder joints moved from y ±9.75, z 57.5 to y ±8.5, z 55 (the elbows and wrists with
them: the arm's lengths are unchanged), the clavicles from z 57.5 to 56.5. Before that, a step with
no visible change made the skinning take the joints from the bind pose (`SY`, `SZ` in
`client/models/players.js`), so the mesh follows the skeleton.

- **A neck.** The shoulder's top is 2.5 units under the chin (it was level with it; a man's is about
  3.3). Above the joints the torso slopes up 4 units as a trapezius to a neck 4.7 across. The T's neck
  is his shemagh's red, the CT's his balaclava's navy, the hostage's bare.
- **Width.** The joints are 17 apart (1.06 of a man's; 1.22 before), the shoulders across the deltoids
  21.6 (1.09; 1.22), the chest 15.4 with the vest (1.16; 1.22).
- **Holds.** The hands are placed from the chest, so every gun stayed where it was and the arms only
  reach from lower, nearer shoulders. The knife's hands went 1.25 in and 2 down (the off hand stood
  on the hip), a carried hostage 2.5 lower.
- **The deltoid's inner end** stays with the clavicle. More the arm's, it stood up as a spike when the
  arm hung or went back (the hostage's tied hands). The far mesh has no cap: its 5 sides spiked too.

Triangles: T 6,740 / 1,482, CT with helmet 6,662 / 1,512, CT 6,402 / 1,392, hostage 5,574 / 1,340.
Bench, two runs: models / world 0.75 and 0.70 near (0.66 for the meshes before Phase 1, measured the
same day), 0.33 with the far caps and 0.29 without them (0.30 before Phase 1).

Looked at in the viewer: rifle, pistol, knife, grenade and C4 from the front, three-quarter and back,
the rifle and the pistol aiming 60 degrees up and down (`?pitch=`), crouched, running, the tied
hostage. In a game: the collapse and a headshot's fall. Not looked at: a hostage on a carrier's
shoulders.

### The hit boxes no longer fit the body as closely

The boxes (`shared/hitgroups.js`) were not changed; these gaps are computed from the numbers, not
looked at with `cl_showhitboxes`:

- **Beside the chest.** The chest box is 22 wide. The body is 15 wide there (17.6 before Phase 1), so
  3.5 units of air a side count as a chest hit unless an upper arm is there (there are no arm boxes:
  the chest's covers the shoulders, 21.6 across).
- **Over the shoulders.** The chest box tops out at 59, the shoulders at 57.4 (59.9 before): up to 1.6
  units of air beside the neck.
- **Beside the neck.** The head box starts at 59 and is 9 wide; the neck is 4.7 wide up to the chin at
  60: a strip 1 unit high and 2 wide each side counts as a headshot.

Narrowing the boxes is a change to the game's rules (shared code, the bots, the tests' pinned
numbers): the owner's decision.

Left: the elbow sits high (the upper arm 0.93 of a man's, the forearm 1.14), and the shoulder's top
is still 0.8 short of a man's under the chin (joints at z 54.2 would give it; not tried).

## Phase 2a: a middle mesh (2026-12-03)

The game drew two meshes a figure: the near one up to 520 units, the far one past it. The fingers of
Phase 1 are worth their triangles only up close, and the kit of Phase 2 adds more such parts. So there
are three levels now (`LOD_NEAR`, `LOD_MID`, `LOD_FAR` in `client/models/players.js`):

- **Near**, up to `r_lod_near` 260 units (back to it under 210): everything.
- **Middle**, 260 to 520 units: the near mesh without what only a close look shows. Today that is the
  fingers (a fist and a thumb, as before Phase 1's hands).
- **Far**, past `r_lod_dist` 520 (back under 420): as before.

At 260 units a figure is about 200 px tall on a 1080-line screen. The near and the far meshes are the
same bytes as before this step (a hash of every figure's vertex data, compared).

Triangles, near / middle / far: T 6,740 / 6,148 / 1,482, CT with helmet 6,662 / 6,070 / 1,512, CT
6,402 / 5,810 / 1,392, hostage 5,574 / 4,982 / 1,340. The middle mesh's budget in the tests is 6,200.

Bench (the nine bots 300 units off, so the game draws their middle meshes), models / world: middle
0.65, near 0.70, far 0.28. The middle meshes cost what the meshes before Phase 1 did (0.66).

A new part goes on the middle mesh too when it shapes the outline or is large. Parts of a pixel or
two at 260 units go on the near mesh alone (the ink outlines every color, so they appear as fine
lines at the switch, as the fingers do).

## Phase 2: the CT's kit (2026-12-03)

Sheets: [60 px](after-60.jpg), [150 px](after-150.jpg), [400 px](after-400.jpg); bench view:
[after-bench.jpg](after-bench.jpg).

The CT wears a police tactical unit's kit: real-world gear, no unit's insignia, no other game's
character. Built in `carrier()`, `headGear()` and a few marked lines of `buildPlayer`
(`client/models/players.js`). The T and the hostage are the same bytes as before.

- **Plate carrier.** Rigid plates front and back, slabs with cut upper corners, 0.5-1.4 proud of the
  chest. A cummerbund round the ribs under them, straps over the shoulders from plate to plate.
  In front three magazine pouches and an admin pouch; on the back a radio, high on the left.
  - Everything is skinned up the spine like the torso under it, so the plates bend a little with it.
    Plates on one bone would lift off a leaning chest (not tried; the bending is not seen as wrong
    crouched or aiming 60 degrees up or down).
- **Combat shirt.** The torso is a darker knit than the sleeves, with a low collar round the
  balaclava's neck. Elbow pads on the sleeves.
- **Belt and legs.** Two pistol magazine pouches left of the buckle, a dump pouch behind the right
  hip, a drop-leg holster on the right thigh on a panel, with a strap round the thigh and one up to
  the belt. The holster is empty (the figure may have its pistol in hand). Knee pads with a strap.
- **Head.** Goggles: a black frame round the face with one blue lens, their strap back to the ears.
  A headset: a cup over each ear, a boom microphone on the left. The CT's eye slit and eyes are
  behind the frame and the lens and are no longer built (about 530 triangles saved).
  - With a helmet (`ANIM_HELMET`): a high-cut shell, its rim over the ears and lower over the nape,
    side rails that carry the cups' arms, a mount on the brow.
  - Without: the watch cap as before, under the headset's band.
- **Middle mesh.** Everything but the magazines' tops and the back plate's two webbing rows and drag
  handle, which are a pixel or two at its distance.
  - The antenna, the knee straps, the microphone, the rails and the mount were near-only at first.
    The same game view at about 240 units (by coordinates: see Phase 4, Distances), shot with the near and with the middle meshes
    (`r_lod_near 100000` and `0`), showed the antenna appear as a line, so they went onto the middle
    mesh too (about 200 triangles).
- **Far mesh.** The plain vest as before, a black band with a lens for the goggles, the helmet's
  new shell.

Triangles, near / middle / far: CT with helmet 6,946 / 6,282 / 1,524 (6,662 / 6,070 / 1,512 before),
CT 6,930 / 6,266 / 1,512 (6,402 / 5,810 / 1,392). A pouch is a two-section sweep, 28 triangles (a
bevelled box is 108). The tests' budgets: near 7,100, middle 6,400, far 1,700.

Bench, three runs (four of the nine bots are CTs), models / world: middle 0.63 each time, near
0.68-0.70, far 0.27-0.28. No change against the step before (0.65, 0.70, 0.28) within the
run-to-run spread.

Proportions (`tools/model_measure.js`, CT): the chest is 12.4 deep with the plates (1.22 of a man's;
a carrier adds that), 14.4 broad over the shirt beside them.

### The hit boxes with the kit on

Computed from the bind-pose mesh, not looked at with `cl_showhitboxes`. A test now keeps every
vertex on the trunk and the legs within 0.3 of a hit box (T, CT, hostage).

- **Chest.** The box is 14 deep (x -7 to 7). The carrier reaches 6.5 in front (the pouches) and
  -6.55 behind (the radio): what is drawn there is hit. Beside the chest the gap of Phase 1b stays
  (the box 22 wide, the body about 15).
- **Head.** The cups reach y 4.87, 0.37 past the box's sides (the old helmet was 0.35 past them);
  the helmet's top is 1.4 over the box, as before.
- **Legs.** The holster was pulled in to fit the legs' box (9 to a side).

Looked at in the viewer: the CT with a rifle from the front, three-quarter, side and back, chest
and head close up (three-quarter and side), bare-headed (`?helmet=0`) from the front, three-quarter
and back, crouched, the rifle aiming 60 degrees up and down from the side and down from the front
and the top (the rifle lies in front of the pouches, not through them), the pistol level and up
from the side and down from three-quarter, the C4 from three-quarter and the side, running with the
knife, running from behind. In a game on de_dust2: bare-headed CTs 150 and 300 units off, helmeted
ones (a casual practice) 240 units off (by coordinates: see Phase 4, Distances) with the near and with the middle meshes, no errors in the
console. Not looked at: a death, a carried hostage on a CT, the first-person view (its sleeves take
the same two colors as before).

## Phase 3: the T's kit (2026-12-03)

Sheets: [60 px](after-60.jpg), [150 px](after-150.jpg), [400 px](after-400.jpg); bench view:
[after-bench.jpg](after-bench.jpg).

The T is an irregular fighter: real-world gear, no group's insignia, no other game's character.
Built in `chestRig()` and a few lines of `buildPlayer`. The CT and the hostage are the same bytes
on all three meshes.

- **Chest rig.** A canvas rig for rifle magazines, on the front only. It replaces the dark vest that
  went all round.
  - A panel round the front of the ribs: a band round the torso whose back half a warp folds flat
    inside the body, so it follows the chest exactly and ends at the sides.
  - Three tall magazine pouches with darker flaps and wooden toggles, a small pouch at each side.
  - Straps from the panel over the shoulders, crossing in an X on the back, down to a strap round
    the waist.
  - His back is now the jacket's olive under the X.
- **Shemagh.** Wrapped round the neck, a corner of it hanging on the upper chest. The team's red is
  on the chest at any distance. The wrap fills the head box's width beside the neck (the gap noted
  in Phase 1b).
  - The tail behind the head is now skinned from the head down to the back, so it hangs. All the
    head's, it stood out behind a lowered head. Seen aiming 60 degrees down and up, from the side
    and from behind: it lies down the neck onto the back. Crouched, the knot and the tail's top
    still show as a short stub behind the head, which is held up there.
- **Far mesh.** The panel, the straps and the X, the wrap and the corner. The middle mesh has
  everything but the toggles.
- **Tried and dropped: the jacket's hem over the hips** in place of the belt. Standing it read well.
  Running and crouched, the lifted thigh (tan) cut a ragged edge through the olive hem. Today the
  hips and the thighs share a color, so that cut does not show.

Triangles, near / middle / far: T 6,968 / 6,340 / 1,694 (6,740 / 6,148 / 1,482 before). The far mesh
has 6 triangles left under its budget of 1,700. Vertices after indexing (what the vertex shader
runs): 6,222 / 5,306 / 2,104 (6,042 / 5,198 / 1,871): 3 %, 2 % and 12 % more.

Bench, old and new meshes back to back in one session (five of the nine bots are Ts), models /
world: middle 0.70 → 0.75, near 0.77 → 0.78, far 0.32 → 0.33. The session read high: the same old
meshes gave 0.63 / 0.68 / 0.27 earlier in the day. Two earlier runs of the new meshes: 0.69 / 0.73 /
0.29 and 0.72 / 0.75 / 0.32. The middle mesh's rise is more than its 2 % of vertices explains; not
looked into (the far mesh's 4-sided straps could serve the middle mesh if it matters).

The mesh switches, in a casual practice on de_dust2 with the bots in a row, each view shot with
both meshes:

- **240 units** (near and middle), from the front and from behind: no difference seen. (Measured in
  Phase 4: the view from behind was 268-280 units off, past the switch. See Phase 4, Distances.)
- **470 units** (middle and far), from the front and from behind: the far mesh keeps the X and the
  red on the chest; no difference seen.

The viewer has two new moves, `plant` (the kneel at the bomb) and `dead` (a collapse in place).

Looked at in the viewer: the T with a rifle from the front, three-quarter, side and back, chest and
head close up, crouched, the rifle aiming 60 degrees up and down (the head also from behind), the
pistol aiming down, the C4,
the knife standing and running, the plant's kneel from three-quarter and the side (the CT's from
the front), a collapse of the T and of the CT. Not looked at: a headshot's fall, a carried hostage,
the first-person view (unchanged).

## Phase 4: seams and folds (2026-12-03)

Sheets: [60 px](after-60.jpg), [150 px](after-150.jpg), [400 px](after-400.jpg); bench view:
[after-bench.jpg](after-bench.jpg).

The clothes get the lines a comic artist draws on them, on the near and the middle meshes (to 520
units; the ink inside a figure is gone by 300). The far meshes have no zones: the T's and the
hostage's are the same bytes as before, the CT's differs by one color (see Ink ids below).

- **Trousers** (all three figures): an outseam and an inseam down each leg from the belt to the
  boot, a fold under the seat and one behind the knee, both from seam to seam across the back of
  the leg (the CT's knee strap lies on his), and a short fold across the top of the thigh from the
  crotch.
- **Sleeves** (all three): a seam down the back of the arm, over the elbow, and one under the arm,
  both from below the shoulder's cap to the cuff.
- **The hostage's shirt**: the buttons' line down the front and a seam down the middle of the back.

### How: zones of color, not geometry

The ink draws a line wherever two ink ids meet, and an id comes from a triangle's color. So the
cloth is painted in zones whose colors are a 255th or two apart (`zones()`, `trousers()`, `jacket()` in
players.js, through the builder's new `paint(fn)`, which colors each triangle by its middle). The
eye cannot tell the zones apart; the ids can. Their borders print as seams and folds:

- one ink line, the same weight as every outline on the figure, at any distance and render scale;
- on the cloth itself however a joint bends, since it is the cloth;
- no triangle added, so the middle mesh has them too and nothing appears at the mesh switch.

Two rules come with it:

- **A border must close a zone.** A line runs a tube's whole length (a seam) or from one seam to
  another (the folds under the seat and behind the knee). A leg is a front and, behind, a seat, a
  thigh and a calf.
- **What touches a zone in the same cloth is painted to match it.** Otherwise the print draws the
  line where the two pass through each other. Seen before the fix: an arch on each side of the
  seat, where the legs come out of the hips, and a squiggle on each shoulder. So the hips and the
  hems are painted with the legs' zones, and the shoulders' caps with the sleeves'.

The fold across the top of the thigh ends in the cloth, so it cannot be a border. It is a low ridge
in a darker shade (`ridge()`, `MARK` 0.7), on the near mesh only: 0.3 wide and 0.1 proud, through
corners of the leg's tube (`sweepRing()` in meshkit.js, taken out of `MeshBuilder.sweep`, gives
them). Only on those corners does a ridge stay on the cloth when a joint bends: a tube's face
follows its corners, and a point laid on it is skinned by its own height. Measured half way between
the knee's ring and the next one up: 1.0 off the cloth behind a knee bent 110 degrees, 1.5 in front
of it, 0.6 and 0.9 at 60 degrees.

### Ink ids

An id is a color's (7 r + 13 g + 29 b) mod 127 with r, g, b in 255ths (plus the draw's share), so
two colors of one figure share an id about once in 127 pairs, and two parts that share one have no
line between them. With steps of one red, one green and one blue, three zones did: a sleeve's back
piece with the T's gloves and fingers, the CT's calf with his sleeves, half the hostage's shirt
with his skin. The steps are now picked so that no zone's id is another color's on any figure
(`ZONE_STEPS`), and a test keeps it so for the cloths and their zones.

The same check found an old one: the CT's vest and his sleeves shared an id, so the print drew no
line where the sleeve meets the plate carrier. The vest's red is now a 255th higher. This is the
one change to the CT's far mesh.

### Tried first: every mark a ridge

- **0.3 wide** (0.2 of it above the cloth): one clean line close up. In a game at render scale 1
  it printed as dashes from about 150 units on, being under a pixel there. At scale 2 (the
  default) it was clean.
- **0.5 wide**: no dashes, but the seams printed as bold stripes, and they appeared at once where
  the near mesh takes over from the middle one.
- A ridge in nearly the cloth's own color (0.96 against 0.7) printed the same: the ink draws it.
- Dropped along the way: the trousers' fly (two dashes between the tops of the legs) and a fold
  round the inside of the elbow (hidden in the bend of an arm that holds a gun).

### Checks

A test counts the zones on the near and middle meshes and none on the far one. For the ridge it
bends the knees 110 degrees and the hips 80 and keeps every corner of it within 0.2 of a corner of
its cloth at rest and within 0.3 of the same corner bent; with the ridge put on one bone it failed
(1.28 off).

Triangles, near mesh: T 6,992 (6,968 before), CT with helmet 6,970 (6,946), CT 6,954 (6,930),
hostage 5,598 (5,574): the ridges' 24. The middle and far counts are unchanged, and the near budget
stays 7,100. Vertices after indexing, near / middle (a zone's border splits the corners two zones
shared): T 6,439 / 5,491 (6,222 / 5,306 before), CT with helmet 6,773 / 5,753 (6,580 / 5,592),
hostage 5,032 / 4,156 (4,787 / 3,943): 3 to 5 % more.

Bench, new and old meshes back to back in one session, models / world: middle 0.64 new and 0.64
old, near 0.72 and 0.70, far 0.29 and 0.29. No cost outside the noise.

### Distances

The game shots of Phases 2 and 3 took their distances from coordinates. In this phase the distance
of every figure is read from the game (the eye to the middle of the body, as `PlayerModels.lod`
measures it). Phase 3's camera spot behind the row, called 240 units, measures 268-280: just past
the switch (the near mesh is drawn to 260 and comes back under 210). The other spots of Phases 2
and 3 were not measured again. The pairs below are at measured distances.

In a casual practice on de_dust2, the bots in a row:

- **187-204 units from behind, near and middle meshes** (the switch on the way in), render scale 2:
  the same lines on both. **178-195 from the front**: the same but for the folds at the top of the
  T's thighs, faint on the near mesh.
- **187-204 from behind, render scale 1 and 2**: single thin lines behind the knees and under the
  seat on the Ts, the outseam and the knee's line on a CT seen from the side. No dashes.
- **109-135 from behind, render scale 2 and 1**: the CT's outseam and knee line, the Ts' lines
  under the seat: single lines, nothing stray.
- Not opened: the shots of the last version at 277-288 units.

Looked at in the viewer, the last version: the T from the side and behind (chest and legs), his
legs three-quarter, crouched from the side; the hostage three-quarter and from behind; the CT's
legs from behind and in the plant's kneel. Earlier versions also running, the knife hold and a
collapse from a distance.

Known: crouched, a short dashed line shows at the hip, where the back of the lifted thigh (one
zone) passes into the back of the hips (another). The line behind the knee and the one under the
seat run the whole width of the leg's back, so from behind they read as panels' seams more than as
folds.

Not looked at: the lines while a figure moves in a game (stills only), a headshot's fall, a
carried hostage, the first-person view (unchanged: its sleeves are arms.js's).

## The neck (2026-12-03)

The user's remark after Phase 4: something is off with the neck of all models. Two things were,
on all three figures, since Phase 1b:

- **From the front, no neck.** The collars (and the T's wrap) were 6.3 to 7.8 wide, as wide as
  the head, and reached z 59.3 to 60.2, the chin's height: the shoulders ran as a cone straight to
  the jaw. The hostage's collar cut into his jaw (a ragged edge). The torso's round end also stood
  out of the neck up to z 60, in the jacket's color.
- **From behind, a stalk.** The neck's column was 4.3 to 4.7 wide under a head 7.9 wide (8.9 with
  the CT's helmet). A man's neck is about 0.78 of his head's breadth (approx., from memory):
  about 6 here.

Now:

- **The column** is 6 wide at its root, 5.4 under the skull (`NECK_R`), on every mesh level.
- **The torso's top** is two sections lower and broader: 10.4 wide at z 57.2, 6.2 at 58.2, so the
  trapezius is a gentle slope from the shoulder to the neck's root and its round end stays inside
  the column.
- **A band round the neck's root** (`neckBand`), 1.1 high, ends at z 59.1, under the chin: the
  hostage's and the CT's stand collar (`COLLAR`), the T's scarf as a roll up to 59.4. Its lower
  edge is the torso's own section 0.35 proud, with the torso's 16 sides, so the edge is one clean
  line. A ring of its own shape crossed the torso's slope from facet to facet: the ragged edge.
- **The straps** over the shoulders (the CT's carrier, the T's rig) run out to y 4.3 and 4.5 at
  the top, beside the band, and lie along the new slope (`STRAP_UP`).

Tried on the hostage first, side by side: the old collar lowered round the old thin column (a
neck in view, still a stalk), and the thick column. The thick one answers both.

Triangles near / middle / far: T 6,920 / 6,268 / 1,694, CT with helmet 6,986 / 6,298 / 1,524,
hostage 5,614 / 4,998 / 1,340. The models pass against the world pass, old and new back to back,
twice: middle 0.69 and 0.68 old, 0.75 and 0.69 new; near 0.72 and 0.74 old, 0.74 and 0.75 new;
far 0.28 and 0.32 old, 0.32 and 0.30 new: the bench's noise (the far meshes have the same
triangle count).

Looked at in the viewer, all three figures: front, three-quarter, side and back; the aim 60
degrees up and down from the side and behind; the CT bare-headed, also looking down; a crouch and
a collapse from a distance. In a game (casual practice on de_dust2): the row of bots from the
front at 178-195 units and from behind at 187-204, near meshes, beside the last version's shots.
`after-60/150/400.jpg` are the new sheets.

The hit boxes: the neck is now 6 wide against the head box's 9 from z 59 to the chin at 60 (it
was 4.7: the strip beside the neck that counts as a headshot is 1.5 wide each side, was 2). The
T's scarf no longer fills that width.

Not looked at: a collapsed body's neck up close (the viewer's close cameras frame a standing
figure), a headshot's fall, a carried hostage, the figures moving in a game (stills only),
the far meshes up close (the T's far scarf has 6 sides against the torso's 6: its edge was not
checked), the first-person view (unchanged).

## Phase 5: budget and performance (2026-12-03)

The plan's gate: the models pass at most 20 % dearer than with the first meshes, else a middle
mesh (which Phase 2a already added). Measured after the kit, the folds and the neck.

### The gate

`tools/model_sheet.js --bench`: the nine bots in a row 300 units ahead, the models pass against
the world pass. The first meshes are `client/models/players.js` of `dea5333`, the last commit
before Phase 1, swapped in (with the `LOD_*` export line added; its far flag reads `LOD_MID` as
far, so it has no middle mesh). Old and new alternated, three runs each:

| meshes | first (old) | today's | |
|---|---|---|---|
| what the game draws at 300 units | 0.641, 0.663, 0.612 (near) | 0.685, 0.674, 0.677 (middle) | 6 % more |
| all nine as near meshes | 0.641, 0.663, 0.612 | 0.733, 0.739, 0.775 | 17 % more |
| all nine as far meshes | 0.319, 0.300, 0.289 | 0.308, 0.312, 0.304 | 3 % more, the runs overlap |

The gate holds. As near meshes the margin is 3 points: detail added to the near mesh from here
on has to take some away. The middle mesh is 9 % cheaper than the near one (0.68 against 0.75);
it differs by the fists and the smallest kit only, since parts taken off it showed at the switch
(Phase 2a). A leaner one was not tried.

### Budgets

Kept as the tests hold them, tighter than the plan's 9,000 for the near mesh: 7,100 / 6,400 /
1,700 triangles (near / middle / far). Today: T 6,920 / 6,268 / 1,694, CT with helmet 6,986 /
6,298 / 1,524, hostage 5,614 / 4,998 / 1,340. Vertices after indexing: T 6,446 / 5,498 / 2,129,
CT with helmet 6,759 / 5,739 / 1,933, hostage 5,052 / 4,176 / 1,672 (about a vertex a triangle:
the kit is many small parts with hard edges). The far mesh is also the sun shadow's, so it is
drawn twice for a figure in the sun: its budget stays.

### Building the meshes at the page's start

The page builds 12 player meshes (three figures and the hostage, three levels) and every gun
before anything shows, in code V8 has not optimized yet. A CPU profile of a cold load in a
headless Edge (1 ms samples, a fresh profile each time; the times vary from load to load):

- **Before:** `build` 1.2-1.4 s and `tri` 0.44-0.50 s, of them `buildPlayer` ~1.0 s and
  `buildGun` 0.7-0.9 s. `smoothNormals` alone 0.96-1.09 s: a string key per corner, made twice,
  and a Map of arrays.
- **After:** `build` 0.26-0.64 s and `tri` 0.19-0.36 s (three loads). `smoothNormals` chains the
  corners of a place through an open-addressed table of numbers; `tri` has index loops in place
  of array destructuring, which goes through the iterator protocol in unoptimized code.
- In Deno, cold: the players 516 to 262 ms, the guns 440 to 278 ms.

Every mesh is the same bytes (data, positions and normals hashed before and after): the 12
player meshes, 87 gun meshes with and without silencers, the defuser and the C4's glint, arms
and hands, the mannequin, 19 effect meshes. The sums run in the same order as before.

Open, not looked into: in those loads `program` (client/gl/program.js, compiling and linking the
shaders) took 3-4 s, more than the meshes did. The headless Edge draws with the laptop's GPU
(ANGLE on Direct3D 11, read from the page), and each load had a fresh profile, so no shader
cache: a first visit's cost, not this phase's.

Not measured: a load with a warm shader cache, a phone, the frame's CPU time (the bones and the
draws did not change).

## Hands and arms through the body (2026-12-03)

The user's report from the viewer: the hostage's hands are inside his body, and the arms go
through the knees in the plant's kneel. Measured: the mesh skinned as the shader does it, then
every forearm and hand corner tested against the closed shells of the rest of the body. Corners
inside, before (the first meshes of `dea5333` give like numbers, so none of it came with the new
bodies):

| pose | inside | where |
|---|---|---|
| hostage, tied | 863 of 4,476 | the hips |
| hostage, tied, crouched | 3,373 | the hips |
| T planting | 120 | the legs |
| CT planting, defusing | 300, 304 | the legs |
| knife hold, standing | 765 | the free hand in the thigh |
| knife hold, crouched | 269 (T), 406 (CT) | the knife hand in the knee |

All 0 now, and 0 as before for the rifle (standing, crouched), a pistol crouched and the C4 in
hand. The changes are the animator's targets (`client/anim/playeranim.js`), no mesh:

- **Tied hands** are placed from the hips, turned with them, 7.6 behind and 1.9 to each side,
  and hang down from the wrists, turned so the backs of the hands face out (seen edge on, the
  fists' curl printed as two hooks). They hung from the shoulder line and pointed forward, into
  the seat.
- **The kneel** puts the knees further out (`KNEEL_KNEES`), so the arms go down between the
  knees to the bomb.
- **The knife hold's** free hand hangs 2.5 further out; crouched, the knife hand comes up ahead
  of its knee.

A test keeps these poses at 0 (a fifth of the corners sampled). Looked at in the viewer: the
hostage from behind, the side and three-quarter, standing and crouched; the plant from the front,
three-quarter and the side (T), the front and three-quarter (CT); the knife hold standing and
crouched. The planting knees now reach about 12 from the middle, past the legs' hit box.

Not looked at: the defuse in a picture (measured only), the knife hold walking and running (the
arms swing), a carried hostage, a hostage walking, anything in a game.

## Phase 6: the first-person arms

What was there (2026-12-04): each sleeve a capsule on the upper arm and a lathe on the forearm,
nothing blended at the elbow; the glove's cuff all the forearm's, while the palm is the hand's.
The rest pose bends the wrist some 70 degrees, so with the knife the cuff stood off the hand as
a black block (found by hiding one view draw at a time: it was in the sleeves' mesh), and the
hand had no wrist. The palm was a rounded box.

Now (`client/models/arms.js`):

- **Sleeve.** One tube from the shoulder to the wrist, blended across the elbow, 16 sides: a
  forearm deeper than wide below the elbow, tapering to the cuff. Two zones a 255th of a color
  apart, the upper and lower halves, so the ink draws the seams along the arm (as on the
  player models; the split is at the tube's mid-height corners, so every quad is all one zone:
  split a little lower, each quad's two triangles took different zones, a sawtooth).
- **Cuff.** The T's jacket cuff with a tab and a button, the CT's darker knit cuff.
- **Wrist.** The glove's cuff runs from inside the sleeve's end onto the heel of the hand and
  is blended across the wrist: it bends with the hand. A strap across it.
- **Hand.** The back of the hand widens from the wrist to the knuckles (the players' hand),
  within the rounded box it was. Fingers, thumbs and the per-gun fit (`handshape.js`) are
  untouched, and so are the players' meshes.
- **CT.** The knuckle pad and the wrist strap in grey (black on a black gun, the hand had no
  shape).

Tried and dropped: a ball of the thumb on the palm's side (it went into grenades, the C4 and
the bullpups' stocks: the right hand's count below rose from 3,526 to 3,930); an elbow pad on
the CT (216 triangles, in no view that was looked at).

Numbers: sleeves 840 -> 1,160 (T) and 896 (CT) triangles of the tests' 1,200, a hand 1,016 ->
824 of 1,100; a hand builds in 10 ms cold in Deno, as before. Corners inside the gun at rest (a
third of all corners, summed over every weapon and both teams; fingers lie on the guns, so it
is never 0): the left hand 3,608 -> 2,828, the right 3,526 -> 3,494, the sleeves 140 -> 274.
The sleeves' are not like for like: the wrist's end of the glove's cuff was the palm's box
before (the left hand's count), and the wrist has more corners now; what is new there is the
cuff bending with the hand: 12 corners into the C4's sides, 13 and 20 more into the AUG's and the P90's stocks.

Checked through a headless Edge, both teams: in a demo practice the rifle at rest and in both
inspect looks, pistol and its inspect, knife and its inspect, a grenade, the Dual Berettas, the
rifle in the left hand (`cl_righthand 0`); in the sandbox a rifle's reload (the off hand is out
of view at its middle), a shotgun and the C4 in hand. Not looked at: a shotgun loading shell by
shell, the flashbang's open shield hand, the C4's plant, the view through a spectated player's
eyes, a phone's narrow view.

## The seat, crouched and kneeling

Reported by the user (2026-12-04): crouched or planting, the seat looked like a diaper. The
hips are a shell on the pelvis alone, and its round lower end reached z 29.6, 7 under the hip
joints (36.5); a thigh is 4.6 deep there. Standing, the legs hide it; with the thighs folded
forward it stayed where it was and hung under and behind them, from the side and from behind.

Now the shell's lowest section is at 35 (6.1 across, 3.9 deep; it was 33.5, 6.5 and 4.3) and it
ends flat in a small crotch at 33.6 (`CROTCH` in `client/models/players.js`), just under the
legs' tops; the section at 37 is 7.0 by 4.7 (7.2 by 4.9). All three figures and all three mesh
levels. Standing, the legs' tubes meet at the middle from 31 up, so no gap shows from the front
or from behind. What is left behind a crouched figure's hips is the top of the thighs' own
tubes, blended from the pelvis to the thigh, as a man's seat.

Checked in the viewer: the CT crouched from the side and from behind, kneeling to plant from
the side and from behind, standing from behind, running from the side; the T crouched from the
side and standing from the front. Not looked at: the hostage, the far mesh, a collapsed body,
anything in a game.

## Phase 7: variants

A team was one man five times. Each team now has three looks (`VARIANTS`, `lookOf`,
`variantOf` in `client/models/players.js`): the first the one before, the others the same kit
in other colors of real-world gear.

| | look 0 | look 1 | look 2 |
|---|---|---|---|
| T | olive jacket, tan trousers | brown jacket, olive trousers, a darker skin | sand jacket, dark brown trousers, a dark skin |
| CT | grey carrier, dark gloves and boots | carrier, pouches, pads, helmet and ear cups in ranger green | coyote gloves and boots, a lighter shirt |

- **Colors only.** The shapes, bones, hit boxes and triangle counts are one set (a test compares
  the bytes: only color bytes differ), so every geometry test covers every look, and a look is
  the same on the near, middle and far meshes: nothing appears at a mesh switch.
- **The team's read stays.** The T's red wrap and tan-to-brown cloth, the CT's blue and grey
  carrier: checked on the 60 px sheets (`players.html?sheet=60&variant=1`).
- **Ink ids.** A look's colors make ids of their own, so the zone test runs for every look; it
  moved the coyote gloves' blue a 255th and the lighter shirt's by one (two parts that share an
  id have no line between them).
- **Who gets which.** `variantOf(id)`: the player's slot modulo 3, on the client; nothing is
  sent. Five players of a team get all three whether their slots are a block or every other
  one. The hostage has one look.
- **First person.** The sleeves, gloves and fingers are the same look's (`buildArms` and
  `buildHand` take the variant; a look's arms and hands are built at their first use, as each
  gun's hands are), through a spectated player's eyes too.
- **When they are built.** The page's start builds the first look only, as before. The other 18
  meshes (two looks, three levels, the CT with and without his helmet) are built in a
  worker (`client/meshworker.js`; 5-40 ms each on a laptop, `PlayerModels.addBody` takes them), and
  so are a look's hands for every weapon once it is first drawn; a player whose look is not there yet is drawn in the first one.

Bench (the nine bots 300 units off, a mix of looks): models / world 0.63 middle, 0.71 near,
0.28 far, as before within its noise. The first look's meshes are the same bytes as before.

Checked: the three looks of both teams in the viewer from the front and behind, the 60 px
sheets, a 5v5 practice's row of bots (all six looks in it), the first-person arms with looks
1 and 2 forced (the T's sand sleeve with the knife, the CT's coyote glove on a pistol). Known
limit: the open hand that shields the eyes from a flashbang is always the first look's. Not
looked at: spectating through a variant's eyes, a game entered by its
address at once (the 18 builds then fall in its first two seconds).

## Phase 8: the CT's colors, the jump, the backpedal

- **The CT was one dark mass.** Carrier, balaclava, gloves, boots, holster and rifle were all
  near black, and a shade of 0.6 on near black shows nothing. He is now told apart by hue and
  value (`CT_LOOK`): a blue uniform, a grey carrier with lighter pouches, a navy balaclava under
  black goggles, dark gloves and boots, and the black gun darkest. His hue is further from the
  T's reds and browns, also through a filter for red-green color blindness. Colors only, in all three looks;
  the first-person sleeves and gloves follow. The shader was not touched: the tones show now.
- **Ink ids.** With the parts close in color, several shared an id (no line between them). The
  values were nudged by a few 255ths until none does, and a test checks it for every look,
  with the helmet and with the cap.
- **Backpedalling** played the run's lift backwards, a thigh up to the horizontal: a goose step. The
  feet rise 0.6 less (`LIFT_BACK`).
- **Jumping** was a half squat on both feet. The left knee comes up, the right leg trails with
  its toes down (`AIR_X`, `AIR_Z`, `AIR_TOES`); landing, the hips give 3.5 units for 0.28 s
  (`LAND_DIP`, not on the run; the head drops 3.6, a run's stride 4), and the feet go down at once, where they hung over the floor.
- **The hostage** looks afraid (his brows' inner ends up) and his hair is parted over a higher forehead.
- **Tried and dropped: a flinch when hit.** The chest turning 9 degrees did not show at playing
  size; turning 24 it barely did, and it took the head 1.7 units out of its place.

`after-60`, `-150` and `-400.jpg` show this phase. The bench was not run again (the triangle counts are
the same), so `after-bench.jpg` still shows the old colors.
