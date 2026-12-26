type AudioCtor = typeof AudioContext;

type AudioSessionLike = { type: string };

type HtmlClip = {
  audio: HTMLAudioElement;
  url: string;
};

const BEEP_PEAK = 0.4;
const FADE_SEC = 0.012;
const WAV_RATE = 22050;

let context: AudioContext | null = null;
let armed = false;
let recovering = false;
let recoveryBound = false;
const clips = new Map<string, HtmlClip>();

function ctor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const extra = window as typeof window & { webkitAudioContext?: AudioCtor };
  return window.AudioContext ?? extra.webkitAudioContext ?? null;
}

function audioSession(): AudioSessionLike | null {
  if (typeof navigator === 'undefined') return null;
  const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
  return session ?? null;
}

function setPlaybackSession(): void {
  const session = audioSession();
  if (!session) return;
  try {
    session.type = 'playback';
  } catch {
    // Older WebKit builds expose the object but reject unknown types.
  }
}

function contextState(ctx: AudioContext): string {
  return ctx.state;
}

function appleMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iP(hone|ad|od)/.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

function clipKey(frequency: number, duration: number): string {
  return `${frequency}:${duration}`;
}

function writeString(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

/** 16-bit mono PCM WAV for a sine beep, with a short fade so the speaker does not click. */
export function encodeBeepWav(frequency: number, duration: number, sampleRate = WAV_RATE, peak = BEEP_PEAK): ArrayBuffer {
  const samples = Math.max(1, Math.round(Math.max(0.02, duration) * sampleRate));
  const fade = Math.min(Math.max(1, Math.round(FADE_SEC * sampleRate)), Math.max(1, Math.floor(samples / 3)));
  const dataSize = samples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples; i += 1) {
    let envelope = 1;
    if (i < fade) envelope = i / fade;
    else if (i >= samples - fade) envelope = (samples - 1 - i) / fade;
    const sample = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * peak * Math.max(0, envelope);
    const clipped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clipped * 0x7fff), true);
  }
  return buffer;
}

function htmlAudioCtor(): (new (src?: string) => HTMLAudioElement) | null {
  if (typeof Audio === 'undefined') return null;
  return Audio;
}

function clipFor(frequency: number, duration: number): HtmlClip | null {
  const Ctor = htmlAudioCtor();
  if (!Ctor || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const key = clipKey(frequency, duration);
  const existing = clips.get(key);
  if (existing) return existing;
  try {
    const wav = encodeBeepWav(frequency, duration);
    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    const audio = new Ctor(url);
    audio.preload = 'auto';
    audio.setAttribute('playsinline', 'true');
    audio.setAttribute('webkit-playsinline', 'true');
    const clip = { audio, url };
    clips.set(key, clip);
    return clip;
  } catch {
    return null;
  }
}

function unlockHtmlClip(frequency: number, duration: number): void {
  const clip = clipFor(frequency, duration);
  if (!clip) return;
  try {
    clip.audio.muted = true;
    clip.audio.volume = 0;
    const pending = clip.audio.play();
    const finish = () => {
      try {
        clip.audio.pause();
        clip.audio.currentTime = 0;
      } catch {
        // Ignore pause failures after a blocked play.
      }
      clip.audio.muted = false;
      clip.audio.volume = 1;
    };
    if (pending && typeof pending.then === 'function') void pending.then(finish, finish);
    else finish();
  } catch {
    clip.audio.muted = false;
    clip.audio.volume = 1;
  }
}

function playHtmlBeep(frequency: number, duration: number, onFail?: () => void): boolean {
  const clip = clipFor(frequency, duration);
  if (!clip) return false;
  try {
    clip.audio.muted = false;
    clip.audio.volume = 1;
    clip.audio.pause();
    clip.audio.currentTime = 0;
    const pending = clip.audio.play();
    if (pending && typeof pending.then === 'function') {
      void pending.catch(() => {
        onFail?.();
      });
    }
    return true;
  } catch {
    return false;
  }
}

function ensureContext(): AudioContext | null {
  const AudioContextCtor = ctor();
  if (!AudioContextCtor) return null;
  if (context && contextState(context) === 'closed') context = null;
  if (!context) {
    try {
      context = new AudioContextCtor();
    } catch {
      context = null;
    }
  }
  return context;
}

function unlockSilentBuffer(ctx: AudioContext): void {
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  } catch {
    // Unlock is best-effort; a later beep can still try to resume.
  }
}

