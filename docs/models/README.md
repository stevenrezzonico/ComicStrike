# Player models: measures and pictures

The T and CT models (`client/models/players.js`) are judged three ways before and after a change:

- **The sheet.** `client/players.html?sheet=60|150|400` shows both teams as a game prints them on a
  1080-line screen when they stand that many pixels tall. Each is seen from the front, three-quarter,
  side and back, plus crouched and as the far mesh. The camera stands at a standing eye's height and
  at the distance the game's fov needs for that size: 864 units for 60 px, 346 for 150, 130 for 400.
  So the print's distance rules act as in a game.
  - `deno run --allow-run --allow-net --allow-env --allow-read --allow-write tools/model_sheet.js <label>`
    saves them as `<label>-60.jpg`, `-150.jpg` and `-400.jpg` here, through a headless Edge. The dev
    server must be running. The 60 and 150 px sheets are magnified 4 and 2.4 times.
- **The GPU cost.** The same tool with `--bench` plays the fixed 5v5 view: a competitive practice on
  de_dust2, frozen at the CT spawn, at 1280 x 720 and render scale 1. The nine bots stand in a row about
  300 units ahead (`bot_place all`), and every frame is drawn 20 times.
  - It runs `benchmark 10 passes` with the near meshes, then again with `r_lod_dist 0` (all far meshes).
  - It saves the measured view as `<label>-bench.jpg`.
  - Compare the models pass as a share of the world pass (no model change touches the world pass):
    absolute times drift up to 3x between runs on the laptop.
- **The proportions.** `deno run --allow-read tools/model_measure.js` measures the meshes in their bind
  pose against a man's proportions, as shares of the height to the crown. The man's numbers are approx.
  means of US Army men (ANSUR II) and Drillis and Contini's segment lengths. The models wear clothes, so
  widths a little over 1 are right; "!" marks a ratio under 0.8 or over 1.3.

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

GPU per drawing at the bench view (Iris Xe, headless Edge, one run each):

| | world | models | models / world |
|---|---|---|---|
| near meshes | 0.40 ms | 0.26 ms | 0.65 |
| far meshes | 0.41 ms | 0.11 ms | 0.27 |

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

- **At 60 px (about 860 units, a long sightline) the upper bodies print almost black.** The trousers and
  the T's red head carry the team. From behind, the vest's own color shows, so the ink of the arms and
  gun crossing the chest is the likely cause, not the colors alone. This is not yet confirmed.
- **The arms and lower legs are about 1.5 times a man's width**, more than clothes explain. The forearm is
  as thick as the upper arm, and the wrist cuffs are nearly twice a wrist's width.
- **The shoulders are 22 % too wide at the joints themselves** (the skeleton: `arm_upper` at y ±9.75),
  35 % across the deltoids. Slimmer deltoids and arms can bring the outline to about 1.2. Below that the
  joints must move (choice B2 of the plan), which re-tunes the holds and their clearance tests.
- **The feet are 16 % short**, and the forearm 14 % long against an upper arm 7 % short (the elbow sits
  high).
- **The head, the waist, the thighs and the leg lengths are about right.**
- **The near mesh costs about 2.4 times the far one**: 0.26 against 0.11 ms for nine figures.
