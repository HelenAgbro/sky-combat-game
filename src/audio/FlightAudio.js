const SOUND_KEY = 'sky-combat.sound.v1';
const EVENTS = {
  coin: [780, 1320, 0.12, 0.12, 'sine'],
  fuel: [330, 620, 0.26, 0.14, 'sine'],
  powerup: [420, 1010, 0.3, 0.16, 'triangle'],
  hit: [220, 108, 0.11, 0.12, 'triangle'],
  hitConfirm: [540, 710, 0.09, 0.12, 'triangle'],
  underFire: [335, 200, 0.35, 0.24, 'triangle'],
  kill: [145, 52, 0.42, 0.24, 'triangle'],
  lowFuel: [480, 320, 0.35, 0.15, 'sine'],
  results: [216, 83, 0.55, 0.19, 'triangle'],
};

/** Procedural sound. The audio context is created by an explicit player gesture. */
export class FlightAudio {
  #context;
  #master;
  #engine;
  #engineGain;
  #filter;
  #noise;
  #voices = new Set();
  #lastThrottle = -1;
  #lastBoost = false;
  #lastShot = -1;
  #active = false;
  #muted = false;
  #disposed = false;

  constructor() {
    try {
      this.#muted = localStorage.getItem(SOUND_KEY) === 'muted';
    } catch {
      // Keep the preference in memory if storage is unavailable.
    }
  }

  get available() {
    return Boolean(globalThis.AudioContext ?? globalThis.webkitAudioContext);
  }

  get muted() {
    return this.#muted;
  }

  toggle() {
    this.#muted = !this.#muted;
    try {
      localStorage.setItem(SOUND_KEY, this.#muted ? 'muted' : 'on');
    } catch {
      // The current session still keeps the preference.
    }
    if (!this.#muted) this.unlock();
    this.#setMix();
  }

  unlock() {
    if (this.#muted || this.#disposed || !this.available) return;
    try {
      if (!this.#context) this.#initialise();
      if (this.#context.state !== 'running') this.#context.resume().catch(() => {});
    } catch {
      // A blocked or unavailable audio device must not prevent flight.
    }
  }

  #initialise() {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    const context = new Context();
    this.#context = context;
    this.#master = context.createGain();
    this.#master.gain.value = 0.38;
    this.#master.connect(context.destination);

    const noise = context.createBuffer(1, Math.round(context.sampleRate * 0.65), context.sampleRate);
    const samples = noise.getChannelData(0);
    let low = 0;
    for (let i = 0; i < samples.length; i += 1) {
      low = low * 0.84 + (Math.random() * 2 - 1) * 0.16;
      samples[i] = low;
    }
    this.#noise = noise;
    this.#engine = context.createBufferSource();
    this.#engine.buffer = noise;
    this.#engine.loop = true;
    this.#filter = context.createBiquadFilter();
    this.#filter.type = 'lowpass';
    this.#filter.frequency.value = 320;
    this.#engineGain = context.createGain();
    this.#engineGain.gain.value = this.#active ? 0.25 : 0;
    this.#engine.connect(this.#filter).connect(this.#engineGain).connect(this.#master);
    this.#engine.start();
  }

  setActive(active) {
    if (active === this.#active) return;
    this.#active = active;
    if (!active) {
      for (const voice of this.#voices) voice.stop();
    }
    this.#setMix();
  }

  #setMix() {
    if (!this.#context) return;
    const now = this.#context.currentTime;
    this.#master.gain.setTargetAtTime(this.#muted ? 0 : 0.38, now, 0.03);
    this.#engineGain.gain.setTargetAtTime(this.#active && !this.#muted ? 0.25 : 0, now, 0.06);
  }

  update(throttle, boost) {
    if (!this.#active || !this.#ready()) return;
    if (Math.abs(throttle - this.#lastThrottle) < 0.035 && boost === this.#lastBoost) return;
    this.#lastThrottle = throttle;
    this.#lastBoost = boost;
    const now = this.#context.currentTime;
    this.#filter.frequency.setTargetAtTime(250 + throttle * 460 + (boost ? 370 : 0), now, 0.08);
    this.#engine.playbackRate.setTargetAtTime(0.8 + throttle * 0.65 + (boost ? 0.25 : 0), now, 0.08);
  }

  #ready() {
    return !this.#muted && this.#context?.state === 'running';
  }

  #play(source, duration, volume, filter) {
    const context = this.#context;
    const now = context.currentTime;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.linearRampToValueAtTime(volume, now + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
    const input = filter ? source.connect(filter) : source;
    input.connect(envelope).connect(this.#master);
    this.#voices.add(source);
    source.onended = () => {
      this.#voices.delete(source);
      source.disconnect();
      filter?.disconnect();
      envelope.disconnect();
    };
    source.start();
    source.stop(now + duration);
  }

  cue(name) {
    if (!this.#ready() || (!this.#active && name !== 'results') || this.#voices.size >= 10) return;
    const profile = EVENTS[name];
    if (!profile) return;
    const [from, to, duration, volume, type] = profile;
    const voice = this.#context.createOscillator();
    voice.type = type;
    const now = this.#context.currentTime;
    voice.frequency.setValueAtTime(from, now);
    voice.frequency.exponentialRampToValueAtTime(to, now + duration);
    this.#play(voice, duration, volume);
  }

  shot(special) {
    if (!this.#active || !this.#ready() || this.#voices.size >= 10) return;
    const context = this.#context;
    if (context.currentTime - this.#lastShot < 0.06) return;
    this.#lastShot = context.currentTime;
    const burst = context.createBufferSource();
    burst.buffer = this.#noise;
    burst.playbackRate.value = special ? 1.65 : 2.4;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = special ? 460 : 750;
    this.#play(burst, 0.095, special ? 0.6 : 0.46, filter);
  }

  dispose() {
    this.#disposed = true;
    this.setActive(false);
    this.#context?.close().catch(() => {});
  }
}
