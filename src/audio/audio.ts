import { CreatureSounds } from './creatures';

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

/**
 * Web Audio engine. Music bed is `/audio/chapter1.mp3` if present (drop in a public-domain recording),
 * otherwise a slow generative piano fallback in 3/4.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private musicFilter!: BiquadFilterNode;
  private sfx!: GainNode;
  private reverb!: ConvolverNode;
  private buzzGain!: GainNode;
  private buzzOsc!: OscillatorNode;
  private buzzOsc2!: OscillatorNode;
  private dragonGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private dripTimer = 0;
  private dragonOsc: OscillatorNode | null = null;
  private dragonPan: StereoPannerNode | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private noise!: AudioBuffer;
  private nextBeat = 0;
  private beatIndex = 0;
  private heartTimer = 0;
  heartIntensity = 0;
  private melodyRng = 1;
  muted = false;
  /** Spatial sounds for forest life and falling leaves (null until audio starts). */
  creatures: CreatureSounds | null = null;

  async start() {
    if (this.ctx) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(3.5);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.reverb.connect(wet).connect(this.master);

    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 9000;
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.0;
    this.musicBus.connect(this.musicFilter);
    this.musicFilter.connect(this.master);
    this.musicFilter.connect(this.reverb);
    this.musicBus.gain.setTargetAtTime(0.7, ctx.currentTime, 2);

    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);
    this.sfx.connect(this.reverb);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.creatures = new CreatureSounds(ctx, this.sfx, this.noise);

    // Wing buzz: two detuned saws through a bandpass, amplitude-modulated by wingbeat.
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 1.4;
    this.buzzGain = ctx.createGain();
    this.buzzGain.gain.value = 0;
    this.buzzOsc = ctx.createOscillator();
    this.buzzOsc.type = 'sawtooth';
    this.buzzOsc.frequency.value = 190;
    this.buzzOsc2 = ctx.createOscillator();
    this.buzzOsc2.type = 'sawtooth';
    this.buzzOsc2.frequency.value = 193;
    const am = ctx.createGain();
    am.gain.value = 0.6;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 23;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.4;
    lfo.connect(lfoDepth).connect(am.gain);
    this.buzzOsc.connect(bp);
    this.buzzOsc2.connect(bp);
    bp.connect(am).connect(this.buzzGain).connect(this.master);
    this.buzzOsc.start();
    this.buzzOsc2.start();
    lfo.start();

    // Dragonfly drone: low rasping saw, slow wingbeat tremolo, panned to where it hovers.
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 700;
    dlp.Q.value = 2;
    this.dragonOsc = ctx.createOscillator();
    this.dragonOsc.type = 'sawtooth';
    this.dragonOsc.frequency.value = 78;
    const dam = ctx.createGain();
    dam.gain.value = 0.55;
    const dlfo = ctx.createOscillator();
    dlfo.frequency.value = 31;
    const dlfoDepth = ctx.createGain();
    dlfoDepth.gain.value = 0.45;
    dlfo.connect(dlfoDepth).connect(dam.gain);
    this.dragonGain = ctx.createGain();
    this.dragonGain.gain.value = 0;
    this.dragonPan = ctx.createStereoPanner();
    this.dragonOsc.connect(dlp).connect(dam).connect(this.dragonGain).connect(this.dragonPan).connect(this.sfx);
    this.dragonOsc.start();
    dlfo.start();

    // Rain bed: looped noise, band-limited to a soft hiss on leaves.
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.noise;
    rainSrc.loop = true;
    const rhp = ctx.createBiquadFilter();
    rhp.type = 'highpass';
    rhp.frequency.value = 700;
    const rlp = ctx.createBiquadFilter();
    rlp.type = 'lowpass';
    rlp.frequency.value = 5200;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(rhp).connect(rlp).connect(this.rainGain).connect(this.master);
    rainSrc.start();

    this.nextBeat = ctx.currentTime + 0.5;
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}audio/chapter1.mp3`);
      if (res.ok && (res.headers.get('content-type') ?? '').includes('audio')) {
        const buf = await ctx.decodeAudioData(await res.arrayBuffer());
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(this.musicBus);
        src.start();
        this.musicSource = src;
      }
    } catch {
      /* fall back to generative music */
    }
  }

  private impulse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * seconds;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  setPaused(paused: boolean) {
    if (!this.ctx) return;
    if (paused) this.ctx.suspend();
    else this.ctx.resume();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.1);
  }

  private rand() {
    this.melodyRng = (this.melodyRng * 16807) % 2147483647;
    return this.melodyRng / 2147483647;
  }

  private piano(note: number, when: number, vel: number, decay = 3.2) {
    const ctx = this.ctx!;
    const f = midi(note);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vel, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, when + decay);
    g.connect(this.musicBus);
    [
      [1, 1],
      [2, 0.35],
      [3, 0.12],
      [4.01, 0.05],
    ].forEach(([m, a]) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * m;
      const og = ctx.createGain();
      og.gain.value = a;
      o.connect(og).connect(g);
      o.start(when);
      o.stop(when + decay + 0.1);
    });
  }

  /** Slow 3/4 waltz-like bed: bass on 1, chord on 2, sparse melody. */
  private scheduleMusic() {
    const ctx = this.ctx!;
    const beatLen = 60 / 64;
    const chords = [
      { bass: 43, chord: [59, 62, 66] },
      { bass: 50, chord: [57, 61, 66] },
      { bass: 40, chord: [59, 64, 67] },
      { bass: 45, chord: [57, 60, 64] },
    ];
    const scale = [66, 69, 71, 73, 74, 76, 78];
    while (this.nextBeat < ctx.currentTime + 0.3) {
      const bar = Math.floor(this.beatIndex / 3);
      const beat = this.beatIndex % 3;
      const ch = chords[Math.floor(bar / 2) % chords.length];
      if (beat === 0) this.piano(ch.bass, this.nextBeat, 0.22, 4);
      if (beat === 1) ch.chord.forEach((n) => this.piano(n, this.nextBeat, 0.07, 3));
      if (bar % 2 === 0 && beat === 0 && this.rand() < 0.55) {
        this.piano(scale[Math.floor(this.rand() * scale.length)], this.nextBeat + beatLen * 0.02, 0.11, 5);
      }
      this.nextBeat += beatLen;
      this.beatIndex++;
    }
  }

  private thump(when: number, vel: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(70, when);
    o.frequency.exponentialRampToValueAtTime(38, when + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vel, when + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.25);
    o.connect(g).connect(this.master);
    o.start(when);
    o.stop(when + 0.3);
  }

  private noiseBurst(when: number, dur: number, f0: number, f1: number, vel: number, q = 1) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, when);
    f.frequency.exponentialRampToValueAtTime(f1, when + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vel, when + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(when, Math.random());
    src.stop(when + dur + 0.05);
  }

  /** Branch hit: dissonant stinger, muffled music, whoosh. */
  hit() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    [55.5, 58.7, 62.2, 46.2].forEach((n, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 ? 'square' : 'sawtooth';
      o.frequency.value = midi(n);
      o.detune.setValueAtTime(0, t);
      o.detune.linearRampToValueAtTime(-120, t + 1.6);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
      o.connect(g).connect(this.sfx);
      o.start(t);
      o.stop(t + 1.9);
    });
    this.noiseBurst(t, 0.7, 3000, 250, 0.35, 0.8);
    this.thump(t, 0.9);
    this.musicFilter.frequency.cancelScheduledValues(t);
    this.musicFilter.frequency.setValueAtTime(350, t);
    this.musicFilter.frequency.exponentialRampToValueAtTime(9000, t + 3.5);
    this.musicSource?.detune.setValueAtTime(-60, t);
    this.musicSource?.detune.linearRampToValueAtTime(0, t + 3);
    this.heartIntensity = 1;
  }

  /** Air rushing past a near miss. */
  whoosh(k: number) {
    if (!this.ctx) return;
    this.noiseBurst(this.ctx.currentTime, 0.55, 350, 1600, Math.min(0.2, 0.05 + 0.12 * k), 0.8);
  }

  /** Dragonfly drone level (0..1), stereo pan (-1..1) and agitation (0..1, raises pitch). */
  dragon(level: number, pan: number, agitation: number) {
    const ctx = this.ctx;
    if (!ctx || !this.dragonGain || !this.dragonOsc || !this.dragonPan) return;
    const t = ctx.currentTime;
    this.dragonGain.gain.setTargetAtTime(level * level * 0.09, t, 0.12);
    this.dragonOsc.frequency.setTargetAtTime(78 + agitation * 34, t, 0.15);
    this.dragonPan.pan.setTargetAtTime(pan * 0.8, t, 0.1);
  }

  /** Rain intensity 0..1: hiss level plus scattered drips on nearby leaves. */
  rain(level: number, dt: number) {
    const ctx = this.ctx;
    if (!ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(level * 0.07, ctx.currentTime, 0.5);
    if (level <= 0.02) return;
    this.dripTimer -= dt;
    if (this.dripTimer <= 0) {
      this.dripTimer = (0.05 + Math.random() * 0.35) / level;
      const f = 1800 + Math.random() * 2600;
      this.noiseBurst(ctx.currentTime, 0.05 + Math.random() * 0.05, f, f * 0.6, 0.03 + Math.random() * 0.05 * level, 6);
    }
  }

  /** A raindrop bursts on the fly: wet slap and low thud. */
  splat() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(t, 0.3, 1400, 300, 0.25, 1.2);
    this.thump(t, 0.35);
  }

  /** Twig flicked aside. */
  snap() {
    if (!this.ctx) return;
    this.noiseBurst(this.ctx.currentTime, 0.14, 3200, 900, 0.22, 3);
  }

  /** Leaf brush: soft rustle. */
  brush() {
    if (!this.ctx) return;
    this.noiseBurst(this.ctx.currentTime, 0.35, 4500, 1500, 0.12, 0.6);
  }

  jolt() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(t, 0.45, 600, 2600, 0.12, 2);
  }

  reverse() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(t, 0.6, 2400, 400, 0.16, 2);
    this.thump(t + 0.02, 0.4);
  }

  chime() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const n = [81, 83, 85, 88][Math.floor(Math.random() * 4)];
    this.piano(n, t, 0.06, 2.5);
  }

  faint() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(0.05, t, 0.4);
    this.musicFilter.frequency.setTargetAtTime(250, t, 0.3);
    this.heartIntensity = 1;
  }

  recover() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(0.7, t, 1.5);
    this.musicFilter.frequency.setTargetAtTime(9000, t, 1.5);
  }

  fadeOutMusic(seconds: number) {
    if (!this.ctx) return;
    this.musicBus.gain.setTargetAtTime(0, this.ctx.currentTime, seconds / 3);
  }

  /** Per-frame: buzz follows speed/energy, heartbeat follows threat. */
  update(dt: number, speed: number, energy: number, threat: number, buzzOn = true) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (!this.musicSource) this.scheduleMusic();
    const t = ctx.currentTime;
    const base = 180 + Math.max(-4, speed) * 3;
    this.buzzOsc.frequency.setTargetAtTime(base, t, 0.1);
    this.buzzOsc2.frequency.setTargetAtTime(base * 1.017, t, 0.1);
    const wobble = energy < 0.35 ? 0.5 + 0.5 * Math.sin(t * 13) : 1;
    this.buzzGain.gain.setTargetAtTime(buzzOn ? (0.035 + Math.abs(speed) * 0.002) * wobble : 0, t, 0.08);

    this.heartIntensity = Math.max(threat, this.heartIntensity - dt * 0.25);
    if (this.heartIntensity > 0.08) {
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        const vel = 0.25 + this.heartIntensity * 0.75;
        this.thump(t + 0.02, vel);
        this.thump(t + 0.24, vel * 0.7);
        this.heartTimer = 1.15 - this.heartIntensity * 0.6;
      }
    }
  }
}
