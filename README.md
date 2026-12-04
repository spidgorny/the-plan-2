# Kaikaku — chapter one (test build)

Atmospheric 3D fly game. Vite + TypeScript + Three.js.

    npm install
    npm run dev      # http://localhost:5173
    npm test
    npm run build

## GitHub Pages

`.github/workflows/pages.yml` installs dependencies, runs tests, builds, and
deploys on every branch push (or manually from Actions). Each deployment replaces
the same site, including pushes to feature branches.

Once this folder is pushed to a GitHub repository, select **Settings > Pages >
Build and deployment > Source: GitHub Actions**. If the `github-pages` environment
restricts deployment branches, allow all branches there to deploy every push.
The repository must support Pages, and its Actions settings must allow these actions.

The workflow derives Vite's base path from Pages, so both repository sites
(`/repository-name/`) and root/custom-domain sites work, including the optional
music track. The deployment job reports the live URL after it succeeds.

## Controls
- Mouse position steers the fly (absolute) · WASD/arrows · gamepad left stick
- LMB / Shift: jolt forward · RMB / Space / Ctrl: reverse · gamepad triggers/face buttons
- Esc / P / Start: pause

## URL flags
`?debug` (lil-gui tuning) · `?seed=N` · `?start=S` (distance) · `?god` (no collisions) · `?endless`

## Music
Drop a track at `public/audio/chapter1.mp3`. Otherwise the generative piano plays.

## Visuals

- Trees and foliage are grown procedurally (`src/world/tree.ts`): recursive limbs with tropism, golden-angle branching and pipe-model taper, then pruned so the flight path stays clear.
- Fog is exp2 fog that varies with world-space noise and thickens near the ground (`src/fx/fog.ts`). The fog is also volumetric-looking: its colour depends on view direction and depth (a pale glow ahead and above, near-black at the floor and edges, near fog dim and deep fog luminous). On top of that come mist clouds, light shafts and ranks of distant conifer silhouettes that fade into brighter fog with depth.
- Depth of field is very shallow. Tune it live in the debug panel: `fogDensity`, `dofRange`, `bokehScale` and `mist`.
- Collisions: woody branches knock the fly into a tumble (three in 20 s and it faints). Twigs and leaves snap it aside and slow it down. Near misses buffet the fly with turbulence. `?god` turns all of this off.
- Wind (`src/fx/wind.ts`): gusts sway branches and flutter leaves and grass. They also carry dust and falling leaves. The fly's wake ruffles nearby foliage. Debug sliders: `wind`, `wind push`, `near-miss buffet`.
- Foreground framing (`src/world/foreground.ts`): dark, heavily blurred leaf sprays hang just in front of the lens at the screen edges and slide outward as you fly. They live in camera space, so they never touch the fly or its path. Debug slider: `foreground`.
- Forest life (`src/world/life.ts`), purely for mood and never collidable: blinking fireflies drifting over the grass, gnat swarms, fluttering moths and, every 15–30 s, a fox. The fox is a giant at the fly's scale. It pads through the ground mist beside the path, sometimes stops to watch you pass, then fades away. Debug: `life` slider and a `summon fox` button.
- Creature sounds (`src/audio/creatures.ts`): forest life is heard only while it's on screen. Pan follows its screen position and volume fades with fog depth. Moths flutter papery wings, gnat clouds whine, and fireflies tick faintly as they light. The fox pads softly through the grass and huffs when it stops to watch. Falling leaves whisper, with a dry tick each time one tumbles over.
- Rain (`src/fx/rain.ts`): streaks slant with the wind, the fog thickens and darkens, and a hiss bed plays with scattered drips. Fly-scale drops fall through the path. One hitting the fly knocks it down and slows it, but doesn't count toward fainting. Off in Chapter 1. In endless mode, showers come and go after s≈1200. Force it with `?rain` (or `?rain=0.5`) or the debug `rain` slider.
- Dragonflies (`src/world/dragonfly.ts`): a predator that rises out of the fog ahead and hovers, watching you. It freezes for a beat (the tell, while its drone rises in pitch), then lunges straight through where you were. Move after the freeze to dodge. A hit counts like a branch hit, and a near miss slams you with its wake. It makes 2–3 passes, then leaves. They are off in Chapter 1 and appear in endless mode past s≈600, becoming more frequent with distance. Debug: a `dragonfly` folder with tuning sliders and `summon dragonfly`.
