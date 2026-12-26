import assert from 'node:assert/strict';
import {
  audioArmed,
  beep,
  encodeBeepWav,
  resetAudioForTests,
  resumeAudio,
  unlockAudio,
} from '../src/audio.ts';

type FakeState = 'suspended' | 'running' | 'interrupted' | 'closed';

class FakeParam {
  value = 0;
  events: { type: string; value: number; time: number }[] = [];
  setValueAtTime(value: number, time: number) {
    this.value = value;
    this.events.push({ type: 'set', value, time });
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.value = value;
    this.events.push({ type: 'ramp', value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.value = value;
    this.events.push({ type: 'exp', value, time });
  }
}

class FakeOscillator {
  type = 'sine';
  frequency = { value: 0 };
  started = false;
  connect() {
    return this;
  }
  start() {
    this.started = true;
    FakeAudioContext.oscillatorStarts += 1;
  }
  stop() {}
}

class FakeGain {
  gain = new FakeParam();
  connect() {
    return this;
  }
}

class FakeBufferSource {
  buffer: unknown = null;
  connect() {
    return this;
  }
  start() {}
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static oscillatorStarts = 0;
  static resumeDelayMs = 0;
  state: FakeState = 'suspended';
  currentTime = 0;
  destination = {};
  resumeCalls = 0;
  constructor() {
    FakeAudioContext.instances.push(this);
  }
  createOscillator() {
    return new FakeOscillator();
  }
  createGain() {
    return new FakeGain();
  }
  createBuffer() {
    return {};
  }
  createBufferSource() {
    return new FakeBufferSource();
  }
  resume() {
    this.resumeCalls += 1;
    const apply = () => {
      if (this.state !== 'closed') this.state = 'running';
    };
    if (FakeAudioContext.resumeDelayMs > 0) {
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          apply();
          resolve();
        }, FakeAudioContext.resumeDelayMs);
      });
    }
    apply();
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

class FakeAudio {
  static plays = 0;
  static failNext = false;
  src: string;
  volume = 1;
  muted = false;
  currentTime = 0;
  preload = '';
  paused = true;
  constructor(src = '') {
    this.src = src;
  }
  setAttribute() {}
  pause() {
    this.paused = true;
  }
  play() {
    FakeAudio.plays += 1;
    if (FakeAudio.failNext) {
      FakeAudio.failNext = false;
      return Promise.reject(new Error('play blocked'));
    }
    this.paused = false;
    return Promise.resolve();
  }
}

const listeners = new Map<string, Set<() => void>>();

function addListener(type: string, handler: () => void) {
  const set = listeners.get(type) ?? new Set();
  set.add(handler);
  listeners.set(type, set);
}

function emit(type: string) {
  for (const handler of listeners.get(type) ?? []) handler();
}

function installDom(options: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  audioSession?: { type: string } | undefined;
  AudioContext?: typeof FakeAudioContext | undefined;
  Audio?: typeof FakeAudio | undefined;
}) {
  const session = options.audioSession;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: globalThis,
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: options.userAgent ?? 'Mozilla/5.0 (X11; Linux x86_64)',
      platform: options.platform ?? 'Linux x86_64',
      maxTouchPoints: options.maxTouchPoints ?? 0,
      ...(session ? { audioSession: session } : {}),
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      visibilityState: 'visible',
      addEventListener: addListener,
    },
  });
  (globalThis as { addEventListener: typeof addListener }).addEventListener = addListener;
  if (options.AudioContext) {
    (globalThis as { AudioContext?: typeof FakeAudioContext }).AudioContext = options.AudioContext;
    (globalThis as { webkitAudioContext?: typeof FakeAudioContext }).webkitAudioContext = options.AudioContext;
  } else {
    delete (globalThis as { AudioContext?: unknown }).AudioContext;
    delete (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext;
  }
  if (options.Audio) (globalThis as { Audio?: typeof FakeAudio }).Audio = options.Audio;
  else delete (globalThis as { Audio?: unknown }).Audio;
}

function wavInfo(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const text = (offset: number, length: number) =>
    String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(offset + i)));
  return {
    riff: text(0, 4),
    wave: text(8, 4),
    fmt: text(12, 4),
    data: text(36, 4),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bits: view.getUint16(34, true),
    dataSize: view.getUint32(40, true),
    samples: Array.from({ length: view.getUint32(40, true) / 2 }, (_, i) => view.getInt16(44 + i * 2, true)),
  };
}

function peak(samples: number[], from: number, to: number) {
  let max = 0;
  for (let i = from; i < to; i += 1) max = Math.max(max, Math.abs(samples[i] ?? 0));
  return max;
}

