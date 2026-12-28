let ctx = null;
let noise = null;

export function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    ctx = new AC();
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state !== 'running') ctx.resume();
}

function tone(type, from, to, dur, vol, delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function burst(freq, dur, vol, type = 'bandpass') {
  if (!ctx) return;
  const t = ctx.currentTime;
  const s = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  s.buffer = noise;
  f.type = type;
  f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(ctx.destination);
  s.start(t);
  s.stop(t + dur);
}

export const sound = {
  hit() { tone('triangle', 420, 110, 0.14, 0.4); burst(2400, 0.06, 0.35); },
  smash() { tone('sawtooth', 340, 45, 0.3, 0.4); burst(1500, 0.22, 0.6); },
  bounce() { tone('sine', 150, 55, 0.12, 0.3); },
  jump() { tone('sine', 220, 520, 0.14, 0.16); },
  swing() { burst(900, 0.11, 0.18); },
  crash() { burst(700, 0.6, 0.8, 'lowpass'); burst(3200, 0.35, 0.4); tone('square', 110, 32, 0.45, 0.3); },
  point() { tone('triangle', 523, 523, 0.12, 0.22); tone('triangle', 784, 784, 0.2, 0.22, 0.11); },
  lose() { tone('triangle', 300, 150, 0.35, 0.22); },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, 0.3, 0.25, i * 0.14)); },
};