async function resumeContext(ctx: AudioContext): Promise<AudioContext | null> {
  if (contextState(ctx) === 'closed') {
    context = null;
    const next = ensureContext();
    if (!next) return null;
    return resumeContext(next);
  }
  if (contextState(ctx) !== 'running') {
    try {
      await ctx.resume();
    } catch {
      return contextState(ctx) === 'running' ? ctx : null;
    }
  }
  return contextState(ctx) === 'running' ? ctx : null;
}

function scheduleOscillator(ctx: AudioContext, frequency: number, duration: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime;
  const fade = Math.min(FADE_SEC, duration / 3);
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(BEEP_PEAK, start + fade);
  gain.gain.setValueAtTime(BEEP_PEAK, start + Math.max(fade, duration - fade));
  gain.gain.linearRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration);
}

async function playWebBeep(frequency: number, duration: number, htmlFallback: boolean): Promise<void> {
  const ctx = ensureContext();
  if (!ctx) {
    if (htmlFallback) playHtmlBeep(frequency, duration);
    return;
  }
  const running = await resumeContext(ctx);
  if (!running) {
    if (htmlFallback) playHtmlBeep(frequency, duration);
    return;
  }
  try {
    scheduleOscillator(running, frequency, duration);
  } catch {
    if (htmlFallback) playHtmlBeep(frequency, duration);
  }
}

function bindRecovery(): void {
  if (recoveryBound || typeof document === 'undefined' || typeof window === 'undefined') return;
  recoveryBound = true;
  const recover = () => {
    if (document.visibilityState === 'hidden') return;
    resumeAudio();
  };
  document.addEventListener('visibilitychange', recover);
  window.addEventListener('pageshow', recover);
  window.addEventListener('focus', recover);
}

/** Resume after iOS interruption, a lock screen, or a return from the background. */
export function resumeAudio(): void {
  if (!armed) return;
  setPlaybackSession();
  const ctx = context;
  if (!ctx) return;
  if (contextState(ctx) === 'closed') {
    context = null;
    const next = ensureContext();
    if (next && contextState(next) !== 'running') void next.resume().catch(() => undefined);
    return;
  }
  if (contextState(ctx) !== 'running') void ctx.resume().catch(() => undefined);
}

/** Call from a tap. iOS Safari will not beep until audio is unlocked by a gesture. */
export function unlockAudio(): void {
  setPlaybackSession();
  bindRecovery();
  const ctx = ensureContext();
  if (ctx) {
    if (contextState(ctx) !== 'running') void ctx.resume().catch(() => undefined);
    unlockSilentBuffer(ctx);
  }
  if (appleMobile() || !ctx) {
    unlockHtmlClip(880, 0.12);
    unlockHtmlClip(990, 0.12);
    unlockHtmlClip(520, 0.28);
  }
  armed = true;
}

export function audioArmed(): boolean {
  return armed;
}

export function beep(frequency = 880, duration = 0.12): void {
  if (recovering) return;
  setPlaybackSession();
  if (appleMobile()) {
    const started = playHtmlBeep(frequency, duration, () => {
      recovering = true;
      void playWebBeep(frequency, duration, false).finally(() => {
        recovering = false;
      });
    });
    if (!started) void playWebBeep(frequency, duration, false);
    return;
  }
  void playWebBeep(frequency, duration, true);
}

/** Test-only: drop cached clips and context so checks can install fresh fakes. */
export function resetAudioForTests(): void {
  for (const clip of clips.values()) {
    try {
      clip.audio.pause();
    } catch {
      // Ignore.
    }
    try {
      URL.revokeObjectURL(clip.url);
    } catch {
      // Ignore.
    }
  }
  clips.clear();
  if (context && contextState(context) !== 'closed') {
    try {
      void context.close();
    } catch {
      // Ignore.
    }
  }
  context = null;
  armed = false;
  recovering = false;
}
