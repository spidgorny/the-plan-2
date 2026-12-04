import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { createFlight, HitTracker, startTumble, stepFlight } from '../src/fly/flight';

const none = { jolt: false, reverse: false };
const run = (st: ReturnType<typeof createFlight>, seconds: number, input = none) => {
  for (let t = 0; t < seconds; t += 1 / 60) stepFlight(st, input, 1 / 60);
};

describe('flight', () => {
  it('cruises at base speed', () => {
    const st = createFlight();
    run(st, 2);
    expect(st.speed).toBeCloseTo(config.flight.baseSpeed, 3);
  });

  it('jolt speeds up, costs energy and returns to base speed', () => {
    const st = createFlight();
    expect(stepFlight(st, { jolt: true, reverse: false }, 1 / 60)).toBe('jolt');
    expect(st.energy).toBeCloseTo(1 - config.flight.joltCost);
    run(st, 0.4);
    expect(st.speed).toBeGreaterThan(config.flight.baseSpeed * 1.5);
    run(st, 3);
    expect(st.mode).toBe('cruise');
    expect(st.speed).toBeCloseTo(config.flight.baseSpeed, 1);
  });

  it('reverse moves backwards briefly, then forward again', () => {
    const st = createFlight();
    stepFlight(st, { jolt: false, reverse: true }, 1 / 60);
    run(st, 0.8);
    expect(st.speed).toBeLessThan(0);
    run(st, 3);
    expect(st.speed).toBeGreaterThan(config.flight.baseSpeed * 0.9);
  });

  it('cannot act without energy, and energy refills', () => {
    const st = createFlight();
    st.energy = 0.1;
    expect(stepFlight(st, { jolt: true, reverse: false }, 1 / 60)).toBeNull();
    run(st, 5);
    expect(st.energy).toBe(1);
  });

  it('tumble knocks back then recovers', () => {
    const st = createFlight();
    startTumble(st);
    expect(st.speed).toBeLessThan(0);
    expect(stepFlight(st, { jolt: true, reverse: false }, 1 / 60)).toBeNull();
    run(st, config.flight.tumbleDuration + 3);
    expect(st.mode).toBe('cruise');
    expect(st.speed).toBeGreaterThan(config.flight.baseSpeed * 0.9);
  });
});

describe('HitTracker', () => {
  it('faints on the third hit inside the window', () => {
    const h = new HitTracker();
    expect(h.hit(0)).toBe(false);
    expect(h.hit(5)).toBe(false);
    expect(h.hit(10)).toBe(true);
  });

  it('forgets hits outside the window', () => {
    const h = new HitTracker();
    h.hit(0);
    h.hit(5);
    expect(h.hit(30)).toBe(false);
  });
});
