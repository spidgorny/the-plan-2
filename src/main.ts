import { config } from './config';
import { createDebug } from './debug/debug';
import { Game } from './game';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 1) || 1;
const game = new Game(document.getElementById('game') as HTMLCanvasElement, document.getElementById('overlay')!, {
  seed,
  endless: params.has('endless'),
  start: Math.max(0, Number(params.get('start') ?? 0) || 0),
  god: params.has('god'),
});
if (params.has('rain')) config.atmosphere.rain = Math.min(1, Number(params.get('rain')) || 1);
const debug = params.has('debug') ? createDebug(game) : null;

let last = performance.now();
function frame(now: number) {
  const dt = (now - last) / 1000;
  last = now;
  game.update(dt);
  debug?.(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) game.setPaused(true);
});

(window as unknown as { kaikaku: Game }).kaikaku = game;
(window as unknown as { kaikakuConfig: typeof config }).kaikakuConfig = config;
