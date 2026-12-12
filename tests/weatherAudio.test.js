import assert from 'node:assert/strict';
import test from 'node:test';
import { SoundFX } from '../scripts/sound.js';

class FakeAudioParam {
  valueCalls = [];
  targetCalls = [];

  setValueAtTime(value, time) {
    this.valueCalls.push({ value, time });
  }

  setTargetAtTime(value, time, timeConstant) {
    this.targetCalls.push({ value, time, timeConstant });
  }

  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
}

class FakeAudioNode {
  connections = [];

  connect(target) {
    this.connections.push(target);
    return target;
  }

  disconnect() {}
}

function installBrowser(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const audio = {
    state: 'running',
    currentTime: 0,
    sampleRate: 100,
    destination: new FakeAudioNode(),
    gains: [],
    bufferSources: [],
    oscillators: [],
    createGain() {
      const node = Object.assign(new FakeAudioNode(), { gain: new FakeAudioParam() });
      this.gains.push(node);
      return node;
    },
    createBiquadFilter() {
      return Object.assign(new FakeAudioNode(), { frequency: new FakeAudioParam() });
    },
    createBuffer(_channels, length) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    },
    createBufferSource() {
      const node = Object.assign(new FakeAudioNode(), {
        loop: false,
        stopped: false,
        stopCalls: [],
        start() {},
        stop(...args) {
          this.stopCalls.push(args);
          this.stopped = true;
          this.onended?.();
        }
      });
      this.bufferSources.push(node);
      return node;
    },
    createOscillator() {
      const node = Object.assign(new FakeAudioNode(), {
        frequency: new FakeAudioParam(),
        start() {},
        stop() {}
      });
      this.oscillators.push(node);
      return node;
    }
  };
  const listeners = new Map();
  const document = {
    hidden: false,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    dispatch(type) {
      listeners.get(type)?.();
    }
  };
  const window = {
    AudioContext: class {
      constructor() {
        return audio;
      }
    }
  };
  const previous = new Map();
  for (const [name, value] of Object.entries({ document, window })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  const sound = new SoundFX();
  document.dispatch('pointerup');
  assert.equal(audio.gains.length, 1, 'the unlock gesture creates the shared output');
  return { audio, document, sound };
}

function rainLoops(audio) {
  return audio.bufferSources.filter((source) => source.loop);
}

function liveRainLoops(audio) {
  return rainLoops(audio).filter((source) => !source.stopped);
}

function rainGraph(audio, index = 0) {
  const source = rainLoops(audio)[index];
  assert.ok(source, `rain loop ${index} exists`);
  const filter = source.connections[0];
  const gain = filter.connections[0];
  return { source, filter, gain };
}

function assertRainProfile(audio, index, volume, cutoff) {
  const { filter, gain } = rainGraph(audio, index);
  const gainTarget = gain.gain.targetCalls.at(-1);
  const filterTarget = filter.frequency.targetCalls.at(-1);
  assert.equal(gainTarget.value, volume);
  assert.equal(gainTarget.time, 0);
  assert.ok(gainTarget.timeConstant > 0);
  assert.equal(filterTarget.value, cutoff);
  assert.equal(filterTarget.time, 0);
  assert.ok(filterTarget.timeConstant > 0);
}

test('rain and storm use distinct levels, shelter attenuates both, and duplicate frames do nothing', (t) => {
  const { audio, sound } = installBrowser(t);

  sound.setRain('rain', false, true);
  assert.equal(rainLoops(audio).length, 1);
  assertRainProfile(audio, 0, 0.1, 1600);

  const { gain, filter } = rainGraph(audio);
  const gainCalls = gain.gain.targetCalls.length;
  const filterCalls = filter.frequency.targetCalls.length;
  sound.setRain('rain', false, true);
  sound.setRain('rain', false, true);
  assert.equal(gain.gain.targetCalls.length, gainCalls);
  assert.equal(filter.frequency.targetCalls.length, filterCalls);
  assert.equal(rainLoops(audio).length, 1);

  sound.setRain('storm', false, true);
  assertRainProfile(audio, 0, 0.27, 2300);

  sound.setRain('rain', true, true);
  assertRainProfile(audio, 0, 0.025, 680);

  sound.setRain('storm', true, true);
  assertRainProfile(audio, 0, 0.0675, 680);
  assert.equal(rainLoops(audio).length, 1);
});

