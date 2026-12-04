import { clamp } from './math';

/** Unified input: produces a target position in normalised tube space (-1..1) plus edge-triggered actions. */
export class Input {
  /** Normalised target position (-1..1 each axis, +y up). */
  readonly target = { x: 0, y: 0 };
  private joltQueued = false;
  private reverseQueued = false;
  private keys = new Set<string>();
  private padPrev = { jolt: false, reverse: false, pause: false };
  pauseRequested = false;
  lastDevice: 'mouse' | 'keyboard' | 'gamepad' = 'mouse';

  constructor(el: HTMLElement) {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      // Map the central 80% of the screen to the full tube so edges are reachable.
      this.target.x = clamp((((e.clientX - r.left) / r.width) * 2 - 1) / 0.8, -1, 1);
      this.target.y = clamp(-(((e.clientY - r.top) / r.height) * 2 - 1) / 0.8, -1, 1);
      this.lastDevice = 'mouse';
    });
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.joltQueued = true;
      if (e.button === 2) this.reverseQueued = true;
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.joltQueued = true;
      if (e.code === 'Space' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
        this.reverseQueued = true;
        e.preventDefault();
      }
      if (e.code === 'Escape' || e.code === 'KeyP') this.pauseRequested = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  update(dt: number, rate: number) {
    const k = this.keys;
    const kx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const ky = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    if (kx || ky) {
      this.target.x = clamp(this.target.x + kx * rate * 0.25 * dt, -1, 1);
      this.target.y = clamp(this.target.y + ky * rate * 0.25 * dt, -1, 1);
      this.lastDevice = 'keyboard';
    }

    const pad = navigator.getGamepads?.().find((p) => p && p.connected);
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      if (Math.hypot(ax, ay) > 0.15) {
        // Stick acts as absolute position, like the mouse.
        this.target.x = clamp(ax, -1, 1);
        this.target.y = clamp(-ay, -1, 1);
        this.lastDevice = 'gamepad';
      } else if (this.lastDevice === 'gamepad') {
        this.target.x *= 0.9;
        this.target.y *= 0.9;
      }
      const jolt = (pad.buttons[7]?.value ?? 0) > 0.5 || !!pad.buttons[0]?.pressed;
      const reverse = (pad.buttons[6]?.value ?? 0) > 0.5 || !!pad.buttons[1]?.pressed;
      const pause = !!pad.buttons[9]?.pressed;
      if (jolt && !this.padPrev.jolt) this.joltQueued = true;
      if (reverse && !this.padPrev.reverse) this.reverseQueued = true;
      if (pause && !this.padPrev.pause) this.pauseRequested = true;
      this.padPrev = { jolt, reverse, pause };
    }
  }

  consume() {
    const r = { jolt: this.joltQueued, reverse: this.reverseQueued };
    this.joltQueued = false;
    this.reverseQueued = false;
    return r;
  }
}
