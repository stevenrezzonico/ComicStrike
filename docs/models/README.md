# Player models: measures and pictures

The T and CT models (`client/models/players.js`) are judged three ways before and after a change:

- **The sheet.** `client/players.html?sheet=60|150|400` shows both teams as a game prints them on a
  1080-line screen when they stand that many pixels tall. Each is seen from the front, three-quarter,
  side and back, plus crouched, and once more with the other mesh (the game draws the far mesh past
  520 units, so the 60 px sheet uses it and shows the near one extra). The figures are drawn as the game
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
  - It runs `benchmark 10 passes` with the near meshes, then again with `r_lod_dist 0` (all far meshes).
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

Sheets: [60 px](after-60.jpg), [150 px](after-150.jpg), [400 px](after-400.jpg); bench view:
[after-bench.jpg](after-bench.jpg). The skeleton is unchanged (choice B1: mesh only), so no hold,
animation or hit box moved.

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

- **The shoulders are too high and too wide.** The joints are 22 % wider apart than a man's and about
  2 units too high: the top of the deltoid reaches the chin (a man's shoulder top is ~3.5 units under
  it at this scale), so the figures have almost no neck. Moving the joints down and in (choice B2)
  changes the skeleton: every hold and the arm clearance tests need tuning again.
- **The left hand on a rifle** closes on the handguard from the side. A hand cupped under it needs the
  animator: it puts the left wrist itself on the gun's support point, where the palm should be.
- **The right hand's place on a rifle's grip** is a compromise: a real hand sits lower, the index
  finger at the trigger. The animator puts every held thing at one place in the palm, so a hand that
  low would drop off a grenade and the knife. The knife's handle comes out of the fist's front
  between thumb and index finger, as the hold points the knife along the forearm.