test('switching rain and storm never accumulates loops, and sustained clear stops the single loop', (t) => {
  const { audio, sound } = installBrowser(t);

  sound.setRain('rain', false, true);
  for (const phase of ['storm', 'rain', 'storm', 'rain', 'storm']) {
    sound.setRain(phase, false, true);
  }
  assert.equal(rainLoops(audio).length, 1);

  sound.setRain('clear', false, true);
  t.mock.timers.tick(500);
  assert.equal(liveRainLoops(audio).length, 0);
  assert.equal(rainLoops(audio)[0].stopCalls.length, 1);

  sound.setRain('rain', false, true);
  assert.equal(rainLoops(audio).length, 2);
  assert.equal(liveRainLoops(audio).length, 1);
  assertRainProfile(audio, 1, 0.1, 1600);
});

test('rain returning during a clear fade reuses the loop and cancels its stop', (t) => {
  const { audio, sound } = installBrowser(t);

  sound.setRain('rain', false, true);
  const { source } = rainGraph(audio);
  sound.setRain('clear', false, true);
  t.mock.timers.tick(50);

  sound.setRain('rain', false, true);
  assert.equal(rainLoops(audio).length, 1);
  assert.equal(source.stopCalls.length, 0);
  assertRainProfile(audio, 0, 0.1, 1600);

  t.mock.timers.tick(500);
  assert.equal(source.stopped, false);
  assert.equal(liveRainLoops(audio).length, 1);
});

test('pausing and hiding fade out rain, while recovery before the fade resumes the current storm', (t) => {
  const { audio, document, sound } = installBrowser(t);

  sound.setRain('storm', false, true);
  const { source } = rainGraph(audio);

  sound.setRain('storm', false, false);
  assert.equal(source.stopCalls.length, 0);
  t.mock.timers.tick(50);
  sound.setRain('storm', false, true);
  assert.equal(rainLoops(audio).length, 1);
  assertRainProfile(audio, 0, 0.27, 2300);

  document.hidden = true;
  document.dispatch('visibilitychange');
  t.mock.timers.tick(500);
  assert.equal(source.stopped, true);
  assert.equal(liveRainLoops(audio).length, 0);

  document.hidden = false;
  sound.setRain('storm', false, true);
  assert.equal(rainLoops(audio).length, 2);
  assert.equal(liveRainLoops(audio).length, 1);
  assertRainProfile(audio, 1, 0.27, 2300);
});

test('muting fades rain and zeroes output; unmuting and the next weather frame restore the same storm', (t) => {
  const { audio, sound } = installBrowser(t);

  sound.setRain('storm', false, true);
  const { source } = rainGraph(audio);
  const output = audio.gains[0].gain;

  sound.muted = true;
  assert.equal(sound.muted, true);
  assert.deepEqual(output.valueCalls.at(-1), { value: 0, time: 0 });
  t.mock.timers.tick(50);

  sound.muted = false;
  assert.equal(sound.muted, false);
  assert.deepEqual(output.valueCalls.at(-1), { value: 1, time: 0 });
  sound.setRain('storm', false, true);

  assert.equal(rainLoops(audio).length, 1);
  assert.equal(source.stopCalls.length, 0);
  assertRainProfile(audio, 0, 0.27, 2300);
  t.mock.timers.tick(500);
  assert.equal(source.stopped, false);
});

test('weather updates do not create thunder; playThunder is suppressed while muted or hidden', (t) => {
  const { audio, document, sound } = installBrowser(t);

  sound.setRain('storm', false, true);
  assert.equal(audio.bufferSources.filter((source) => !source.loop).length, 0);
  assert.equal(audio.oscillators.length, 0);

  sound.playThunder();
  assert.equal(audio.bufferSources.filter((source) => !source.loop).length, 2);
  assert.equal(audio.oscillators.length, 1);

  sound.muted = true;
  sound.playThunder();
  assert.equal(audio.bufferSources.filter((source) => !source.loop).length, 2);
  assert.equal(audio.oscillators.length, 1);

  sound.muted = false;
  document.hidden = true;
  sound.playThunder();
  assert.equal(audio.bufferSources.filter((source) => !source.loop).length, 2);
  assert.equal(audio.oscillators.length, 1);
});
