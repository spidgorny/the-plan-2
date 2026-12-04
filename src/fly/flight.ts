import { config } from '../config';
import { damp } from '../core/math';

export type FlightMode = 'cruise' | 'jolt' | 'reverse' | 'tumble';

export interface FlightState {
  mode: FlightMode;
  modeTime: number;
  speed: number;
  energy: number;
}

export interface FlightInput {
  jolt: boolean;
  reverse: boolean;
}

export const createFlight = (): FlightState => ({ mode: 'cruise', modeTime: 0, speed: config.flight.baseSpeed, energy: 1 });

function enter(st: FlightState, mode: FlightMode) {
  st.mode = mode;
  st.modeTime = 0;
}

/** Advances forward-speed state. Jolt/reverse are edge-triggered requests. Returns the action started, if any. */
export function stepFlight(st: FlightState, input: FlightInput, dt: number): 'jolt' | 'reverse' | null {
  const f = config.flight;
  let started: 'jolt' | 'reverse' | null = null;
  st.modeTime += dt;

  const free = st.mode === 'cruise' || (st.mode !== 'tumble' && st.modeTime > 0.25);
  if (free && input.jolt && st.energy >= f.joltCost) {
    st.energy -= f.joltCost;
    enter(st, 'jolt');
    started = 'jolt';
  } else if (free && input.reverse && st.energy >= f.reverseCost) {
    st.energy -= f.reverseCost;
    enter(st, 'reverse');
    started = 'reverse';
  }

  if (st.mode === 'jolt' && st.modeTime >= f.joltDuration) enter(st, 'cruise');
  if (st.mode === 'reverse' && st.modeTime >= f.reverseDuration) enter(st, 'cruise');
  if (st.mode === 'tumble' && st.modeTime >= f.tumbleDuration) enter(st, 'cruise');

  let target = f.baseSpeed;
  let response = f.speedResponse;
  if (st.mode === 'jolt') {
    target = f.joltSpeed;
    response = 10;
  } else if (st.mode === 'reverse') {
    target = f.reverseSpeed;
    response = 6;
  } else if (st.mode === 'tumble') {
    target = f.baseSpeed * f.tumbleSpeedFactor;
    response = 1.5;
  }
  st.speed += (target - st.speed) * damp(response, dt);

  if (st.mode === 'cruise') st.energy = Math.min(1, st.energy + f.energyRefillPerSec * dt);
  return started;
}

export function startTumble(st: FlightState) {
  enter(st, 'tumble');
  st.speed = config.flight.tumbleKnockback;
}

/** Records a hit and reports whether the fly should faint. */
export class HitTracker {
  private times: number[] = [];

  hit(now: number): boolean {
    const { faintHits, faintWindow } = config.hits;
    this.times = this.times.filter((t) => now - t <= faintWindow);
    this.times.push(now);
    if (this.times.length >= faintHits) {
      this.times = [];
      return true;
    }
    return false;
  }

  /** 0..1 how close to fainting. */
  stress(now: number): number {
    const recent = this.times.filter((t) => now - t <= config.hits.faintWindow).length;
    return recent / config.hits.faintHits;
  }

  reset() {
    this.times = [];
  }
}