async function wait(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

const wav880 = encodeBeepWav(880, 0.12);
const info880 = wavInfo(wav880);
assert.equal(info880.riff, 'RIFF');
assert.equal(info880.wave, 'WAVE');
assert.equal(info880.fmt, 'fmt ');
assert.equal(info880.data, 'data');
assert.equal(info880.channels, 1);
assert.equal(info880.bits, 16);
assert.equal(info880.sampleRate, 22050);
assert.equal(info880.dataSize, Math.round(0.12 * 22050) * 2);
assert.equal(wav880.byteLength, 44 + info880.dataSize);
assert.equal(peak(info880.samples, 0, 8) < peak(info880.samples, 200, 400), true);
assert.equal(peak(info880.samples, info880.samples.length - 8, info880.samples.length) < peak(info880.samples, 200, 400), true);
assert.equal(peak(info880.samples, 0, info880.samples.length) > 8000, true);

const wav990 = wavInfo(encodeBeepWav(990, 0.12));
const wav520 = wavInfo(encodeBeepWav(520, 0.28));
assert.equal(wav990.dataSize, Math.round(0.12 * 22050) * 2);
assert.equal(wav520.dataSize, Math.round(0.28 * 22050) * 2);
assert.notEqual(wav990.samples[40], info880.samples[40]);

resetAudioForTests();
installDom({});
unlockAudio();
beep(880, 0.12);
assert.equal(audioArmed(), true);

resetAudioForTests();
FakeAudioContext.instances = [];
FakeAudioContext.oscillatorStarts = 0;
FakeAudio.plays = 0;
const session = { type: 'auto' };
installDom({
  AudioContext: FakeAudioContext,
  Audio: FakeAudio,
  audioSession: session,
});
unlockAudio();
assert.equal(session.type, 'playback');
assert.equal(FakeAudioContext.instances.length, 1);
assert.equal(FakeAudioContext.instances[0]?.state, 'running');

FakeAudioContext.oscillatorStarts = 0;
FakeAudio.plays = 0;
beep(880, 0.12);
await wait(0);
assert.equal(FakeAudioContext.oscillatorStarts, 1);
assert.equal(FakeAudio.plays, 0);

resetAudioForTests();
FakeAudioContext.instances = [];
FakeAudioContext.oscillatorStarts = 0;
FakeAudioContext.resumeDelayMs = 20;
installDom({ AudioContext: FakeAudioContext, Audio: FakeAudio });
unlockAudio();
await wait(30);
const suspended = FakeAudioContext.instances[0];
assert.ok(suspended);
suspended.state = 'suspended';
FakeAudioContext.oscillatorStarts = 0;
beep(990, 0.12);
assert.equal(FakeAudioContext.oscillatorStarts, 0);
await wait(40);
assert.equal(suspended.resumeCalls >= 2, true);
assert.equal(FakeAudioContext.oscillatorStarts, 1);

resetAudioForTests();
FakeAudioContext.instances = [];
FakeAudioContext.oscillatorStarts = 0;
FakeAudioContext.resumeDelayMs = 0;
installDom({ AudioContext: FakeAudioContext, Audio: FakeAudio });
unlockAudio();
const interrupted = FakeAudioContext.instances[0];
assert.ok(interrupted);
interrupted.state = 'interrupted';
FakeAudioContext.oscillatorStarts = 0;
beep(520, 0.28);
await wait(0);
assert.equal(interrupted.state, 'running');
assert.equal(FakeAudioContext.oscillatorStarts, 1);

resetAudioForTests();
FakeAudioContext.instances = [];
FakeAudioContext.oscillatorStarts = 0;
installDom({ AudioContext: FakeAudioContext, Audio: FakeAudio });
unlockAudio();
const closed = FakeAudioContext.instances[0];
assert.ok(closed);
closed.state = 'closed';
beep(880, 0.12);
await wait(0);
assert.equal(FakeAudioContext.instances.length, 2);
assert.equal(FakeAudioContext.instances[1]?.state, 'running');
assert.equal(FakeAudioContext.oscillatorStarts, 1);

resetAudioForTests();
FakeAudioContext.instances = [];
FakeAudioContext.oscillatorStarts = 0;
FakeAudio.plays = 0;
installDom({
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
  platform: 'iPhone',
  maxTouchPoints: 5,
  AudioContext: FakeAudioContext,
  Audio: FakeAudio,
  audioSession: { type: 'auto' },
});
unlockAudio();
assert.equal((navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type, 'playback');
FakeAudio.plays = 0;
FakeAudioContext.oscillatorStarts = 0;
beep(880, 0.12);
await wait(0);
assert.equal(FakeAudio.plays, 1);
assert.equal(FakeAudioContext.oscillatorStarts, 0);

FakeAudio.failNext = true;
FakeAudio.plays = 0;
FakeAudioContext.oscillatorStarts = 0;
beep(990, 0.12);
await wait(0);
assert.equal(FakeAudio.plays, 1);
assert.equal(FakeAudioContext.oscillatorStarts, 1);

resetAudioForTests();
FakeAudioContext.instances = [];
installDom({ AudioContext: FakeAudioContext, Audio: FakeAudio });
unlockAudio();
const backgrounded = FakeAudioContext.instances[0];
assert.ok(backgrounded);
backgrounded.state = 'interrupted';
resumeAudio();
await wait(0);
assert.equal(backgrounded.state, 'running');
backgrounded.state = 'interrupted';
(document as { visibilityState: string }).visibilityState = 'visible';
emit('visibilitychange');
await wait(0);
assert.equal(backgrounded.state, 'running');

resetAudioForTests();
installDom({
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)',
  platform: 'iPhone',
  Audio: FakeAudio,
});
unlockAudio();
FakeAudio.plays = 0;
beep(880, 0.12);
await wait(0);
assert.equal(FakeAudio.plays, 1);

console.log('audio checks passed');
