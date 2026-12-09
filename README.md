# Sky Combat

A 3D aerial runner for [start.ng](https://start.ng). Switch lanes, follow coin trails,
dodge cliffs and missiles, and take on the Storm Carrier.

Choose **Start runner course** to play. The jet flies forward automatically. Tap
`A` / `D` or the horizontal arrows to switch lanes, and `W` / `S` or the vertical arrows
to change height. Hold `Space` to fire and press `M` for a missile. On a phone, swipe
to steer and use the **Fire** and **Missile** buttons. `P`, `Escape`, or **Pause** pauses the run.

Follow the opening trail through the centre, then move into the right-hand gap.
Milestones award coins as the pace increases, and the Storm Carrier first appears
just after 2 km. Completing a run banks coins for the hangar and weapon shop and
saves a runner best on this device. The start.ng leaderboard ranks classic free
flight, which players can launch from the **Free-flight leaderboard** screen.

> **The aircraft is temporary artwork.** No licensed model is available yet — the obvious
> sources were checked and none of them has a detailed fighter under a licence this project
> can use (the findings are in [docs/ASSETS.md](docs/ASSETS.md)) — and start.ng cannot serve
> `.glb`/`.gltf` files anyway, so the airframes are generated in code. They are complete,
> fully-modelled shapes rather than placeholder primitives, but they are still a stand-in,
> and the main menu says so. A licensed model drops in with no code changes.

---

## Free-flight controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Climb / dive | `W` / `S` or `↑` / `↓` | Drag the stick up / down |
| Turn left / right | `A` / `D` or `←` / `→` | Drag the stick left / right |
| Rudder (fine aiming) | `Q` / `E` | — |
| Fire | `Space` | Fire button |
| Boost | `Shift` | Boost button |
| Pause / resume | `P` or `Escape` | Pause button |

Use **Sound** in the main menu or pause screen to mute the game. The preference is saved in this browser.

The throttle is automatic: the aircraft holds a cruise setting and `Shift` is the
afterburner. Left and right start a turn immediately and bank the jet with it.
Climb and dive follow the horizon even in a bank. Brief taps make small corrections.
Releasing the controls levels the aircraft on its new heading.

The on-screen controls appear automatically on a coarse-pointer device, or when the
page is opened with `?touch`. On a laptop with a touchscreen they appear the first time
a finger is used.

## Flight area

The aircraft is held inside a play area rather than fenced in by an invisible wall:

- a **floor** at 60 m and a **ceiling** at 1800 m, which ease the nose back up or down
  inside the last 130 m;
- a **soft edge** at 3400 m from the centre, which turns the aircraft back toward the
  middle, and a hard limit at 4200 m as the last resort.

The HUD tells you when a limit is being pushed against. Nothing teleports.

## The fight

Fictional arcade dogfighting. There are three enemy aircraft (Wasp, Kite and Ember), a gun,
and tethered balloons to fly around. Nothing here models a real air force.

- **First encounter.** Follow the gold coin trail. A hostile fighter approaches
  after about four seconds, and an amber-marked balloon appears shortly afterward.
- **Shoot the red target.** Turn toward its brackets. When the reticle lights up,
  hold **Space** or **Fire**. The cannon helps lead a nearby target inside its aiming cone.
- **Under fire.** Red tracers are incoming shots. Turn away to evade them. Give tethered
  balloons a wide berth. A hit lights the reticle, and the HUD names the aircraft you shoot down.
- **The run ends** when the hull reaches zero or the tank runs dry, and the summary reports
  distance, your best distance, kills, coins, score, time, shots fired and accuracy — with a
  title that says which of the two happened.

**Nothing is allocated while the fight runs.** Enemies, hazards, shots and hit flashes are
all fixed pools created at start-up, and a shot or an enemy that is done is handed straight
back. `docs/COMBAT.md` has the details, including the three rules that make a duplicate score
event structurally impossible.

## Coins, fuel and power-ups

What the run collects, all of it pooled on the same recycled-grid principle as the fight.

- **Coins** start with a straight trail of six ahead of the aircraft. Later trails
  come in lines, short arcs and shallow slaloms. The gold marker shows the nearest
  coin ahead and points toward it off-screen. A close pass pulls coins in toward the jet.
- **Fuel** burns faster with the throttle open and far faster on boost: a full tank is about
  111 s at full throttle and 247 s at idle. It is clamped to `0…1` in both directions, shown
  as a bar that turns amber below a quarter, and an empty tank ends the run — calling the
  same "end it once" path a hull loss uses.
- **Power-ups** fill two slots: a **speed boost** (×1.3 ceiling, 12 s) and **heavy rounds**
  (×2.2 damage and a visibly longer, colder tracer, 10 s). Collecting the same one again
  refreshes it to full rather than stacking; different ones run their own clocks. The HUD
  shows a chip per effect with its countdown, and the chip leaves with the effect because the
  chip only ever reads the state.

Both canisters and orbs stand under a coloured beacon, so they can be found from the far end
of their roughly 1 km spawn range: amber for fuel, the power-up's own colour for an orb.

Every fixed step the game sets the aircraft and the gun to match the power-up clocks, instead
of switching effects on from one event and off from another — so a missed event cannot leave
a boost running or the gun loaded after a run has ended. A new run inherits none of it.

`docs/PICKUPS.md` has the numbers, the pooling budgets and the exact rules.

## The run

One flight, from the button to the summary, is a run. `docs/RUN.md` has the whole life of it;
the short version:

- **States** include the menu, flight, pause, results, hangar and shop. A tiny state machine allows only the legal moves
  between them, so a stray key press or a burst of collisions cannot skip a screen or show two
  summaries.
- **Distance ranks flights**, and it is the flight model's own speed integrated on the fixed 60 Hz
  step: the same second of flight covers the same ground at 30 fps and at 240. The number is
  frozen the moment the run ends, so it does not creep up while the wreck coasts behind the
  panel.
- **The fight gets harder with distance**, not with the clock: the first 1 200 m hold the easiest
  setting flat, then a smoothstep ramp over 12 km takes enemies from one every 4.6 s to one every
  2.65 s, and balloons from one every 3.4 s to one every 2.2 s. No step in the
  curve is bigger than the one before it — a unit test walks the ramp in 20 m increments.
- **Pause freezes everything** — position, fuel, distance, the power-up clocks, the enemies and
  their shots — while the scene keeps rendering. Resuming does not fast-forward, and pause never
  creates a second animation loop.
- **Game over happens once.** Hull loss and an empty tank share one door, which freezes the
  run's numbers, ends the power-up effects, stops the fight and reports once with a reason
  (`Out of fuel` or `Aircraft destroyed`). The summary shows distance, your best, enemies
  defeated, coins, score, time and accuracy; **Fly again** starts clean, keeps the record, and
  adds no listeners.
- **Your best distance is kept** in `localStorage`, shown on the menu, in the HUD once you pass
  it and on the summary, and never lowered. It is per browser. The start.ng leaderboard keeps your best ranked flight separately.

## Hangar and weapon shop

- **Bank coins.** The wallet receives every pickup coin, 60 coins per kilometre flown (rounded down), and 75 coins per enemy defeated when a run ends on the results screen.
  Leaving or restarting a flight from pause abandons that flight's payout.
- **Choose an aircraft.** Preview Falcon, Viper, Titan and Phantom and compare their speed,
  agility, armour and fuel ratings. Falcon is free. Unlocking an aircraft equips it for the
  next flight, and switching between owned aircraft is free.
- **Choose a cannon.** The standard cannon is free. The rapid cannon trades damage per hit
  for a higher fire rate, while the heavy cannon trades fire rate for bigger hits. Either can
  be used with any aircraft, and the heavy rounds pickup still boosts the equipped cannon.
- **Keep your loadout.** The wallet, unlocks and equipped items use a versioned local profile.
  The previous best-distance record still works. If the browser blocks storage, progress
  lasts for the current session.

## Ranked flights

On start.ng, your pilot card shows your character and account. Start a flight while
signed in to submit its distance, collected coins and shootdowns when it ends.
Distance ranks first, with coins and shootdowns as tie-breakers. The leaderboard
accepts guest viewing. Guests and players outside start.ng can fly and bank coins locally.

Open **Leaderboard** from the menu or results. **Share on X** opens a post with
the finished distance and a link to the start.ng game page.

## The world

Flights start at Coastal Run and change scenery every 4 km. The route passes through
Mountain Pass, Desert Basin, Storm Front and Sunset Patrol before returning to the coast.
The HUD shows the current zone. The sky, fog, lighting and surface fade between zones,
while the recycled land and horizon swap at the midpoint. Desert Basin replaces the
water look with a dry, matte surface under layered sandstone mesas. [Scenery notes](docs/SCENERY.md)

## Visual quality

Everything you can see is generated: the game ships **no image or model files at all**.

- **Aircraft.** Lofted superellipse fuselage, real NACA-style airfoil wings with sweep,
  dihedral and taper, a bubble canopy with a frame, intake duct, petal-ribbed nozzles,
  pylons with stores, wingtip missiles, ventral fins, an air-data probe and navigation
  lights. Paint is layered the way an airframe ages: repainted panels, panel lines,
  rivets, exhaust staining, gun gas, chipped paint along the panel lines, then the
  roundel and the maintenance stencils.
- **Moving surfaces.** All-moving stabilators, flaperons on the wing's trailing edge and
  a rudder per fin, each hinged where it belongs and deflected from the flight controls
  with an actuator-like damping — differential for roll, opposite for yaw.
- **Engine.** A plume and a hot core scaled by throttle, shock diamonds and a glowing
  nozzle that light up over a third of a second with the afterburner.
- **Sky.** A gradient dome with a compressed horizon, a haze band, forward scatter around
  the sun and a sun disc; the same dome becomes the environment map, so every reflection
  in the scene matches the sky behind it.
- **Atmosphere.** A cumulus layer in one instanced draw call, recycled in a ring around
  the aircraft, plus a drifting cirrus sheet high above.
- **Land.** Low-poly islands on a deterministic grid, so the same stretch of world always
  has the same land, however you got there.
- **Water.** A long swell with a fine ripple layer that fades out with distance — fine
  detail in a tiled normal map aliases into a grating when it is viewed at a grazing angle
  from 400 m up, so it is only sampled where the screen can resolve it.

**Nothing is created while flying.** The cloud field and the terrain are fixed pools that
are recycled in place, and the acceptance test measures the scene's geometry, material and
texture counts before and after eight seconds of hard flying to prove it.

## Requirements

- **Node.js 20.19+ or 22.12+** (developed on 22.23) and npm
- A browser with WebGL2 (Chrome, Edge, Firefox, Safari)
- Nothing else. Three.js is the only runtime dependency and it is bundled locally.

## Quick start

```bash
npm install          # install dev tooling and Three.js
npm run dev          # Vite dev server at http://127.0.0.1:5173
```

## Building

```bash
npm run build        # writes the ready-to-play game into dist/
npm run serve        # serves dist/ at http://127.0.0.1:5173
```

`dist/` is **committed on purpose**: start.ng never runs a build command, so the built
game has to be in the repository. After every change, run `npm run build` and commit
the result.

## Testing

```bash
npm run test:unit         # flight model, runner course and progression, quality tiers,
                          # cloud and island layout, zone blending, collisions, the distance
                          # ramp, spawn placement, enemy patterns, the object pool, fuel, the
                          # power-up clocks, coin patterns, pickups, the odometer, the local
                          # record, assets, data
npm run smoke             # opens dist/ in headless Chrome, flies, screenshots, fails on errors
npm run test:acceptance   # browser checks: framing at six viewport shapes, resize, the WebGL
                          # failure path, keyboard and touch, pause, smoothness, the scene's
                          # resource budget, a full zone transition, the fight, coins/fuel/
                          # power-ups, replay, purchases, scenery, audio, rankings, runner boss
                          # encounters and sharing from a 320 px phone
npm test                  # all three
```

`test:acceptance` is worth knowing about: it measures where the aircraft actually lands
on screen at phone, tablet, desktop and ultrawide sizes, sampling across a full weave so
every bank angle is covered. It caught the wingtips leaving the frame on a phone while
the camera offset was a fixed distance.

It also measures the aircraft's smoothness frame by frame, with the frame-rate limit
lifted, and compares how far the jet moved with how far its own frame duration required.
That check caught a shiver that was very visible on a fast display: the simulation runs
at a fixed 60 Hz, and without interpolating between steps the jet stood still for 92% of
rendered frames and then jumped.

The smoke test writes `menu.png`, `flight.png`, `aircraft.png` and `console.log` to
`test-results/`, which is useful for reviewing a visual change without launching a
browser by hand.

## Tools

| Command | What it does |
| --- | --- |
| `npm run cover` | Renders `cover.png` (1600×1000) from the real game scene and copies it into `dist/` |
| `npm run models` | Packs any `assets/*.glb` into `public/models/*.json` for the game to load |
| `npm run models:probe` | Writes a tiny synthetic model, to verify the packed-model path works |
| `npm run startng:check` | Asks start.ng whether this repository would go live (`POST /games/check`) |
| `npm run startng:publish` | Publishes to start.ng (`POST /games/publish`) |

## Publishing

1. `npm run build` and commit `dist/`.
2. `git push` — start.ng watches the branch and updates the live game within a minute or two.
3. The first time only: `npm run startng:check`, fix anything it reports, then
   `npm run startng:publish` and open the `approve_url` it prints.

The start.ng publication name is **`sky-combat`**, with the address <https://sky-combat.start.ng>.

## Project structure

```
src/
  index.html          the page (the Vite entry — there is deliberately none at the repo root)
  main.js             boot: WebGL probe, loading screen, menu, results, automation surface
  game/               Game.js (renderer, loop, scene wiring), GameState.js, config.js, math.js
  scene/              Sky.js, Clouds.js, Terrain.js, DistantRidge.js, World.js, Lighting.js,
                      Effects.js, CameraController.js, ZoneDirector.js, zoneBlend.js,
                      scenery.js, cloudLayout.js, islandLayout.js
  aircraft/           AircraftFactory.js, PlayerAircraft.js, AircraftController.js, surfaces.js
  combat/             Combat.js, Enemies.js, Obstacles.js, Projectiles.js, Impacts.js, Pool.js,
                      collisions.js, difficulty.js, motion.js, spawn.js
  run/                RunState.js, Pickups.js, powerups.js (timers), fuel.js (burn rules),
                      pickupLayout.js (coin patterns), distance.js (the odometer),
                      progress.js (the local record)
  assets/             loft.js, textures.js, mergeStaticParts.js, modelRegistry.js, base64.js,
                      models/Fighter.js
  systems/            QualityManager.js, InputManager.js, controls.js
  audio/              synthesized engine and flight cues
  ui/                 MainMenu.js, HUD.js, PauseScreen.js, ResultsScreen.js, TouchControls.js,
                      Loading.js, FatalPanel.js, PerfReadout.js
  data/               aircraft.js, enemies.js, zones.js, powerups.js, weapons.js
  progression/        pilot wallet, owned gear and the equipped loadout
  platform/           start.ng identity, score submission, leaderboard and sharing
  styles/             main.css, screens.css, hud.css
public/               copied verbatim into dist/: startng.json, cover.png, favicon.svg, models/
assets/               source art (licensed .glb masters) — never shipped
tools/                serve, cover, pack-models, check, publish
tests/                unit, combat, run, progress, assets, content, controls, smoke, acceptance
docs/                 PLATFORM.md, ASSETS.md, SCENERY.md, COMBAT.md, PICKUPS.md, RUN.md
dist/                 the committed, ready-to-play build
```

The layout modules (`cloudLayout.js`, `islandLayout.js`), the zone blend (`zoneBlend.js`), the
surface angles (`surfaces.js`), the fuel rules, the power-up timers, the coin patterns, the
odometer, the local record and everything under `combat/` that is not a Three.js object are
deliberately pure — no renderer, no DOM — so the recycling rules, the hash grid, the hinge
signs, the collision maths, the difficulty ramp, the spawn placement, the burn rate, the pattern
shapes, the expiry of a buff, the distance rule and the record's edge cases are unit tested in
plain Node rather than eyeballed.

Six documents carry the reasoning: **[docs/PLATFORM.md](docs/PLATFORM.md)** for the start.ng
rules the project is built against, **[docs/ASSETS.md](docs/ASSETS.md)** for how the aircraft
are modelled and why no `.glb` is shipped, **[docs/SCENERY.md](docs/SCENERY.md)** for the
continuous world, **[docs/COMBAT.md](docs/COMBAT.md)** for the fight,
**[docs/PICKUPS.md](docs/PICKUPS.md)** for coins, fuel and power-ups, and
**[docs/RUN.md](docs/RUN.md)** for the run's lifecycle.

## Stages

| Stage | Scope | State |
| --- | --- | --- |
| 1 | Repository and environment inspection, architecture, asset strategy | done |
| 2 | Vite + Three.js, scene, lighting, procedural Falcon, chase camera, menu | done |
| 3 | Flight controls, banking, touch controls, flight area, engine glow | done |
| 4 | Aircraft assets and visual quality: airframe detail, materials, afterburner, sky, clouds, land, water | done |
| 5 | Environment generation and scenery zones: distant terrain, kinds, transitions | done |
| 6 | Enemies, projectiles, obstacles and combat | done |
| 7 | Coins, fuel, power-ups, and the run lifecycle: distance, difficulty, pause, game over, replay | done |
| 8 | Hangar, unlocks, weapon shop, local progression | done |
| 9 | Scenery zones art pass, audio, interface polish, optimisation | done |
| 10 | start.ng identity, profile card, leaderboard, publish | **this build** |

## Licence

MIT — see [LICENSE](LICENSE).
