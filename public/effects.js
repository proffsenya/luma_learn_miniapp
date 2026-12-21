// Frequencies in Hz. The same rising motif expands from one match to a full win.
const cues = {
  tap:   [0.08, 0.05, 610],
  flip:  [0.09, 0.045, 365, 490],
  hint:  [0.13, 0.055, 659, 880],
  miss:  [0.17, 0.085, 330, 247],
  right: [0.22, 0.085, 659, 988],
  win:   [0.25, 0.095, 659, 784, 988, 1175],
  goal:  [0.32, 0.105, 523, 659, 784, 1047, 1319],
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function enabled(key) {
  try { return localStorage.getItem('luma-'+key) !== 'off'; } catch { return true; }
}
export const effects = {sound:enabled('sound'), motion:enabled('motion')};
const animations = new Set();
const tones = new Set();
let context;
let paused = document.hidden;
let recording = false;
let ownsPlayback = false;

// Only request media playback for game audio. The WebView owns physical routing.
function playback(enabled) {
  try {
    const session = navigator.audioSession;
    if (!session) return;
    if (enabled && session.type !== 'playback') {
      session.type = 'playback';
      ownsPlayback = true;
    } else if (!enabled && ownsPlayback) {
      if (session.type === 'playback') session.type = 'auto';
      ownsPlayback = false;
    }
  } catch { /* Older WebViews may expose a read-only or partial API. */ }
}

export function recordingEffects(active) {
  recording = active;
  if (active) {
    silence();
    playback(false);
  } else if (context && !paused && effects.sound) {
    unlockAudio();
  }
}

function motionAllowed() {
  return effects.motion && !reduced.matches && !paused;
}

export function silence() {
  for (const tone of tones) tone.stop();
  tones.clear();
}

export function clearMotion() {
  for (const animation of animations) animation.cancel();
  animations.clear();
  document.querySelectorAll('.luma-sparks').forEach(el => el.remove());
}

function syncMotion() {
  document.documentElement.dataset.motion = motionAllowed() ? 'on' : 'off';
  if (!motionAllowed()) clearMotion();
}
syncMotion();
reduced.addEventListener?.('change',syncMotion);

export function pauseEffects(value) {
  paused = value;
  if (paused) {
    silence();
    playback(false);
    context?.suspend().catch(() => {});
  } else if (context && effects.sound && !recording) {
    unlockAudio();
  }
  syncMotion();
}
document.addEventListener('visibilitychange', () => pauseEffects(document.hidden));
window.addEventListener('pagehide', () => pauseEffects(true));
window.addEventListener('pageshow', () => pauseEffects(document.hidden));

// WebViews can require a user gesture, including after the app resumes.
export function unlockAudio() {
  if (!effects.sound || paused || recording) return;
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    playback(true);
    if (context?.state === 'closed' || context?.state === 'interrupted') {
      silence();
      if (context.state !== 'closed') context.close().catch(() => {});
      context = undefined;
    }
    context ??= new Audio();
    const current = context;
    if (current.state !== 'running') current.resume().catch(() => {
      if (context !== current || paused || recording) return;
      context = undefined;
      current.close().catch(() => {});
    });
  } catch { /* Practice remains usable without Web Audio. */ }
}

export function toggleEffect(key) {
  if (key !== 'sound' && key !== 'motion') return;
  effects[key] = !effects[key];
  try { localStorage.setItem('luma-'+key,effects[key] ? 'on' : 'off'); } catch {}
  if (key === 'motion') syncMotion();
  else if (!effects.sound) { silence(); playback(false); }
  else { unlockAudio(); play('right'); }
}

function play(name) {
  if (paused || recording || !effects.sound || window.speechSynthesis?.speaking) return;
  unlockAudio();
  if (!context) return;
  const [duration,spacing,...notes] = cues[name];
  try {
    silence();
    const start = context.currentTime + 0.008;
    notes.forEach((frequency,i) => {
      const time = start + i*spacing;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.type = 'sine';
      tone.frequency.setValueAtTime(frequency * (name === 'tap' ? 1.35 : 1.015),time);
      tone.frequency.exponentialRampToValueAtTime(frequency,time+0.035);
      volume.gain.setValueAtTime(0,time);
      volume.gain.linearRampToValueAtTime(name === 'tap' ? 0.045 : 0.085,time+0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001,time+duration);
      tone.connect(volume).connect(context.destination);
      tone.onended = () => { tones.delete(tone); tone.disconnect(); volume.disconnect(); };
      tones.add(tone);
      tone.start(time);
      tone.stop(time+duration+0.01);
    });
  } catch { /* Some webviews interrupt audio when the mic opens. */ }
}

function animate(node, frames, duration, delay=0) {
  if (!node?.animate || !motionAllowed()) return;
  const animation = node.animate(frames,{duration,delay,easing:'ease-out'});
  animations.add(animation);
  animation.onfinish = animation.oncancel = () => animations.delete(animation);
}

function sparks(node, big) {
  if (!node?.animate || !motionAllowed()) return;
  const rect = node.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'luma-sparks';
  layer.setAttribute('aria-hidden','true');
  const x = big ? innerWidth/2 : rect.left+rect.width/2;
  const y = big ? Math.min(230,innerHeight*0.35) : rect.top+rect.height/2;
  layer.style.left = x+'px';
  layer.style.top = y+'px';
  document.body.append(layer);
  const count = big ? 24 : 8;
  for (let i=0; i<count; i++) {
    const part = document.createElement('i');
    layer.append(part);
    const angle = i * Math.PI * 2 / count;
    const speed = (big ? Math.min(innerWidth*0.65,240) : 66)*(0.6+Math.random()*0.4);
    const frames = Array.from({length:9},(_,j) => {
      const t = j/8;
      const dx = Math.cos(angle)*speed*t;
      const dy = (Math.sin(angle)*speed-(big ? 140 : 15))*t+(big ? 320 : 44)*t*t;
      return { transform:`translate(${dx}px,${dy}px) rotate(${angle+7*t}rad) scale(${1-t*0.5})`, opacity:Math.min(1,4*(1-t)) };
    });
    animate(part,frames,big ? 900 : 460);
  }
  setTimeout(() => layer.remove(),big ? 940 : 500);
}

export function cue(name, selector) {
  play(name);
  if (!motionAllowed()) return;
  if (name === 'goal' || name === 'win' || name === 'right' && selector) clearMotion();
  const nodes = selector ? [...document.querySelectorAll(selector)] : [];
  for (const node of nodes) {
    if (name === 'miss') animate(node,[0,-4,4,-2,0].map(x => ({transform:`translateX(${x}px)`})),230);
    else animate(node,[{transform:'scale(.96)'},{transform:'scale(1.035)'},{transform:'scale(1)'}],240);
  }
  if (name === 'goal') {
    sparks(document.body,true);
    animate(document.querySelector('.streak-link svg'),[{transform:'scale(1)'},{transform:'scale(1.35) rotate(12deg)'},{transform:'scale(1)'}],490);
  } else if (name === 'win') sparks(nodes[0],true);
  else if (name === 'right' && nodes.length === 2) nodes.forEach(node => sparks(node,false));
}

export function enterTask() {
  clearMotion();
  if (!motionAllowed()) return;
  document.querySelectorAll('.lesson .panel,.study-card,.tiles .tile,.result').forEach((el,i) =>
    animate(el,[{opacity:0.45,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],190,i*18));
}
