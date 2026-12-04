import GUI from 'lil-gui';
import { config } from '../config';
import type { Game } from '../game';

export function createDebug(game: Game) {
  const gui = new GUI({ title: 'kaikaku · debug' });
  const stats = { fps: 0, s: 0, beat: '', speed: 0, energy: 0, gap: 0, mode: '' };
  const live = gui.addFolder('live');
  for (const k of Object.keys(stats) as (keyof typeof stats)[]) live.add(stats, k).listen().disable();

  const f = gui.addFolder('flight');
  f.add(config.flight, 'baseSpeed', 2, 20);
  f.add(config.flight, 'joltSpeed', 5, 40);
  f.add(config.flight, 'reverseSpeed', -20, 0);
  f.add(config.flight, 'joltDuration', 0.1, 2);
  f.add(config.flight, 'reverseDuration', 0.2, 4);
  f.add(config.flight, 'joltCost', 0, 1);
  f.add(config.flight, 'reverseCost', 0, 1);
  f.add(config.flight, 'energyRefillPerSec', 0.05, 2);
  f.add(config.flight, 'tumbleDuration', 0.2, 4);
  f.add(config.flight, 'tumbleKnockback', -20, 0);

  const h = gui.addFolder('handling');
  h.add(config.handling, 'stiffness', 2, 80);
  h.add(config.handling, 'damping', 0.5, 20);
  h.add(config.handling, 'wobble', 0, 0.3);
  h.add(config.handling, 'bank', 0, 0.5);
  h.add(config.tube, 'halfWidth', 1, 8);
  h.add(config.tube, 'halfHeight', 1, 6);

  const c = gui.addFolder('camera');
  c.add(config.camera, 'distance', 2, 12);
  c.add(config.camera, 'height', -1, 4);
  c.add(config.camera, 'lag', 0.5, 20);
  c.add(config.camera, 'fov', 30, 100);
  c.add(config.camera, 'joltFov', 30, 110);
  c.add(config.camera, 'reverseFov', 30, 100);

  const a = gui.addFolder('atmosphere');
  a.addColor(config.atmosphere, 'fogColor');
  a.add(config.atmosphere, 'fogDensity', 0, 0.15);
  a.add(config.atmosphere, 'dofRange', 0.5, 20);
  a.add(config.atmosphere, 'bokehScale', 0, 20);
  a.add(config.atmosphere, 'bloomIntensity', 0, 4);
  a.add(config.atmosphere, 'vignetteDarkness', 0, 1);
  a.add(config.atmosphere, 'mist', 0, 2);
  a.add(config.atmosphere, 'foreground', 0, 2);
  a.add(config.atmosphere, 'life', 0, 2);
  a.add({ fox: () => game.life.summonFox() }, 'fox').name('summon fox');
  a.add(config.atmosphere, 'rain', 0, 1);
  a.add(config.rain, 'dropsPerSec', 0, 6).name('rain drops/s');

  const d = gui.addFolder('dragonfly');
  d.add(config.dragonfly, 'hoverTime', 0.5, 6);
  d.add(config.dragonfly, 'tellTime', 0.2, 2);
  d.add(config.dragonfly, 'lungeSpeed', 4, 30);
  d.add(config.dragonfly, 'hitRadius', 0.05, 0.4);
  d.add(config.dragonfly, 'cooldown', 3, 60);
  d.add({ summon: () => game.dragonfly.summon() }, 'summon').name('summon dragonfly');
  a.add(config.wind, 'strength', 0, 3).name('wind');
  a.add(config.wind, 'flyPush', 0, 2).name('wind push');

  const x = gui.addFolder('hits');
  x.add(config.hits, 'flyRadius', 0.02, 0.5);
  x.add(config.hits, 'buffet', 0, 3).name('near-miss buffet');
  x.add(config.hits, 'faintHits', 1, 10, 1);
  x.add(config.hits, 'faintWindow', 1, 60);
  x.add(config.hits, 'nearMissMargin', 0, 2);

  [f, h, c, a, x].forEach((folder) => folder.close());

  let frames = 0;
  let acc = 0;
  return (dt: number) => {
    frames++;
    acc += dt;
    if (acc > 0.5) {
      stats.fps = Math.round(frames / acc);
      frames = 0;
      acc = 0;
    }
    stats.s = Math.round(game.s);
    stats.beat = game.beatName;
    stats.speed = +game.flight.speed.toFixed(2);
    stats.energy = +game.flight.energy.toFixed(2);
    stats.gap = Number.isFinite(game.lastGap) ? +game.lastGap.toFixed(2) : 99;
    stats.mode = game.flight.mode;
  };
}
