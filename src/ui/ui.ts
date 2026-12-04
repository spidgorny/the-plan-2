export interface UiHandlers {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onQuality: (high: boolean) => boolean;
  onReduceMotion: (on: boolean) => boolean;
  onMute: (on: boolean) => boolean;
}

/** Minimal DOM overlay: title, pause menu, fades, chapter caption, end card. No HUD. */
export class Ui {
  private root: HTMLElement;
  private fade: HTMLElement;
  private title: HTMLElement;
  private pause: HTMLElement;
  private caption: HTMLElement;
  private end: HTMLElement;
  private settings = { high: true, reduce: false, mute: false };

  constructor(root: HTMLElement, private h: UiHandlers) {
    this.root = root;
    root.innerHTML = `
      <div class="fade"></div>
      <div class="caption"></div>
      <div class="screen title">
        <h1>kaikaku</h1>
        <p class="begin">click to begin</p>
        <p class="hint">move · mouse / stick / WASD &nbsp;&nbsp; dart forward · left click / RT / Shift &nbsp;&nbsp; recoil · right click / LT / Space<br/>headphones recommended</p>
      </div>
      <div class="screen pause hidden">
        <h2>paused</h2>
        <button data-a="resume">resume</button>
        <button data-a="quality"></button>
        <button data-a="motion"></button>
        <button data-a="mute"></button>
        <button data-a="restart">restart chapter</button>
      </div>
      <div class="screen end hidden">
        <h1>kaikaku</h1>
        <p>chapter one · the canopy</p>
        <p class="motes"></p>
        <p class="tbc">to be continued</p>
        <button data-a="again">fly again</button>
      </div>`;
    const q = (s: string) => root.querySelector(s) as HTMLElement;
    this.fade = q('.fade');
    this.title = q('.title');
    this.pause = q('.pause');
    this.caption = q('.caption');
    this.end = q('.end');
    this.title.addEventListener('click', () => {
      this.title.classList.add('hidden');
      h.onStart();
    });
    root.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.action(b.dataset.a!);
      }),
    );
    this.renderSettings();
  }

  private action(a: string) {
    const s = this.settings;
    if (a === 'resume') this.h.onResume();
    if (a === 'restart' || a === 'again') this.h.onRestart();
    if (a === 'quality') s.high = this.h.onQuality(!s.high);
    if (a === 'motion') s.reduce = this.h.onReduceMotion(!s.reduce);
    if (a === 'mute') s.mute = this.h.onMute(!s.mute);
    this.renderSettings();
  }

  private renderSettings() {
    const s = this.settings;
    (this.root.querySelector('[data-a=quality]') as HTMLElement).textContent = `quality · ${s.high ? 'high' : 'low'}`;
    (this.root.querySelector('[data-a=motion]') as HTMLElement).textContent = `reduce motion · ${s.reduce ? 'on' : 'off'}`;
    (this.root.querySelector('[data-a=mute]') as HTMLElement).textContent = `sound · ${s.mute ? 'off' : 'on'}`;
  }

  showPause(v: boolean) {
    this.pause.classList.toggle('hidden', !v);
    document.body.classList.toggle('show-cursor', v);
  }

  showEnd(motes: number) {
    (this.end.querySelector('.motes') as HTMLElement).textContent = motes > 0 ? `${motes} lights gathered` : '';
    this.end.classList.remove('hidden');
    document.body.classList.add('show-cursor');
  }

  hideEnd() {
    this.end.classList.add('hidden');
    document.body.classList.remove('show-cursor');
  }

  setFade(opacity: number, color = '#000') {
    this.fade.style.background = color;
    this.fade.style.opacity = String(opacity);
  }

  showCaption(text: string) {
    this.caption.textContent = text;
    this.caption.classList.remove('on');
    void this.caption.offsetWidth;
    this.caption.classList.add('on');
  }
}
