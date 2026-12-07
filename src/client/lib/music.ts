// Background music, synthesized with Web Audio: a music-box tune over plucked chords. No audio files.
// Browsers only allow sound after a user gesture, so it starts on the first tap and remembers mute.
import { store } from './feel';

const MUTE_KEY = 'shade.musicMuted.v1';
const BPM = 92;
const STEP = 60 / BPM / 2; // eighth notes
const VOLUME = 0.16;

// Four chords, one bar each: C, Am, F, G. MIDI note numbers.
const CHORDS = [
  [60, 64, 67, 72],
  [57, 60, 64, 69],
  [53, 57, 60, 65],
  [55, 59, 62, 67],
];
const BASS = [48, 45, 41, 43];
const ARP = [0, 2, 1, 2, 3, 2, 1, 2];
// Eight bars of melody, eight steps each (0 = rest). Bars 1–4 and 5–8 go over the four chords in turn.
const MELODY = [
  [76, 0, 79, 0, 81, 79, 76, 0],
  [72, 0, 76, 0, 74, 0, 0, 0],
  [72, 0, 69, 0, 72, 74, 76, 0],
  [74, 0, 0, 0, 67, 0, 0, 0],
  [76, 0, 79, 0, 84, 0, 81, 79],
  [81, 0, 79, 0, 76, 0, 0, 0],
  [77, 0, 76, 0, 74, 0, 72, 0],
  [74, 0, 76, 0, 74, 0, 0, 0],
];
const LOOP_STEPS = MELODY.length * 8;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let timer = 0;
let step = 0;
let nextTime = 0;
let muted = store.get(MUTE_KEY) === '1';
const listeners = new Set<() => void>();

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function setup(): AudioContext | null {
  if (ctx) return ctx;
  try {
    ctx = new AudioContext();
  } catch {
    return null;
  }
  master = ctx.createGain();
  master.gain.value = 0;
  // A soft top end and a short echo make the plucks sound like a toy music box in a room.
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 3200;
  const echo = ctx.createDelay();
  echo.delayTime.value = STEP * 3;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.28;
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  master.connect(tone);
  tone.connect(ctx.destination);
  tone.connect(echo);
  echo.connect(feedback);
  feedback.connect(echo);
  echo.connect(wet);
  wet.connect(ctx.destination);
  // Phones often unlock audio a moment after the tap: start the tune only once sound can really play.
  const c = ctx;
  c.addEventListener('statechange', () => {
    if (c.state === 'running') startScheduler(c);
  });
  return ctx;
}

function pluck(at: number, freq: number, gain: number, decay: number, type: OscillatorType, partial = 0) {
  if (!ctx || !master) return;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(gain, at + 0.006);
  env.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  env.connect(master);
  const freqs = partial ? [freq, freq * 2] : [freq];
  freqs.forEach((f, i) => {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    const level = ctx.createGain();
    level.gain.value = i === 0 ? 1 : partial;
    osc.connect(level);
    level.connect(env);
    osc.start(at);
    osc.stop(at + decay + 0.05);
  });
}

function playStep(s: number, at: number) {
  const bar = Math.floor(s / 8);
  const beat = s % 8;
  const chord = CHORDS[bar % 4] ?? CHORDS[0] ?? [];
  if (beat === 0 || beat === 4) pluck(at, hz(BASS[bar % 4] ?? 48), 0.32, 0.7, 'triangle');
  pluck(at, hz(chord[ARP[beat] ?? 0] ?? 60), 0.07, 0.4, 'sine');
  const note = MELODY[bar]?.[beat] ?? 0;
  if (note) pluck(at, hz(note), 0.2, 1.3, 'sine', 0.22);
}

function tick() {
  if (!ctx) return;
  // If the timer stalled (a throttled or busy page, or audio still locked), skip the notes we missed instead
  // of playing them all at once.
  const late = ctx.currentTime - nextTime;
  if (late > 0) {
    const missed = Math.ceil(late / STEP);
    step = (step + missed) % LOOP_STEPS;
    nextTime += missed * STEP;
  }
  while (nextTime < ctx.currentTime + 0.25) {
    playStep(step, nextTime);
    step = (step + 1) % LOOP_STEPS;
    nextTime += STEP;
  }
}

/**
 * Unlock audio during a tap: resume the context and start a silent one-sample sound right now. WebKit (iPhone,
 * and the Reddit app there) keeps audio locked unless a sound actually starts inside the tap; resume() alone
 * isn't enough when the context was first touched outside one.
 */
function unlockNow(c: AudioContext) {
  if (c.state !== 'running') c.resume().catch(() => undefined);
  try {
    const silent = c.createBufferSource();
    silent.buffer = c.createBuffer(1, 1, c.sampleRate);
    silent.connect(c.destination);
    silent.start(0);
  } catch {
    // ignore
  }
}

/** Start scheduling notes, fading in. Only while sound can actually play, so nothing queues up silently. */
function startScheduler(c: AudioContext) {
  if (timer || muted || document.hidden || c.state !== 'running' || !master) return;
  nextTime = c.currentTime + 0.08;
  timer = window.setInterval(tick, 50);
  tick();
  master.gain.cancelScheduledValues(c.currentTime);
  master.gain.setValueAtTime(master.gain.value, c.currentTime);
  master.gain.linearRampToValueAtTime(VOLUME, c.currentTime + 1.5);
}

function play() {
  const c = setup();
  if (!c) return;
  unlockNow(c);
  startScheduler(c); // or from the statechange listener, once the tap has unlocked audio
}

function pause() {
  if (!ctx || !master || !timer) return;
  window.clearInterval(timer);
  timer = 0;
  const c = ctx;
  master.gain.cancelScheduledValues(c.currentTime);
  master.gain.setValueAtTime(master.gain.value, c.currentTime);
  master.gain.linearRampToValueAtTime(0, c.currentTime + 0.25);
  window.setTimeout(() => {
    if (!timer) void c.suspend();
  }, 300);
}

export function isMuted(): boolean {
  return muted;
}

export function subscribeMuted(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setMuted(next: boolean): void {
  muted = next;
  store.set(MUTE_KEY, next ? '1' : '0');
  if (next) pause();
  else play();
  listeners.forEach((fn) => fn());
}

/**
 * Start the music on the player's first tap or key press (unless muted), and pause it while the post is hidden.
 * Only events every browser counts as a tap can unlock audio (iPhone doesn't count pointerup), and it keeps
 * listening until the audio is actually running.
 */
export function startMusicOnFirstGesture(): void {
  const events = ['touchend', 'click', 'mousedown', 'keydown'] as const;
  const stop = () => events.forEach((e) => window.removeEventListener(e, unlock, true));
  function unlock() {
    if (muted) return; // the mute button starts it if they turn music back on
    play();
    if (ctx?.state === 'running') stop();
    else
      ctx
        ?.resume()
        .then(() => ctx?.state === 'running' && stop())
        .catch(() => undefined);
  }
  // Capture phase, so a tap on something that stops propagation still counts.
  events.forEach((e) => window.addEventListener(e, unlock, true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else if (ctx && !muted) play();
  });
}
