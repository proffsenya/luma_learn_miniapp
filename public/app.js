import * as device from './voice-device.js';
import {effects, unlockAudio, toggleEffect, silence, cue, enterTask, clearMotion, pauseEffects, recordingEffects} from './effects.js';
import {levelProgress, levelThreshold, shuffle, exercises, gapFor, choices, needsPractice} from './practice.js';
const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
let telegram;
let state;
let screen = 'home';
let query = '';
let filter = 'all';
let round;
let importType = 'image';
let selectedPhoto;
let toastTimer;
let stateRequest = 0;
let lastStateJSON = '';

const icons = {
  support: '<path d="M3 13v-1a9 9 0 0 1 18 0v5a4 4 0 0 1-4 4h-4"/><rect x="3" y="11" width="4" height="7" rx="2"/><rect x="17" y="11" width="4" height="7" rx="2"/>',
  group: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M16 5a3.5 3.5 0 0 1 0 7m2 2a6 6 0 0 1 4 6"/>',
  mix: '<path d="M3 6h3c4 0 8 12 12 12h3m-3-3 3 3-3 3M3 18h3c1.5 0 3-2 4-4m4-5c1-2 2.5-3 4-3h3m-3-3 3 3-3 3"/>',
  gap: '<path d="M3 5h18M3 12h4m10 0h4M3 19h18M10 14h4"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0Z"/>',
  flip: '<path d="M3 11a9 9 0 0 1 15-6l3 3m0-6v6h-6M21 13a9 9 0 0 1-15 6l-3-3m0 6v-6h6"/>',
  pages: '<path d="M12 6Q7 2 2 5v15q5-3 10 1 5-4 10-1V5q-5-3-10 1v15"/>',
  cards: '<rect x="2" y="5" width="13" height="14" rx="2" transform="rotate(-12 8 12)"/><path d="m15 5 6 2q1 0 1 2l-3 11q0 2-2 1l-6-2"/>',
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1 0-4h14"/><path d="M8 7h8m-8 4h5"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8z"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6 6-6-6 6-6"/>',
  photo: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 16-5-5L5 21"/>',
  sparkle: '<path d="M11 2 9.4 7.4 4 9l5.4 1.6L11 16l1.6-5.4L18 9l-5.4-1.6zm7 12-.8 2.2-2.2.8 2.2.8.8 2.2.8-2.2 2.2-.8-2.2-.8z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5zm9 9-9 5-9-5m18 4-9 5-9-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  sound: '<path d="M11 5 6 9H3v6h3l5 4zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7"/>',
  pencil: '<path d="m16 4 4 4L8 20H4v-4zm-2 2 4 4"/>',
  inbox: '<path d="M5 4h14l3 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5z"/><path d="M2 14h6l2 3h4l2-3h6"/>',
  flame: '<path d="M12.1 2.3c.4 3.8 3.6 5.2 4.7 8.6.7-.5 1.2-1.6 1.4-2.7a9.3 9.3 0 0 1 2.4 5.9 8.6 8.6 0 1 1-17.2.1c0-2.4 1.1-4.9 2.8-6.5 0 1.4.4 2.4.9 2.8.8-2.6 2.8-4.4 5-8.2Z" fill="currentColor" stroke="none"/><path d="M12.1 12.4c.5 2.2 2.8 2.8 2.8 5a2.9 2.9 0 1 1-5.8 0c0-1.8 1.6-3.1 3-5Z" fill="#ffe8aa" stroke="none"/>',
};
const svg = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const err = message => `<p class="error" role="alert">${escape(message)}</p>`;
const tabs = [['home', 'Сегодня', 'home'], ['practice', 'Практика', 'cards'], ['dictionary', 'Словарь', 'pages'], ['profile', 'Профиль', 'profile']];
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const weekDate = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const sourceNames = { holst: 'Holst', upload: 'Из импорта', manual: 'Вручную' };
const due = card => card.due <= Date.now();
const plural = (n, forms) => n % 100 > 10 && n % 100 < 20 ? forms[2] : forms[n % 10 === 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 ? 1 : 2];

async function api(path, options = {}) {
  const headers = {
    'X-Telegram-Init-Data': telegram?.initData ?? '',
    'X-Luma-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  };
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api${path}`, { ...options, headers });
  const result = await response.json();
  if (!response.ok) {
    if (path === '/personal-holst/start' && result.retryAfterMs > 0)
      codeAvailableAt = Date.now() + result.retryAfterMs;
    throw Object.assign(new Error(result.error || 'Попробуй ещё раз.'),{status:response.status});
  }
  return result;
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });
async function load({ background = false } = {}) {
  const request = ++stateRequest;
  const next = await api('/state');
  if (request !== stateRequest || (background && !canRefresh())) return;
  codeAvailableAt = Date.now() + (next.holst?.retryAfterMs ?? 0);
  const snapshot = JSON.stringify(next);
  if (background && snapshot === lastStateJSON) {
    const count = app.querySelector('[data-due-count]')?.dataset.dueCount;
    if (count !== undefined && Number(count) !== state.cards.filter(due).length) render();
    return;
  }
  state = next;
  lastStateJSON = snapshot;
  render();
}

function canRefresh() {
  if ([...app.querySelectorAll('[data-form="board"] input, [data-form^="holst-"] input:not([type=checkbox])')].some(x => x.value)) return false;
  return !game?.busy && !document.hidden && !document.querySelector("dialog[open]") && !round &&
    !document.activeElement?.matches('input, textarea, select');
}

function refresh() {
  if (canRefresh()) load({ background: true }).catch(() => {});
}

function notice(message, duration = 2600) {
  toast.textContent = message;
  toast.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('shown'), duration);
}

function heading(title, description, action = '') {
  return `<header class="page-heading"><div><h1>${title}</h1><p>${description}</p></div>${action}</header>`;
}
const button = (label, action, icon, style = 'primary') =>
  `<button type="button" class="button ${style}" data-action="${action}">${icon ? svg(icon, 19) : ''}<span>${label}</span></button>`;
const empty = (title, copy, action = '') => `<div class="empty">${svg('inbox', 28)}<strong>${title}</strong><p>${copy}</p>${action}</div>`;
const visibleCards = () => state.cards.filter(card => {
  const found = [card.term, card.translation].some(value => value.toLowerCase().includes(query.trim().toLowerCase()));
  return found && (filter === 'all' || (filter === 'due' ? due(card) : card.origin === 'holst'));
});

function wordRows(cards, edit = false) {
  if (!cards.length) return empty('Здесь пока пусто', 'Добавь слово или попробуй другой запрос.');
  return cards.map(card => `<article class="word-row">
    <span class="word-letter">${escape(card.term[0].toUpperCase())}</span>
    <div class="word-main"><div class="word-term"><strong>${escape(card.term)}</strong><span class="ipa">${escape(card.ipa)}</span></div>
    <div class="translation">${escape(card.translation)}</div>${edit && card.example ? `<p class="example">${escape(card.example)}</p>` : ''}</div>
    <span class="source-tag ${card.origin === 'holst' ? 'holst-tag' : ''}">${escape(sourceNames[card.origin])}</span>
    ${edit ? `<button class="icon-button" data-action="edit" data-id="${card.id}" aria-label="Редактировать ${escape(card.term)}">${svg('pencil', 17)}</button>` : ''}
    <button class="icon-button sound-button" data-action="speak" data-id="${card.id}" aria-label="Произнести ${escape(card.term)}">${svg('sound', 18)}</button>
    ${edit ? `<button type="button" class="icon-button delete-card" data-action="delete-card" data-id="${card.id}" aria-label="Удалить ${escape(card.term)}">${svg('trash',18)}</button>` : ''}</article>`).join('');
}

const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let theme = 'auto';
try { theme = localStorage.getItem('luma-theme') || localStorage.getItem('wordroom-theme') || 'auto'; } catch { /* Private webview */ }
function applyTheme() {
  const scheme = theme === 'auto' ? (telegram?.initData ? telegram.colorScheme : systemTheme.matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = scheme;
  const color = scheme === 'dark' ? '#121621' : '#EEF4FC';
  document.querySelector('meta[name=theme-color]').content = color;
  if (telegram?.initData && telegram.isVersionAtLeast('6.9')) {
    telegram.setHeaderColor(color);
    telegram.setBackgroundColor(color);
  }
}
systemTheme.addEventListener('change', applyTheme);
applyTheme();

let game;
function newGame() {
  const cards = [];
  const used = new Set();
  const matched = new Set(state.matched);
  const available = state.cards.filter(c => !matched.has(c.id));
  const previous = state.cards.filter(c => matched.has(c.id));
  if (!available.length) shuffle(previous);
  const pool = [...available, ...previous];
  for (const card of pool) {
    const term = card.term.toLowerCase();
    const translation = card.translation.toLowerCase();
    if (used.has(term) || used.has(translation)) continue;
    cards.push(card);
    used.add(term);
    used.add(translation);
    if (cards.length === 3) break;
  }
  const translations = shuffle([...cards]);
  if (translations.length > 1 && translations.every((c,i) => c === cards[i])) translations.push(translations.shift());
  return { run:newRun(cards.length,'pairs'), cards, translations, solved: new Set(), queue: [], day: state.streak.week.find(d => d.today).day };
}

function tile(card, side) {
  const solved = game.solved.has(card.id);
  const text = card[side];
  const selected = game.selected?.id === card.id && game.selected.side === side;
  return `<button data-action="pair" data-id="${card.id}" data-value="${side}" lang="${side === 'term' ? 'en' : 'ru'}"
    class="tile ${text.length > 20 ? 'compact' : ''} ${solved ? 'solved' : ''}" aria-pressed="${selected}" ${solved ? 'disabled' : ''}>
    ${solved ? svg('check',16) : ''}${escape(text)}</button>`;
}

function pairGame() {
  if (!game || !state.streak.week.some(d => d.today && d.day === game.day) ||
      game.cards.some(c => !state.cards.some(s => s.id === c.id && s.term === c.term && s.translation === c.translation)) ||
      game.cards.length < Math.min(3,state.cards.length) && !game.solved.size && !game.selected) game = newGame();
  const { cards, translations, solved } = game;
  return `<section class="pair-game">
      <header><h2>Найди пары</h2><span aria-live="polite">${pairCount(game)}</span></header>
      ${!game.queue.length && solved.size === cards.length ? `<div class="won-round">${svg('sparkle',34)}<h3>Все пары найдены! +${game.xp} XP</h3>
        ${button('Следующий раунд','pair-next','arrow')}</div>`
        : `<div class="tiles">${cards.map((c,i) => tile(c,'term') + tile(translations[i],'translation')).join('')}</div>`}
    </section>`;
}

function goalText() {
  const {count,goal,todayDone} = state.streak;
  return todayDone ? 'Серия за сегодня засчитана' : `Для серии · ${count} из ${goal} ${goal === 1 ? 'слова' : 'слов'}`;
}

const streakTiers=[
  [1,'orange','оранжевый'],[3,'red','красный'],[7,'rose','розовый'],
  [14,'violet','фиолетовый'],[30,'gold','золотой'],[100,'mint','изумрудный']
];
function streakLook({current,todayDone,best}) {
  const phase=todayDone?'lit':current?'cold':best?'lost':'new';
  const tier=streakTiers.reduce((tier,item)=>item[0]<=current?item:tier,streakTiers[0]);
  const color=phase==='lit'?tier[1]:phase;
  const label={cold:'Продли до полуночи',lost:'Серия прервалась',new:'Зажги огонёк',lit:'День засчитан'}[phase];
  return {phase,color,label};
}

function streakFire(size,streak=state.streak) {
  const {phase}=streakLook(streak);
  return `<span class="fire-symbol" aria-hidden="true">${svg('flame',size)}${phase==='cold'?
    '<svg class="ice-crystal" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l4-1-1-4M17 18l-1-4 4-1M4 13l4 1-1 4M17 6l-1 4 4 1"/></svg>':''}</span>`;
}

function streakLink() {
  const n=state.streak.current;
  const days=n+' '+plural(n,['день','дня','дней']);
  return `<button class="streak-link" data-action="nav-home" aria-label="Серия — ${days}. ${streakLook(state.streak).label}. Открыть серию на главной">${streakFire(36)} ${days}</button>`;
}

function updateFire() {
  const shell=app.querySelector('.shell');
  if(!shell) return;
  shell.dataset.fire=streakLook(state.streak).color;
  shell.querySelector('.streak-link').outerHTML=streakLink();
  const cardPanda=shell.querySelector('.example-line .streak-panda');
  if(cardPanda) cardPanda.outerHTML=streakPanda();
}

function streakPanda(snow=false,streak=state.streak) {
  const {phase}=streakLook(streak);
  const cold=phase==='cold',sad=cold || phase==='lost';
  return `<img class="streak-panda" src="/${sad?'pip-cold':'pip'}.webp" alt="">
    ${cold && snow?'<span class="frost-dust" aria-hidden="true">❄︎<i>✦</i><b>❄︎</b></span>':''}`;
}

function home() {
  if (round?.interval) return practice();
  if (!state.cards.length) {
    const linked = state.holst?.boards.length || state.boards.length;
    const title = linked ? 'Мои доски Holst' : state.holst?.connected ? 'Добавить доску Holst' : 'Подключить Holst';
    return `<div class="dashboard welcome">
    ${streakCard(state.streak)}
      <section class="daily"><h1>Мой словарь</h1><p>Добавь первые слова для тренировки</p>${streakPanda(true)}</section>
      <section class="panel">
        <span class="source-icon">${svg('link',24)}</span>
        <h2>${linked ? 'Слова с уроков' : 'Перенеси слова из Holst'}</h2>
        <p>${linked ? 'Открой профиль, чтобы проверить импорт с доски.' : state.holst && !state.holst.connected ? 'Войди по почте Holst, подтверди код и вставь ссылку на доску.' : 'Вставь ссылку на доску в профиле.'}</p>
        ${button(title,'nav-profile','arrow')}
      </section>
      ${button('Добавить слово вручную','manual','plus','secondary')}
    </div>`;
  }
  const pending = state.cards.filter(due).length;
  return `<div class="dashboard">
    ${streakCard(state.streak)}
    ${dailyGoal()}
    ${pairGame()}
    <section class="today"><h2>Мои карточки</h2>
      <button data-action="review-due" data-due-count="${pending}" ${pending ? '' : 'disabled'}>${svg('cards',25)}
        <span>Повторение<small>${pending ? pending+' '+plural(pending,['слово','слова','слов'])+' по расписанию' : 'На сейчас всё повторено'}</small></span>
        ${svg(pending ? 'chevron' : 'check')}</button>
      <button data-action="manual">${svg('plus',25)}<span>Создать карточку</span>${svg('chevron')}</button>
    </section></div>`;
}

function dailyGoal() {
  const {goal,count,todayDone} = state.streak;
  const {phase}=streakLook(state.streak);
  return `<section class="daily">
      <h1>${todayDone ? 'Цель достигнута!' : phase==='cold'?'Согрей панду':phase==='lost'?'Начни новую серию':'Цель на сегодня'}</h1>
      <p>${todayDone ? 'Серия засчитана' : `Верно <b>${count}</b> из ${goal} ${goal === 1 ? 'слова' : 'слов'}`}</p>
      ${goal ? `<div class="goal-bar" aria-hidden="true">${Array.from({length:goal},(_,i) => `<i class="${i<count?'won':''}"></i>`).join('')}</div>` : ''}
      ${button('Начать микс','review-mix','arrow','mix-start')}
      ${streakPanda(true)}
    </section>`;
}

function pairCount(current) {
  return current.queue.length && current.solved.size===current.cards.length
    ? 'Сохраняем…' : current.solved.size+' из '+current.cards.length;
}

function refreshPairs() {
  const section=app.querySelector('.pair-game');
  if(!section) return;
  const y=window.scrollY;
  const height=section.offsetHeight;
  const template=document.createElement('template');
  template.innerHTML=pairGame();
  const next=template.content.querySelector('.pair-game');
  // Keep the surrounding page mounted and reserve the grid height on the win screen.
  if(next.querySelector('.won-round')) next.style.minHeight=height+'px';
  section.replaceWith(next);
  window.scrollTo(0,y);
}

function refreshPairProgress() {
  const y=window.scrollY;
  if(screen==='home') {
    app.querySelector('.daily').outerHTML=dailyGoal();
    app.querySelector('.streak-card').outerHTML=streakCard(state.streak);
  } else {
    app.querySelector('.pairs-practice [role=status]').textContent=goalText();
  }
  updateFire();
  window.scrollTo(0,y);
}

// The server checks run.step in order. Only advance it after a confirmed write.
async function savePairs(current) {
  current.busy=true;
  try {
    while(current.queue.length) {
      const answer=current.queue[0];
      const hit=answer.cardId===answer.pickedId;
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),8000);
      let result;
      try {
        result=await api('/match',{method:'POST',signal:controller.signal,
          body:JSON.stringify({...answer,run:current.run})});
      } catch(error) {
        // A lost response may have committed. Never replay a write automatically.
        for(const item of current.queue) if(item.cardId===item.pickedId) current.solved.delete(item.cardId);
        current.queue.length=0;
        current.selected=null;
        if(game===current) {
          const stale=error.status===409 || error.status===404;
          if(stale) game=newGame();
          refreshPairs();
          notice(stale ? error.message : 'Не удалось подтвердить ответы. Проверь соединение и повтори пары.');
          if(stale) load().catch(()=>{});
        }
        return;
      } finally { clearTimeout(timer); }
      current.queue.shift();
      runResult(current,result);
      if(game!==current) continue;
      state.matched=result.matched;
      state.streak=result.streak;
      const visible=app.querySelector('.pair-game');
      showReward(result,hit,Boolean(visible && !current.queue.length && !current.selected));
      if(!visible) continue;
      const won=!current.queue.length && current.solved.size===current.cards.length;
      if(hit) refreshPairProgress();
      if(won) {
        refreshPairs();
        cue(result.newStudyDay?'goal':'win','.won-round');
      } else if(result.newStudyDay) cue('goal');
    }
  } finally { current.busy=false; }
}

function pickPair(id, side) {
  const current=game;
  if (current.solved.has(id)) return;
  if (current.queue.length>=12) return notice('Сохраняем ответы. Подожди немного.');
  if(!current.started) {
    current.started=true;
    trackRun(current.run);
  }
  const first = current.selected;
  if (!first || first.side === side) {
    cue('tap');
    current.selected = first?.id === id ? null : { id, side };
    for (const tile of document.querySelectorAll('.tile')) {
      tile.classList.remove('miss');
      tile.setAttribute('aria-pressed', String(Boolean(current.selected && +tile.dataset.id === id && tile.dataset.value === side)));
    }
    return;
  }
  current.selected=null;
  const card=current.cards.find(c=>c.id===id);
  stateRequest++;
  current.queue.push({cardId:id,pickedId:first.id,translation:card.translation});
  if(!current.busy) void savePairs(current);
  const selector=`.tile[data-id="${id}"][data-value="${side}"], .tile[data-id="${first.id}"][data-value="${first.side}"]`;
  const hit=first.id===id;
  for(const node of app.querySelectorAll(selector)) {
    node.setAttribute('aria-pressed','false');
    if(hit) {
      node.disabled=true;
      node.classList.add('solved');
      node.insertAdjacentHTML('afterbegin',svg('check',16));
    } else {
      node.classList.add('miss');
      setTimeout(()=>node.classList.remove('miss'),300);
    }
  }
  if(hit) {
    current.solved.add(id);
    app.querySelector('.pair-game header span').textContent=pairCount(current);
    cue('right',selector);
  } else cue('miss');
}

function browseStep(step) {
  if (round?.mode !== 'browse') return;
  const next = round.index+step;
  if (next<0 || next>=round.cards.length) return;
  window.speechSynthesis?.cancel();
  round.index = next;
  if(next===round.cards.length-1 && !round.browsed) {
    round.browsed=true;
    trackRun(round.run,true);
  }
  round.revealed = round.hinted = false;
  render();
  enterTask();
}

let swipe;
app.addEventListener('pointerdown',event=>{
  swipe = null;
  if (round?.mode !== 'browse' || !event.isPrimary || !event.target.closest('.turn')) return;
  swipe = {id:event.pointerId,x:event.clientX,y:event.clientY};
  event.target.setPointerCapture?.(event.pointerId);
});
app.addEventListener('pointercancel',()=>{swipe=null;});
app.addEventListener('pointerup',event=>{
  if (!swipe || event.pointerId !== swipe.id) return;
  const dx = event.clientX-swipe.x, dy = event.clientY-swipe.y;
  swipe=null;
  if (Math.abs(dx)<40 || Math.abs(dx)<Math.abs(dy)*1.4) return;
  // The release after a swipe can also dispatch a click on the flip button.
  const suppress = e=>e.stopPropagation();
  event.target.addEventListener('click', suppress,{once:true});
  setTimeout(()=>event.target.removeEventListener('click',suppress), 100);
  browseStep(dx<0 ? 1 : -1);
});
document.addEventListener('keydown',event=>{
  if (round?.mode!=='browse' || dialog.open || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key==='ArrowRight' || event.key==='ArrowLeft') {
    event.preventDefault();
    browseStep(event.key==='ArrowRight' ? 1 : -1);
  }
});

function reviewRound() {
  const browse = round.mode === 'browse';
  const { cards, index } = round;
  const card = cards[index];
  const label = card.phrasal ? 'Фразовый глагол' : card.term.includes(' ') ? 'Выражение' : 'Слово';
  return `<div class="lesson ${browse ? 'browse' : ''}">
    <header><h1>${browse ? 'Карточки' : 'Повторение'}</h1><strong>${index + 1} из ${cards.length}</strong></header>
    ${browse ? `<progress value="${index+1}" max="${cards.length}" aria-label="Позиция в словаре"></progress>` :
    `<div class="segments" aria-hidden="true">${cards.map((_,i) => `<i class="${round?.marks[i] || (i === index ? 'filled' : '')}"></i>`).join('')}</div>`}
    <article class="study-card ${round?.revealed ? 'turned' : ''}">
      <button class="turn" data-action="home-reveal" aria-label="${round?.revealed ? 'Вернуться к слову' : 'Перевернуть карточку'}"></button>
      <div class="study-top">${label}<button data-action="speak" data-id="${card.id}" aria-label="Произнести">${svg('sound',22)}</button></div>
      <div class="faces">
        <div class="front">
          <h2 lang="en" class="${card.term.length > 15 ? 'long' : card.term.length > 10 ? 'medium' : ''}">${escape(card.term)}</h2>
          <p class="phonetics">${escape(card.ipa)}</p>
        </div>
        <div class="back">
          <strong class="meaning">${escape(card.translation)}</strong>
          <p lang="en">${escape(card.term)}</p>
        </div>
      </div>
      <div class="example-line">
        <div class="hint-area" aria-live="polite">${reviewHint()}</div>
        ${streakPanda()}
      </div>
    </article>
    <div class="actions">${reviewActions()}</div>
    ${browse ? '<p class="browse-note">Листай влево и вправо. Нажми, чтобы перевернуть.</p>' : ''}
    ${button('Выйти','finish','back','exit-round')}</div>`;
}

function reviewActions() {
  if (round.mode === 'browse') {
    const last = round.index === round.cards.length-1;
    return `<button class="button secondary" data-action="browse-prev" ${round.index===0?'disabled':''}>${svg('back',18)} Назад</button>
      ${last ? button('Сначала','browse-first','flip') : button('Дальше','browse-next','arrow')}`;
  }
  if (round.feedback) return button(round.index + 1 === round.cards.length ? 'К результатам' : 'Дальше', 'next', 'arrow');
  return `${button('Не помню','wrong','close','secondary')}${button('Помню','right','check')}`;
}

function turnCard(card, revealed) {
  round.revealed = revealed;
  card.classList.toggle('turned', revealed);
  card.querySelector('.turn').setAttribute('aria-label', revealed ? 'Вернуться к слову' : 'Перевернуть карточку');
  card.querySelector('.hint-area').innerHTML = reviewHint();
}

function reviewHint() {
  const example = round.cards[round.index].example?.trim();
  if (round.revealed) return `<span class="flip-note">${svg('flip',16)} Нажми, чтобы вернуться</span>`;
  const sample = round.hinted && example ? `<p class="sample" lang="en">${escape(example)}</p>` : '';
  const label = !example ? 'Подсказка · перевод' : round.hinted ? '2/2 · Перевод' : '1/2 · Пример';
  return `${sample}<button class="hint-button" data-action="hint" aria-label="Подсказка ${label}">${svg('sparkle',16)}${label}</button>
    <span class="flip-note">${svg('flip',15)} Нажми на карточку</span>`;
}

function boardRow(row) {
  const status = !row.last_sync ? 'В очереди'
    : (row.sync_ok ? `Добавлено слов за проверку — ${row.added}` : 'Ошибка импорта. Повторим автоматически') +
      ' · ' + new Date(row.last_sync).toLocaleString('ru', { dateStyle:'short', timeStyle:'short' });
  return `<article class="board-row">
    <a href="https://app.holst.so/board/${row.board}" target="_blank" rel="noopener noreferrer">${row.board}</a>
    <small>${status}</small>
    <div class="actions">
    <button class="button secondary" data-action="remove" data-value="${row.id}">Отключить</button></div>
  </article>`;
}
let codeAvailableAt = 0;
let codeTimer;
function updateCodeTimer() {
  clearTimeout(codeTimer);
  const button = document.querySelector('[data-form="holst-start"] button');
  if (!button || button.dataset.sending) return;
  const remaining = codeAvailableAt - Date.now();
  const seconds = Math.ceil(remaining / 1000);
  button.disabled = seconds > 0;
  if (seconds <= 0) {
    button.textContent = 'Получить код';
    return;
  }
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  button.textContent = 'Повторить через ' + clock;
  codeTimer = setTimeout(updateCodeTimer, remaining - (seconds - 1) * 1000);
}

function holstSteps(h) {
  const step = h.connected ? 2 : h.waiting ? 1 : 0;
  return `<ol class="connect-steps">${['Почта','Код','Доска'].map((title,i) =>
    `<li class="${i < step ? 'done' : ''}" ${step === i ? 'aria-current="step"' : ''}><span>${i < step ? svg('check',15) : i+1}</span>${title}</li>`).join('')}</ol>`;
}

const formatCount = n => n.toLocaleString('ru-RU');
let frameRefresh;
async function lessonPost(action,body) {
  if (frameRefresh && ['snapshot','analyze','frames'].includes(action)) await frameRefresh;
  return post('/personal-holst/'+action,body);
}
const wordCount = n => n+' '+plural(n,['слово','слова','слов']);
// The fast preview uses Holst coordinates and only raster images, never board HTML.
async function drawFrame({width,height,parts,images},intermediate=false) {
  const scale=1400/Math.max(width,height);
  const surface=document.createElement('canvas');
  surface.width=Math.max(1,Math.round(width*scale));
  surface.height=Math.max(1,Math.round(height*scale));
  const ctx=surface.getContext('2d');
  ctx.scale(scale,scale);
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,width,height);
  const decoded=await Promise.all(images.map(async src=>{
    if(!src) return null;
    if(src instanceof Image) return src;
    const image=new Image();
    image.src=src;
    await image.decode();
    return image;
  }));
  for (const {kind,x,y,width:w,height:h,asset,text,color} of parts) {
    if (kind==='image') {
      if(decoded[asset]) ctx.drawImage(decoded[asset],x,y,w,h);
      else {
        ctx.fillStyle='#e6ebf2';
        ctx.fillRect(x,y,w,h);
      }
      continue;
    }
    const note=kind==='sticker';
    const pad=note?Math.min(w,h)*.07:0;
    if(note || kind==='shape' || kind==='file') {
      ctx.fillStyle=color || (note?'#fff1a7':'#eff3fa');
      ctx.fillRect(x,y,w,h);
    }
    if(!text) continue;
    const inner=w-2*pad;
    let size=Math.min((h-2*pad)*.82,Math.sqrt(inner*h*1.35/text.length),note?w*.24:w);
    let lines;
    for(let i=0;i<10;i++) {
      ctx.font=size+'px sans-serif';
      lines=[];
      for(const paragraph of text.split('\n')) {
        let line='';
        for(const word of paragraph.split(/\s+/)) {
          const next=line?line+' '+word:word;
          if(line && ctx.measureText(next).width>inner) { lines.push(line); line=word; }
          else line=next;
        }
        lines.push(line);
      }
      if(lines.length*size*1.15<=h-2*pad || i===9) break;
      size*=.85;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(x,y,w,h);
    ctx.clip();
    ctx.fillStyle=kind==='text' && color ? color : '#192138';
    ctx.textBaseline='middle';
    ctx.textAlign=note?'center':'left';
    const lineHeight=Math.min(size*1.15,(h-2*pad)/lines.length);
    lines.forEach((line,i)=>ctx.fillText(line,x+(note?w/2:pad),y+h/2+(i-(lines.length-1)/2)*lineHeight,inner));
    ctx.restore();
  }
  return intermediate ? surface : surface.toDataURL('image/jpeg',.9);
}

function frameViewer(row,list,submit) {
  const cache=new Map();
  async function picture(id,full,active,paint) {
    const cached=cache.get(id);
    if (cached && (!full || !cached.quick)) return cached;
    const body={id:row.id,frame:id};
    const refreshing=frameRefresh;
    let fast=!full && await lessonPost('preview-layout',body);
    if(fast?.miss && refreshing) {
      await refreshing;
      if(!active()) return;
      fast=await lessonPost('preview-layout',body);
    }
    if(!active()) return;
    let result;
    if(fast.layout) {
      const {layout,count,version}=fast;
      layout.images=[];
      let next=0,loaded=0;
      async function worker() {
        while(active() && next<count) {
          const index=next++;
          try {
            const {image}=await lessonPost('preview-image',{...body,index,version});
            if(!image || !active()) continue;
            const decoded=new Image();
            decoded.src=image;
            await decoded.decode();
            layout.images[index]=decoded;
            loaded++;
          } catch { continue; }
          if(active() && loaded<count) paint(await drawFrame(layout,true));
        }
      }
      if(count) paint(await drawFrame(layout,true));
      await Promise.all(Array.from({length:Math.min(count,4)},worker));
      if(!active()) return;
      if(count && !loaded && !layout.parts.some(p=>p.text))
        throw new Error('Не удалось загрузить картинки. Попробуй полный снимок Holst.');
      result={src:await drawFrame(layout),quick:true,partial:layout.partial || loaded<count};
      if(loaded<count) return result;
    } else {
      const {image,layout}=await lessonPost('snapshot',{...body,quick:!full});
      result={src:layout?await drawFrame(layout):image,quick:Boolean(layout),partial:layout?.partial};
    }
    cache.delete(id);
    if(cache.size>=8) cache.delete(cache.keys().next().value);
    cache.set(id,result);
    return result;
  }
  list.addEventListener('click',event=>{
    const trigger=event.target.closest('[data-snapshot]');
    if(!trigger) return;
    const group=trigger.closest('.frame-group');
    const options=group?[...group.querySelectorAll('[data-snapshot]')]:[trigger];
    const viewer=document.createElement('dialog');
    viewer.className='frame-viewer';
    viewer.setAttribute('aria-labelledby','snapshot-title');
    viewer.innerHTML=`<div class="dialog-header"><h2 id="snapshot-title"></h2>
      <button type="button" class="icon-button" aria-label="Закрыть превью">${svg('close')}</button></div>
      <div class="snapshot-canvas"></div>
      <div class="snapshot-tools">
        <button type="button" class="icon-button" aria-label="Предыдущий вариант">${svg('back')}</button>
        <span role="status"></span>
        <button type="button" class="icon-button" aria-label="Следующий вариант">${svg('arrow')}</button>
      </div>
      <button type="button" class="button primary">Выбрать фрейм</button>
      <button type="button" class="full-snapshot" hidden>Полный снимок Holst</button>`;
    document.body.append(viewer);
    const [close,prev,next,choose,fullButton]=viewer.querySelectorAll('button');
    const canvas=viewer.querySelector('.snapshot-canvas');
    let index=options.indexOf(trigger);
    close.onclick=()=>viewer.close();
    viewer.onclose=()=>viewer.remove();
    fullButton.onclick=()=>draw(true);
    const status=viewer.querySelector('.snapshot-tools [role=status]');
    let revision=0;
    async function draw(full=false) {
      const currentRevision=++revision;
      const active=()=>viewer.open && revision===currentRevision;
      fullButton.hidden=true;
      const current=options[index];
      const id=current.dataset.snapshot;
      const title=current.dataset.title;
      viewer.querySelector('h2').textContent=title;
      status.textContent=group?'Вариант '+(index+1)+' из '+options.length:'';
      prev.hidden=next.hidden=!group;
      prev.disabled=index===0;
      next.disabled=index===options.length-1;
      choose.disabled=false;
      canvas.classList.remove('zoomed');
      canvas.innerHTML=`<p class="field-hint" role="status">${full?'Загружаем полный снимок из Holst…':'Открываем превью…'}</p>`;
      try {
        const image=new Image();
        image.alt=title;
        const zoom=document.createElement('button');
        zoom.type='button';
        zoom.setAttribute('aria-label','Увеличить превью');
        zoom.append(image);
        zoom.onclick=()=>{
          const enlarged=canvas.classList.toggle('zoomed');
          zoom.setAttribute('aria-label',enlarged?'Уменьшить превью':'Увеличить превью');
          if(!enlarged) canvas.scrollTo(0,0);
        };
        const prefix=status.textContent+(group?' · ':'');
        const result=await picture(id,full,active,surface=>{
          if(!active()) return;
          zoom.replaceChildren(surface);
          if(!zoom.isConnected) canvas.replaceChildren(zoom);
          status.textContent=prefix+'Загружаем картинки…';
        });
        if(!active()) return;
        image.src=result.src;
        await image.decode();
        if(!active()) return;
        zoom.replaceChildren(image);
        if(!zoom.isConnected) canvas.replaceChildren(zoom);
        fullButton.hidden=!result.quick;
        status.textContent=prefix+(result.partial?'Упрощённое превью':'Нажми для увеличения');
      } catch(error) {
        if(!active()) return;
        status.textContent='';
        canvas.innerHTML=`<div>${err(error.message)}<button type="button" class="button secondary">Повторить</button></div>`;
        canvas.querySelector('button').onclick=()=>draw(true);
      }
    }
    prev.onclick=()=>{index--;draw();};
    next.onclick=()=>{index++;draw();};
    choose.onclick=()=>{
      const radio=options[index].closest('.frame-option').querySelector('input');
      radio.checked=true;
      submit.disabled=false;
      viewer.close();
      radio.focus();
      radio.scrollIntoView({block:'nearest'});
    };
    viewer.showModal();
    draw();
  });
}

async function pickFrame(row) {
  showDialog('Выбери фрейм','<p class="field-hint" role="status">Загружаем уроки из Holst…</p>');
  const status=dialog.querySelector('[role=status]');
  try {
    const {frames,refresh}=await lessonPost('frames',{id:row.id,history:true,cached:true});
    if (!dialog.open || !status.isConnected) return;

    showDialog('Выбери фрейм',`<form class="form-stack" data-form="analyze" data-id="${row.id}">
      <div class="frame-search"><input type="search" aria-label="Поиск фрейма" placeholder="Номер или название урока">
        <button type="button" class="icon-button" aria-label="Обновить список" data-refresh>${svg('flip',19)}</button></div>
      <small class="field-hint" role="status" hidden></small>
      <div class="frame-list"></div>
      <label class="checkbox"><input type="checkbox" name="nearby" checked>Стикеры над и под фреймом</label>
      <small class="field-hint">DeepSeek предложит слова. Ты решишь, какие добавить.</small>
      <div class="form-error"></div><button class="button primary" disabled>Найти слова</button>
    </form>`);
    const list=dialog.querySelector('.frame-list');
    const search=dialog.querySelector('input[type=search]');
    const submit=dialog.querySelector('.primary');
    const canonical=title=>title.trim().replace(/^frame\s*(?=\d)/i,'Фрейм ').toLowerCase();
    const groups=new Map();
    function regroup(items) {
      groups.clear();
      for(const f of items) {
        const key=canonical(f.title);
        if(!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(f);
      }
    }
    regroup(frames);
    frameViewer(row,list,submit);
    function option(f,title,checked) {
      return `<div class="frame-option"><label><input type="radio" name="frame" value="${f.id}" ${checked?'checked':''}>
        <span>${escape(title)}<small>${f.added?'✓ Добавлено '+wordCount(f.added):''}${f.draft?' Подборка готова':''}</small></span></label>
        <button type="button" data-snapshot="${f.id}" data-title="${escape(f.title)}" aria-label="Превью, ${escape(title)}">${svg('photo',16)}Превью</button></div>`;
    }
    function filterFrames() {
      const term=canonical(search.value);
      const matches=[...groups].filter(([key])=>/^\d+$/.test(term) ? key.match(/\d+/g)?.includes(term) : key.includes(term));
      const single=matches.length===1 && matches[0][1].length===1;
      list.innerHTML=matches.map(([,group])=>{
        if(group.length===1) return option(group[0],group[0].title,single);
        const title=group[0].title.replace(/^frame\s*(?=\d)/i,'Фрейм ');
        const spread=k=>Math.max(...group.map(f=>f[k]))-Math.min(...group.map(f=>f[k]));
        const axis=spread('y')>spread('x')?'y':'x';
        const direction=spread(axis)>0 ? (axis==='x'?'слева направо':'сверху вниз') : '';
        const sorted=[...group].sort((a,b)=>a[axis]-b[axis] || a.id.localeCompare(b.id));
        return `<details class="frame-group" ${matches.length===1?'open':''}>
          <summary>${escape(title)} · ${wordCountFrames(group.length)}</summary>
          ${direction?`<p class="field-hint">Варианты расположены ${direction}</p>`:''}
          ${sorted.map((f,i)=>option(f,'Вариант '+(i+1),false)).join('')}
        </details>`;
      }).join('') || (groups.size?'<p class="field-hint">Фрейм не найден</p>':'<p class="field-hint">На доске пока нет фреймов.</p>');
      submit.disabled=!single;
      list.scrollTop=0;
    }
    function wordCountFrames(n) { return n+' '+plural(n,['вариант','варианта','вариантов']); }
    list.addEventListener('toggle',event=>{
      const selected=event.target.querySelector('input:checked');
      if(!event.target.open && selected) { selected.checked=false; submit.disabled=true; }
    },true);
    const reload=dialog.querySelector('[data-refresh]');
    const hint=dialog.querySelector('[role=status]');
    function refreshList() {
      if (frameRefresh) return;
      reload.disabled=true;
      hint.hidden=false;
      hint.textContent='Обновляем список из Holst…';
      frameRefresh=lessonPost('frames',{id:row.id,history:true}).then(({frames:next})=>{
        if (!dialog.open || !list.isConnected) return;
        hint.hidden=true;
        if (document.querySelector('.frame-viewer[open]')) return;
        const selected=list.querySelector('input:checked')?.value;
        const expanded=new Set([...list.querySelectorAll('details[open]')].map(d=>d.querySelector('input').value));
        const scroll=list.scrollTop;
        regroup(next);
        filterFrames();
        for(const details of list.querySelectorAll('details')) {
          if (expanded.has(details.querySelector('input').value)) details.open=true;
        }
        if (selected) {
          const input=list.querySelector(`input[value="${selected}"]`);
          if (input) {
            const parent=input.closest('details');
            if(parent) parent.open=true;
            input.checked=true;
            submit.disabled=false;
          } else {
            const checked=list.querySelector('input:checked');
            if(checked) checked.checked=false;
            submit.disabled=true;
            hint.hidden=false;
            hint.textContent='Выбранный фрейм удалён. Выбери другой.';
          }
        }
        list.scrollTop=scroll;
      }).catch(()=>{hint.textContent='Не удалось обновить список. Показываем сохранённые фреймы.';})
        .finally(()=>{reload.disabled=false;frameRefresh=null;});
    }
    reload.onclick=refreshList;
    if (refresh) refreshList();
    search.oninput=filterFrames;
    list.onchange=()=>{submit.disabled=false;};
    filterFrames();
  } catch(e) {status.textContent=e.message;}
}

async function previewLesson(id,skip=false) {
  showDialog('Слова из Holst','<p role="status">Открываем подборку…</p>');
  const status=dialog.querySelector('[role=status]');
  try {
    const {title,cards}=await lessonPost('preview',{id});
    if(!status.isConnected||!dialog.open) return;
    const remaining=state.holst.drafts.length;
    showDialog(escape(title),`<form class="form-stack lesson" data-form="save-lesson" data-id="${id}">
      ${remaining>1?`<small class="field-hint">Подборок на проверку · ${remaining}</small>`:''}
      <div class="lesson-selection">
        <p class="field-hint" role="status"></p>
        ${cards.length?'<button type="button" data-toggle-all></button>':''}
      </div>
      ${cards.length?'<p class="field-hint">Сними галочки со слов, которые уже знаешь.</p>':''}
      <div class="frame-list">${cards.map(c=>`<label>
        <input type="checkbox" name="selected" value="${c.index}" ${c.checked?'checked':''}>
        <span>${escape(c.term)}<small>${escape(c.translation)}</small></span></label>`).join('')}
      </div>
      <div class="form-error"></div><button class="button primary">Добавить</button>
      <button type="button" class="button secondary" data-action="holst-skip" data-value="${id}">Пропустить</button>
    </form>`);
    const form=dialog.querySelector('form');
    const button=form.querySelector('.primary');
    const toggle=form.querySelector('[data-toggle-all]');
    const boxes=[...form.querySelectorAll('input[name=selected]')];
    const update=()=>{
      const n=boxes.filter(box=>box.checked).length;
      const available=boxes.filter(box=>!box.disabled).length;
      if(toggle) {
        toggle.hidden=!available;
        toggle.textContent=n===available?'Снять все галочки':'Выбрать все';
      }
      form.querySelector('[role=status]').textContent=cards.length ? 'Найдено '+cards.length+' · выбрано '+n : 'Новых слов с переводом нет.';
      button.textContent='Добавить '+wordCount(n);
      button.disabled=!n;
    };
    toggle?.addEventListener('click',()=>{
      const select=boxes.some(box=>!box.disabled && !box.checked);
      for(const box of boxes) box.checked=select && !box.disabled;
      update();
    });
    form.onchange=update;
    update();
    if(skip) form.querySelector('[data-action=holst-skip]').click();
  } catch(e) { status.textContent=e.message; }
}

async function followAnalysis(id) {
  showDialog('Ищем слова',`<p role="status" class="field-hint">Читаем фрейм…</p>
    <p class="field-hint">Можно закрыть Luma. Подборка сохранится в профиле.</p>
    <button class="button secondary" data-action="holst-cancel-analysis" data-value="${id}">Остановить</button>`);
  const status=dialog.querySelector('[role=status]');
  while(dialog.open && status.isConnected) {
    await new Promise(resolve=>setTimeout(resolve,status.dataset.polled?1500:450));
    status.dataset.polled='1';
    if(!dialog.open || !status.isConnected) return;
    try {
      const job=await lessonPost('analysis-status',{id});
      if(!dialog.open || !status.isConnected) return;
      if(job.running) {status.textContent=job.total?'Обработано '+job.processed+' из '+job.total:'Читаем фрейм…';continue;}
      await load();
      if(!dialog.open || !status.isConnected) return;
      if(job.draft) return previewLesson(job.draft);
      status.textContent=job.error||job.warning||'Новых слов для добавления нет.';
      dialog.querySelector('[data-action=holst-cancel-analysis]')?.remove();
      return;
    } catch(e) {status.textContent=e.message;return;}
  }
}

const boardTitle=b=>b.board_name || 'Доска Holst · '+b.board.slice(0,8);
let loadingNames=false;
async function loadBoardNames() {
  const boards=state.holst?.boards;
  if (loadingNames || !state.holst?.connected || !boards.some(b=>b.name_retry_at<=Date.now())) return;
  loadingNames=true;
  try {
    const {names}=await lessonPost('names',{});
    for (const info of names) {
      const current=state.holst?.boards.find(b=>b.id===info.id);
      if (!current) continue;
      Object.assign(current,info);
      const label=app.querySelector(`[data-board-title="${info.id}"]`);
      if (label) label.textContent=boardTitle(current);
    }
  } catch { /* Keep the board link usable while Holst is unavailable. */ }
  finally {loadingNames=false;}
}

function holstPanel(h) {
  const action = (key, title, id = '', primary = false) =>
    `<button type="button" class="button ${primary ? 'primary' : 'secondary'}" data-action="holst-${key}" data-value="${id}">${title}</button>`;
  const form = (key, label, input, title) => `<form data-form="holst-${key}" class="form-stack">
    <label>${label}<input ${input} required></label><div class="form-error"></div>
    <button class="button primary">${title}</button></form>`;
  if (h.waiting) return `${holstSteps(h)}<p class="field-hint">Введи код из письма Holst в течение 5 минут. Если письма нет, проверь спам.</p>
    ${form('confirm','Код из письма','name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10"','Подтвердить код')}
    ${action('logout','Отменить вход')}`;
  if (!h.connected) return `${holstSteps(h)}
    <p class="field-hint">Укажи почту своего аккаунта Holst. После подтверждения кода сможешь добавить доску по ссылке.</p>
    ${form('start','Почта Holst','name="email" type="email" autocomplete="email" autocapitalize="none" maxlength="254" placeholder="Электронная почта"','Получить код')}
    <small class="privacy">Вход через неофициальный holst-cli. Luma сохранит сессию ${state.local ? 'на этом компьютере' : 'на сервере'}. Код не сохраняется.</small>`;
  const attach = `<form data-form="holst-connect" class="form-stack">
    <label>Ссылка на доску<input name="url" type="url" placeholder="https://app.holst.so/share/b/…" maxlength="4096" required></label>
    <label class="checkbox"><input name="watch" type="checkbox" checked>Проверять новые уроки и изменения</label>
    <small class="field-hint">Каждые 30 минут. Только новые и изменённые материалы во фреймах отправляются в DeepSeek. Распознавание платное.</small>
    <div class="form-error"></div><button class="button primary">Подключить доску</button>
  </form>`;
  const boards=h.boards.filter((b,i)=>h.boards.findIndex(x=>x.board===b.board)===i);
  return `${boards.length?'':holstSteps(h)+attach}
    ${!h.enabled?'<p class="sync-hint">Для распознавания нужен ключ DeepSeek.</p>':''}
    ${h.lessonJob?.running?action('follow','Ищем слова · '+h.lessonJob.processed,h.lessonJob.id):''}
    ${(h.drafts||[]).map(d=>`<article class="board-row"><strong>${escape(d.title)}</strong>${action('preview','Посмотреть слова · '+d.count,d.draft,true)}</article>`).join('')}
    ${boards.map(b=>`<article class="board-row">
      <strong data-board-title="${b.id}">${escape(boardTitle(b))}</strong>
      <a class="board-id" href="https://app.holst.so/board/${b.board}" target="_blank" rel="noopener noreferrer" aria-label="Открыть доску ${b.board} в Holst">${b.board} ↗</a>
      <small>${b.watching?'Автопроверка каждые 30 минут':'Проверка вручную'}${b.watch_error?' · '+escape(b.watch_error):''}</small>
      ${h.enabled?action('pick','Выбрать фрейм',b.id,true):''}
      <details class="more-boards"><summary>Настройки доски</summary>
        <label class="checkbox nearby"><input type="checkbox" data-watch="${b.id}" ${b.watching?'checked':''}>Проверять только изменения</label>
        <p class="field-hint">Новые фреймы, изменения внутри и стикеры рядом. DeepSeek обрабатывает новые материалы платно. Уведомления включаются в разделе «Новые слова».</p>
        ${action('disconnect','Отключить доску',b.id)}
      </details></article>`).join('')}
    ${h.last?`<div class="board-row"><small>Последний импорт · ${escape(h.last.title)} · ${wordCount(h.last.count)}</small>${action('undo','Отменить последний импорт',h.last.batch)}</div>`:''}
    ${boards.length?`<details class="more-boards"><summary>Добавить ещё одну доску</summary>${attach}</details>`:''}
    <div class="logout">${action('logout','Выйти из Holst')}</div>`;
}

function panda(happy) {
  return `<svg class="panda ${happy?'cheer':'coach'}" viewBox="0 0 100 94" aria-hidden="true">
    <path fill="#315cff" d="M19 70Q50 57 81 70L52 94Z"/>
    <g fill="#ac4321" stroke="#f87525" stroke-width="6"><path d="M8 40Q2 -14 38 22Z"/><path d="M92 40Q98 -14 62 22Z"/></g>
    <path fill="#ff802e" d="M50 13C15 13 2 42 4 56C6 81 94 83 96 56C98 42 85 13 50 13"/>
    <g fill="#fff0d8"><path d="M33 38C0 33 0 73 46 74L38 62Q23 56 33 38M67 38C100 33 100 73 54 74L62 62Q77 56 67 38"/>
    <ellipse cx="50" cy="61" rx="19" ry="14"/><ellipse cx="34" cy="31" rx="7" ry="4"/><ellipse cx="66" cy="31" rx="7" ry="4"/></g>
    <g fill="#45261c"><ellipse cx="50" cy="55" rx="6" ry="4"/>
    ${happy ? '<path d="M24 47Q31 34 38 47M62 47Q69 34 76 47" stroke="#45261c" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M42 61Q50 79 58 61Z"/>' :
    '<ellipse cx="31" cy="45" rx="5" ry="7"/><ellipse cx="69" cy="45" rx="5" ry="7"/><path d="M44 62Q50 67 56 62" fill="none" stroke="#45261c" stroke-width="3" stroke-linecap="round"/><g fill="white"><circle cx="33" cy="43" r="2"/><circle cx="71" cy="43" r="2"/></g>'}</g>
    <g fill="#ffb091"><ellipse cx="24" cy="55" rx="6" ry="3"/><ellipse cx="76" cy="55" rx="6" ry="3"/></g></svg>`;
}

function showReward(result, hit, display=true) {
  const r = result.reward;
  if (!r) return;
  Object.assign(state.progress, {level:r.level,xp:r.xp,combo:r.combo});
  const day = state.progress.days.at(-1);
  day.count = (day.count || 0)+1;
  if(!display) return;
  const message = [
    result.newStudyDay && (state.streak.current>1?'Серия продлена!':'Огонёк зажжён!'),
    r.levelUp && 'Уровень '+r.level+'!',
    r.bonus && 'Комбо ×'+r.combo+'!',
    !hit && 'Попробуй ещё, ты справишься!',
    r.finish && 'Раунд завершён'
  ].filter(Boolean).join(' · ');
  const accent = r.bonus || r.levelUp || result.newStudyDay;
  notice('',accent ? 2100 : 1100);
  toast.innerHTML = `<div class="reward ${accent ? 'milestone' : ''}" data-combo="${r.bonus || 0}">${panda(hit)}
    <span>${message || 'Верно!'}${r.gained ? ` <b>+${r.gained} XP</b>` : ''}</span></div>`;
  if (r.bonus && !result.newStudyDay) cue('win','.reward');
}

function levelPanel() {
  const {xp,combo} = state.progress;
  const {level,earned,required}=levelProgress(xp);
  return `<section class="panel levels">
    <div class="level-head">${['cold','lost'].includes(streakLook(state.streak).phase)?'<img class="panda streak-panda" src="/pip-cold.webp" alt="">':panda(true)}<div><h2>Уровень ${level}</h2><small>До уровня ${level+1} осталось ${formatCount(required-earned)} XP</small></div></div>
    <div class="level-track"><progress value="${earned}" max="${required}" aria-label="Прогресс до уровня ${level+1}"></progress>
      <strong>${formatCount(earned)} / ${formatCount(required)} XP</strong></div>
    <div class="level-total"><span>Всего накоплено</span><strong>${formatCount(xp)} XP</strong></div>
    <div class="level-footer"><span>⚡ Комбо ×${combo}</span><span>${streakLook(state.streak).label}</span></div>
    <details><summary>Как это работает</summary>
    Шкала показывает опыт с начала текущего уровня. При повышении лишние очки переходят на следующий уровень. До второго уровня нужно 100 XP. Каждый следующий переход стоит на 50 XP больше. За верный ответ даём 5 XP. Бонус 10 XP за завершение раунда получишь, если ответишь правильно хотя бы раз. За 3, 5 и каждые 10 верных ответов подряд в течение дня добавляем 3, 5 и 10 XP соответственно. Ошибка обнуляет комбо.
    <p>В полночь огонёк и панда замерзают. Выполни цель до следующей полуночи, чтобы отогреть их и продлить серию. Пропустишь день — серия начнётся заново.</p></details>
  </section>`;
}

const shortDate = day => new Date(day+'T00:00:00Z').toLocaleDateString('ru',{day:'numeric',month:'short',timeZone:'UTC'});
function statsPanel() {
  const {days} = state.progress;
  const total = state.cards.reduce((s,c)=>s+c.attempts,0);
  const hits = state.cards.reduce((s,c)=>s+c.correct,0);
  const learned = state.cards.filter(c=>c.stage>=5).length;
  const learning = state.cards.filter(c=>c.attempts && c.stage<5).length;
  const difficult = state.cards.filter(c=>c.attempts>c.correct)
    .sort((a,b)=>(b.attempts-b.correct)-(a.attempts-a.correct) || a.stage-b.stage).slice(0,5);
  const offset = (new Date(days[0].day).getUTCDay()+6)%7;
  return `<section class="panel stats"><h2>Моя статистика</h2>
    <div class="metrics">${[[learned,'Выучено'],[learning,'В работе'],[total?Math.round(100*hits/total)+'%':'—','Точность']].map(([v,t])=>`<div><b>${v}</b>${t}</div>`).join('')}</div>
    <small class="field-hint">Ещё не начато — ${state.cards.length-learned-learning}. Выучены слова с интервалом повторения 30 дней. Точность учитывает ответы по карточкам словаря без игры в пары.</small>
    <h3>Активность за 30 дней</h3>
    <div class="heatmap">${weekdays.map(d=>`<span>${d}</span>`).join('')}${'<i></i>'.repeat(offset)}
      ${days.map(({day,count})=>{
        const strength = count===null ? 'past' : count>=20?4:count>=10?3:count>=5?2:count?1:0;
        const label = shortDate(day)+' · '+(count===null?'была активность':count+' '+plural(count,['ответ','ответа','ответов']));
        return `<button data-action="activity" data-value="${label}" aria-label="${label}" data-heat="${strength}">${Number(day.slice(-2))}</button>`;
      }).join('')}
    </div>
    <div class="heat-key">Меньше ${[0,1,2,3,4].map(n=>`<i data-heat="${n}"></i>`).join('')} Больше</div>
    <small class="field-hint" id="day-info" role="status">Нажми на день, чтобы увидеть число ответов.</small>
    ${days.some(d=>d.count===null)?'<small class="field-hint">Пунктиром отмечены занятия без точного числа ответов.</small>':''}
    <h3>Самые сложные слова</h3>
    ${difficult.map(c=>`<div class="hard-word"><span>${escape(c.term)}<small>${escape(c.translation)}</small></span><b>${c.attempts-c.correct} из ${c.attempts}</b></div>`).join('') || '<small class="field-hint">Пока нет ошибок.</small>'}
    ${difficult.length ? '<small class="field-hint">Ошибки из общего числа попыток</small>' : ''}
    ${state.cards.some(needsPractice) ? button('Работа над ошибками','review-errors','arrow','secondary') : ''}
  </section>`;
}

function goalPicker() {
  const {target,todayDone} = state.streak;
  const options = [[5,'Лёгкий'],[10,'Обычный'],[20,'Интенсивный'],[30,'Максимальный']];
  const hint = todayDone ? 'Сегодняшний день уже засчитан. Новая цель для серии начнёт действовать завтра.' :
    'Засчитываются разные слова во всех режимах. Ошибки не сбрасывают прогресс.';
  return `<section class="panel goal-picker"><h2>Цель на день</h2>
    <div class="goal-options" role="group" aria-label="Слов в день">
      ${options.map(([n,label]) => `<button data-action="goal" data-value="${n}" aria-pressed="${target===n}">
        <span>${label}</span><strong>${n} слов</strong>${target===n ? svg('check',17) : ''}
      </button>`).join('')}
    </div>
    <p class="field-hint">${hint} ${state.cards.length < target ? 'Пока слов меньше цели, достаточно пройти весь словарь.' : ''}</p>
  </section>`;
}

function openGuide() {
  const sections = [
    ['С чего начать', [
      ['plus','Добавить слова','Нажми «+» вверху экрана. Добавь слово с переводом вручную, вставь список или загрузи фото. Проверь результат в «Словаре». Для импорта с доски открой Holst в профиле.'],
      ['cards','Повторение','На экране «Сегодня» открой «Повторение». Вспомни перевод и нажми на карточку, чтобы проверить себя. Если есть пример, его можно открыть до перевода.',
        '«Помню» увеличивает интервал до 1, 3, 7, 14 и затем 30 дней. «Не помню» открывает ответ. Перейди дальше, когда будешь готов. Слово вернётся через 10 минут.',
        'В раунде до 12 слов. Сначала идут те, которые уже пора повторить, затем новые. Если кнопка неактивна, на сейчас всё повторено.'],
      ['layers','Карточки','В «Практике» открой «Карточки». Листай весь словарь влево и вправо или используй кнопки. Нажми на карточку, чтобы увидеть перевод, и ещё раз, чтобы вернуться к слову. Просмотр не даёт XP и не идёт в зачёт дня.']
    ]],
    ['Практика', [
      ['mix','Микс','Если не знаешь, что выбрать, начни с «Микса». Он чередует перевод, произношение, аудирование и пропуски. Сложные слова попадаются чаще. В одном раунде каждое слово встречается один раз.'],
      ['bolt','Блиц','За 60 секунд выбери как можно больше верных переводов. После ответа следующее слово появится само. Для старта нужны четыре разных перевода в словаре.'],
      ['clock','Работа над ошибками','Переводи на русский слова, в которых ошибался. Чтобы убрать слово из этого списка, дай по нему два верных ответа подряд. Если ошибок нет, режим пока закрыт.'],
      ['check','Выбор перевода','Прочитай английское слово и нажми на один из четырёх переводов. Проверь ответ и нажми «Дальше». Режим откроется, когда в словаре будет четыре разных перевода.'],
      ['link','Найди пары','Нажми на английское слово и его перевод в любом порядке. Собери все пары в раунде. Играть можно и на экране «Сегодня».'],
      ['sound',titles.listen,'Нажми «Послушать» и запиши услышанное по-английски. Если трудно разобрать слово, нажми «Медленнее». Для этого режима нужна поддержка озвучки на устройстве.'],
      ['flip',titles.reverse,'Прочитай русский перевод, введи английское слово или выражение из карточки и нажми «Проверить».'],
      ['gap',titles.gap,'Впиши пропущенное слово или выражение по-английски в нужной форме. В «Подсказке» есть перевод. Если режим закрыт, добавь в карточку пример с изучаемым словом.'],
      ['mic','Произношение','Послушай образец, нажми «Произнести» и скажи слово вслух. Luma сравнит распознанный текст со словом. Сначала работает браузер, при сбое — сервер Luma. В профиле можно включить Whisper на устройстве. Без микрофона выбери «Самопроверку».'],
      ['pencil',titles.write,'Введи русский перевод английского слова и нажми «Проверить». Если не получается вспомнить, нажми «Не знаю». Luma покажет ответ и засчитает ошибку.']
    ]],
    ['Прогресс', [
      ['flame','Дневная цель и серия','Выбери цель в профиле. За день нужно правильно ответить на заданное число разных слов. Одно слово учитывается только раз в день, даже в разных режимах. Если слов меньше цели, достаточно пройти весь словарь.',
        'В начале нового дня панда и огонёк замерзают. Выполни цель до полуночи, иначе серия прервётся. Цвет зависит от числа дней подряд. '+streakTiers.map(([days,,name])=>days+' — '+name).join(', ')+'.'],
      ['sparkle','XP, уровни и комбо','За верный ответ получаешь 5 XP. Если в раунде есть верный ответ, за завершение получишь ещё 10 XP. До второго уровня нужно 100 XP, затем 150, 200 и так далее. За 3, 5 и каждые 10 верных ответов подряд получаешь бонус. Ошибка сбрасывает комбо, но сохраняет прогресс дня.']
    ]]
  ];
  showDialog('Как пользоваться Luma', `<div class="guide">
    <p class="guide-intro">Чтобы вспомнить слова по расписанию, открой <b>«Сегодня» → «Повторение»</b>. Чтобы просто полистать словарь, выбери <b>«Практика» → «Карточки»</b>. Только «Повторение» меняет интервалы.</p>
    ${sections.map(([title,items])=>`<section><h3>${title}</h3>
      ${items.map(([icon,name,...steps])=>`<details>
        <summary>${svg(icon,20)}<span>${name}</span>${svg('chevron',17)}</summary>
        ${steps.map(text=>`<p>${text}</p>`).join('')}
      </details>`).join('')}</section>`).join('')}
  </div>`);
  dialog.scrollTop = 0;
}

app.addEventListener('load', event => {
  if (event.target.matches('.profile-photo')) event.target.classList.add('loaded');
}, true);

const alertTypes=[
  ['streak','Серия','В 20:00, если серия есть, а цель ещё не выполнена'],
  ['review','Повторение','В 12:00, если подошёл срок повторения'],
  ['words','Новые слова','Когда готова подборка Holst и в 18:00 после пополнения словаря'],
  ['news','Обновления','Новости Luma от владельца']
];

let writeAllowed=false;
function needsWriteAccess(){
  return !state.local && !writeAllowed && !telegram?.initDataUnsafe?.user?.allows_write_to_pm &&
    telegram?.isVersionAtLeast?.('6.9') && telegram.requestWriteAccess;
}
async function grantWriteAccess(){
  writeAllowed=await new Promise(resolve=>telegram.requestWriteAccess(resolve));
  if(!writeAllowed) notice('Разреши боту отправлять сообщения, чтобы получать уведомления.');
  return writeAllowed;
}

function notificationPanel(){
  const n=state.notifications;
  if(!n) return '';
  return `${n.owner?`<button class="guide-link" data-action="owner" aria-haspopup="dialog">
    <span class="source-icon">${svg('sparkle',22)}</span>
    <span>Панель владельца<small>Аналитика, уровни и рассылки</small></span>${svg('chevron',18)}</button>`:''}
    <section class="panel effect-settings alerts"><h2>Уведомления</h2>
    ${state.local&&!n.localEnabled?'<small>Подписки доступны при входе через Telegram. Для проверки открой панель владельца.</small>':
    `<small>${state.local?'Только тебе в Telegram по данным этого компьютера. Нажми «Старт» у бота. Luma должна быть запущена, а компьютер включён.':'Сообщения от бота по твоему местному времени.'}</small>
    ${needsWriteAccess()?'<button data-action="allow-alerts">Разрешить боту писать в Telegram</button>':''}
    ${alertTypes.filter(([key])=>!state.local||key!=='news').map(([key,label,hint])=>`<button data-action="subscription" data-value="${key}" role="switch" aria-checked="${n[key]}">
      <b>${label}<small>${hint}</small></b><span aria-hidden="true"></span></button>`).join('')}`}</section>`;
}

async function subscription(control,key){
  const enabled=!state.notifications[key];
  control.disabled=true;
  try {
    if(enabled && needsWriteAccess() && !await grantWriteAccess()) return;
    await post('/notifications',{key,enabled});
    await load();
  } finally {control.disabled=false;}
}

const trainingNames={
  mix:'Микс',interval:'Повторение',pairs:'Найди пары',blitz:'Блиц',browse:'Карточки',
  choice:'Выбор перевода',errors:'Работа над ошибками',voice:'Произношение',
  write:'Письменный перевод',reverse:'Обратный перевод',listen:'Аудирование',
  gap:'Пропущенное слово',practice:'Практика без разбивки'
};

function ownerAnalytics(box,{daily,reports}) {
  const labels={active:'Активные',registrations:'Новые',returning:'Вернулись'};
  const percent=(a,b)=>b?Math.round(100*a/b)+'%':'—';
  const date=d=>d.slice(8)+'.'+d.slice(5,7);
  let period=7,metric='active',selected=daily.length-1;
  function chart() {
    const days=daily.slice(-period);
    const max=Math.max(...days.map(d=>d[metric]),1);
    const index=selected-(daily.length-period);
    const day=days[index];
    const title=d=>date(d.day)+' · '+(d.tracked?labels[metric]+' · '+formatCount(d[metric])+
      (metric==='returning' && d.active?' ('+percent(d.returning,d.active)+' активных)':''):'Нет данных');
    box.querySelector('.usage-chart').innerHTML=days.map((d,i)=>{
      const value=d[metric];
      const h=value?Math.max(5,Math.round(96*value/max)):3;
      return `<button type="button" data-day="${i}" aria-pressed="${index===i}" aria-label="${title(d)}" class="${!d.tracked?'unknown':value?'':'zero'}">
        <svg viewBox="0 0 20 100" preserveAspectRatio="none" aria-hidden="true"><rect x="1" y="${98-h}" width="18" height="${h}" rx="2" fill="currentColor"/></svg></button>`;
    }).join('');
    box.querySelector('.usage-caption').textContent=title(day);
    box.querySelector('.usage-dates').innerHTML=[0,Math.floor(period/2),period-1].map(i=>`<span>${date(days[i].day)}</span>`).join('');
    for(const b of box.querySelectorAll('[data-metric]')) b.setAttribute('aria-pressed',String(b.dataset.metric===metric));
  }
  function draw() {
    const {retention,modes}=reports[period];
    for(const b of box.querySelectorAll('[data-period]')) b.setAttribute('aria-pressed',String(+b.dataset.period===period));
    chart();
    box.querySelector('.retention').innerHTML=retention.map(({offset,eligible,returned})=>
      `<div><small>${offset===1?'На следующий день':'На 7-й день'}</small><b>${percent(returned,eligible)}</b><small>${eligible?returned+' из '+eligible:'Пока нет данных'}</small></div>`).join('');
    const starts=modes.reduce((n,m)=>n+m.starts,0);
    const done=modes.reduce((n,m)=>n+m.completed,0);
    box.querySelector('.mode-report').innerHTML=starts?`
      <div class="mode-total"><strong>${formatCount(starts)} ${plural(starts,['запуск','запуска','запусков'])}</strong><span>Завершено ${percent(done,starts)}</span></div>
      <small>Полоска показывает долю запусков режима. Справа — процент завершения.</small>
      ${modes.map(m=>`<div class="mode-stat">
        <div><strong>${trainingNames[m.mode] || 'Другие'}</strong><b>${percent(m.completed,m.starts)}</b></div>
        <progress max="${starts}" value="${m.starts}" aria-label="Доля запусков режима"></progress>
        <small>Игроков — ${formatCount(m.users)} · Завершено ${formatCount(m.completed)} из ${formatCount(m.starts)}</small>
      </div>`).join('')}`:'<small>За этот период тренировок пока нет.</small>';
  }
  box.onclick=event=>{
    const b=event.target.closest('button');
    if(!b) return;
    if(b.dataset.period) {period=+b.dataset.period;selected=daily.length-1;draw();}
    else if(b.dataset.metric) {metric=b.dataset.metric;chart();}
    else if(b.dataset.day!==undefined) {
      selected=daily.length-period+Number(b.dataset.day);
      chart();
      box.querySelector(`[data-day="${b.dataset.day}"]`).focus({preventScroll:true});
    }
  };
  draw();
}

function setupStreakPreview(box) {
  const field=box.querySelector('input');
  const stage=box.querySelector('.streak-stage');
  const steps=box.querySelectorAll('[data-step]');
  let days=Math.max(1,state.streak.current);
  let phase='lit';
  function draw() {
    const streak={current:phase==='lost'?0:days,todayDone:phase==='lit',best:days};
    const {color,label}=streakLook(streak);
    const tone=phase==='cold'?'Ледяной':phase==='lost'?'Погасший':streakTiers.find(t=>t[1]===color)[2];
    const count=streak.current+' '+plural(streak.current,['день','дня','дней']);
    stage.dataset.fire=color;
    stage.innerHTML=`<div class="daily">
      <span class="streak-flame ${streak.todayDone?'is-lit':''}">${streakFire(44,streak)}</span>
      <strong>${count}</strong><span>${label}</span>
      ${streakPanda(true,streak)}
    </div>
    <div class="tone-label">${tone} огонёк</div>`;
    for(const b of box.querySelectorAll('[data-phase]')) b.setAttribute('aria-pressed',String(phase===b.dataset.phase));
    for(const b of box.querySelectorAll('[data-tier]')) b.setAttribute('aria-pressed',String(phase==='lit' && days===+b.dataset.tier));
    steps[0].disabled=days<=1;
    steps[1].disabled=days>=Number(field.max);
  }
  function select(n) {
    days=n;
    if(phase==='lost') phase='lit';
    draw();
  }
  field.value=days;
  field.oninput=()=>{if(field.value && field.validity.valid) select(field.valueAsNumber);};
  field.onchange=()=>{field.value=days;};
  box.onclick=event=>{
    const b=event.target.closest('button');
    if(!b || b.disabled) return;
    if(b.dataset.phase) {phase=b.dataset.phase;draw();}
    if(b.dataset.step) select(days+Number(b.dataset.step));
    if(b.dataset.tier) {phase='lit';select(Number(b.dataset.tier));}
    field.value=days;
  };
  draw();
}

function setupLevelTable(box) {
  const input=box.querySelector('input');
  const [prev,next]=box.querySelectorAll('button');
  const rows=box.querySelector('tbody');
  const size=10;
  let start=1;
  function show(target) {
    start=Math.floor((target-1)/size)*size+1;
    prev.disabled=start===1;
    next.disabled=start+size>Number(input.max);
    rows.innerHTML=Array.from({length:size},(_,i)=>{
      const level=start+i;
      const total=levelThreshold(level);
      const cost=level===1 ? '—' : formatCount(total-levelThreshold(level-1));
      return `<tr ${target===level && input.value?'class="highlight"':''}>
        <th scope="row">${level}</th><td>${cost}</td><td>${formatCount(total)}</td></tr>`;
    }).join('');
  }
  input.oninput=()=>{if(input.validity.valid) show(input.valueAsNumber || 1);};
  prev.onclick=()=>{input.value='';show(start-size);};
  next.onclick=()=>{input.value='';show(start+size);};
  show(1);
}

async function ownerPanel(){
  const data=await api('/owner/stats');
  if(screen!=='profile'||dialog.open) return;
  showDialog('Панель владельца',`<div class="owner-panel">
    <div class="metrics">${[[data.total,'Всего'],[data.active,'За сутки'],[data.weekly,'За 7 дней'],[data.monthly,'За 30 дней'],[data.subscribers,'Новости']].map(([n,label])=>`<div><b>${n}</b>${label}</div>`).join('')}</div>
    <small>Уникальные аккаунты Telegram, открывавшие Luma. Локальный профиль не учитывается.</small>
    <details class="owner-report">
      <summary>Аналитика и тренировки</summary>
      <div class="report-switch" role="group" aria-label="Период">
        <button data-period="7">7 дней</button><button data-period="30">30 дней</button>
      </div>
      <h3>Аудитория по дням</h3>
      <div class="report-switch" role="group" aria-label="Показатель">
        <button data-metric="active">Активные</button><button data-metric="registrations">Новые</button><button data-metric="returning">Вернулись</button>
      </div>
      <div class="usage-caption" aria-live="polite"></div>
      <div class="usage-chart"></div><div class="usage-dates"></div>
      <small>Нажми на день, чтобы увидеть число аккаунтов. Новые впервые открыли Luma в этот день, вернувшиеся заходили и раньше. Даты по UTC.</small>
      <h3>Возвращаемость</h3>
      <div class="retention"></div>
      <small>Доля новичков, которые снова открыли Luma ровно через 1 или 7 дней. Учитываем только завершившиеся дни возврата в выбранном периоде.</small>
      <h3>Тренировки</h3>
      <div class="mode-report"></div>
      <details class="report-help"><summary>Как считаем тренировки</summary>
        <small>Учитываем раунды, начатые за период. В парах старт — первое нажатие на плитку. В карточках финиш — просмотр последней карточки, в блице — итог по таймеру. В других режимах нужно пройти все задания. Верность ответов на завершение не влияет. Старые раунды без названия режима объединены в «Практику без разбивки» и учитывались с первого ответа.</small>
      </details>
    </details>
    <details class="owner-streak">
      <summary>Панда и огонёк</summary>
      <div class="streak-stage" aria-live="polite" aria-atomic="true"></div>
      <div class="report-switch" role="group" aria-label="Состояние серии">
        <button type="button" data-phase="lit">Цель взята</button>
        <button type="button" data-phase="cold">Новый день</button>
        <button type="button" data-phase="lost">Пропуск</button>
      </div>
      <div class="streak-controls">
        <button type="button" class="icon-button" data-step="-1" aria-label="На день меньше">${svg('back',18)}</button>
        <input aria-label="Дней подряд" type="number" inputmode="numeric" min="1" max="99999">
        <button type="button" class="icon-button" data-step="1" aria-label="На день больше">${svg('arrow',18)}</button>
      </div>
      <div class="streak-tiers" role="group" aria-label="Цвет по дням">
        ${streakTiers.map(([days,color,name])=>`<button type="button" data-fire="${color}" data-tier="${days}" aria-label="${days} ${plural(days,['день','дня','дней'])}, ${name} огонёк">${svg('flame',21)}${days}</button>`).join('')}
      </div>
      <small>Выбери цвет или введи число дней. Предпросмотр не меняет твою серию.</small>
    </details>
    <details class="owner-levels">
      <summary>Уровни и опыт</summary>
      <small>Переход показывает, сколько XP нужно набрать с предыдущего уровня. Всего — сколько XP нужно с начала игры.</small>
      <div class="level-controls">
        <button type="button" class="icon-button" aria-label="Предыдущие 10 уровней">${svg('back',18)}</button>
        <input aria-label="Номер уровня" type="number" inputmode="numeric" min="1" max="100000" placeholder="Номер уровня">
        <button type="button" class="icon-button" aria-label="Следующие 10 уровней">${svg('arrow',18)}</button>
      </div>
      <table aria-label="Пороги уровней"><thead><tr><th>Уровень</th><th>Переход, XP</th><th>Всего, XP</th></tr></thead><tbody></tbody></table>
    </details>
    <details class="security-log">
      <summary>Журнал безопасности</summary>
      <small>До 50 последних записей за 30 дней. События одного типа сгруппированы по часам. Указано время последней попытки.</small>
      ${data.security?.length?data.security.map(row=>`<article>${escape(row.label)}<small>${new Date(row.time).toLocaleString('ru-RU')} · Попыток — ${row.count}</small></article>`).join(''):'<p class="preview">Событий пока нет</p>'}
    </details>
    <h3>Уведомления</h3>
    <div class="filters">${alertTypes.map(([key,label],i)=>`<button data-action="template" data-value="${key}" aria-pressed="${!i}">${label}</button>`).join('')}</div>
    <p class="preview" data-template-preview></p>
    <textarea aria-label="Текст обновления" rows="4" maxlength="1500" placeholder="Что нового в Luma?" hidden></textarea>
    <small>${data.canTest?'Тест придёт только тебе в Telegram. Сначала нажми «Старт» в чате со своим ботом.':'Для теста настрой ID владельца и токен бота.'}</small>
    ${data.canTest?button('Отправить тест себе','send-test','arrow'):''}
    ${state.local?'<small>В локальном режиме массовая отправка выключена.</small>':
      `<div class="campaign" hidden><small>Получат только подписчики обновлений · ${data.subscribers}</small>
        ${data.subscribers?button('Проверить рассылку','preview-news','pages','secondary'):''}</div>`}
    <div role="status"></div>
    ${data.history.length?`<h3>Последние рассылки</h3>${data.history.map(r=>`<article>${escape(r.message)}<small>${new Date(r.created).toLocaleString('ru-RU')} · Отправлено ${r.sent} из ${r.total} · Ошибок ${r.failed} · Отменено ${r.cancelled}</small></article>`).join('')}`:''}
    </div>`);
  dialog.scrollTop=0;
  const panel=dialog.querySelector('.owner-panel');
  ownerAnalytics(panel.querySelector('.owner-report'),data.analytics);
  setupLevelTable(panel.querySelector('.owner-levels'));
  setupStreakPreview(panel.querySelector('.owner-streak'));
  const input=panel.querySelector('textarea'),preview=panel.querySelector('[data-template-preview]'),status=panel.querySelector('[role=status]');
  let kind='streak';
  preview.textContent=data.templates[kind];
  panel.onclick=async event=>{
    const control=event.target.closest('button');
    if(!control||control.disabled||!control.dataset.action) return;
    const action=control.dataset.action;
    status.textContent='';
    if(action==='template'){
      kind=control.dataset.value;
      panel.querySelectorAll('.filters button').forEach(b=>b.setAttribute('aria-pressed',String(b===control)));
      preview.hidden=kind==='news';
      preview.textContent=data.templates[kind]||'';
      input.hidden=kind!=='news';
      const campaign=panel.querySelector('.campaign');
      if(campaign) campaign.hidden=kind!=='news';
      return;
    }
    const text=input.value.trim();
    if(kind==='news'&&!text) return input.focus();
    if(action==='preview-news'&&kind==='news'){
      panel.hidden=true;
      const confirm=document.createElement('div');
      confirm.className='owner-panel';
      confirm.innerHTML=`<h3>Отправить подписчикам · ${data.subscribers}?</h3><p class="preview">✨ Обновление Luma\n\n${escape(text)}</p>
        ${button('Отправить подписчикам','confirm-news','arrow')}${button('Назад','cancel-news','back','secondary')}<div role="status"></div>`;
      dialog.append(confirm);
      dialog.scrollTop=0;
      confirm.onclick=async e=>{
        const target=e.target.closest('button');
        if(!target) return;
        if(target.dataset.action==='cancel-news'){confirm.remove();panel.hidden=false;return;}
        confirm.querySelectorAll('button').forEach(b=>b.disabled=true);
        try {
          const result=await post('/owner/broadcast',{text,confirmed:true,recipients:data.subscribers});
          confirm.innerHTML=`<p class="preview">В очереди · ${result.queued}. Открой панель позже, чтобы проверить отправку.</p>`;
        } catch(error){
          confirm.querySelector('[role=status]').textContent=error.message;
          confirm.querySelectorAll('button').forEach(b=>b.disabled=false);
        }
      };
      return;
    }
    if(action==='send-test'){
      control.disabled=true;
      status.textContent='Отправляем…';
      try {await post('/owner/test',{kind,text});status.textContent='Тест отправлен в твой Telegram.';}
      catch(error){status.textContent=error.message;}
      finally{control.disabled=false;}
    }
  };
}

function profile() {
  const h = state.holst;
  const connected = h?.connected || state.boards.length > 0;
  const avatar = !state.local && state.user.photoUrl
    ? `<img class="profile-photo" alt="" referrerpolicy="no-referrer" src="${escape(state.user.photoUrl)}">` : '';
  const identity = state.local ? 'На этом компьютере' : escape(state.user.name) + ' · Telegram ID ' + escape(state.user.id);
  return `<div class="settings">
    <header class="identity"><span class="source-icon">${svg('profile',26)}${avatar}</span><div><h1>Мой профиль</h1><p>${identity}</p></div></header>
    <div class="profile-jumps"><button class="button secondary" data-action="jump-stats">${svg('layers',17)}Статистика</button><button class="button secondary" data-action="jump-holst">${svg('link',17)}Holst</button></div>
    <button class="guide-link" data-action="guide" aria-haspopup="dialog">
      <span class="source-icon">${svg('pages',22)}</span>
      <span>Как пользоваться Luma<small>Режимы, серия и XP</small></span>${svg('chevron',18)}
    </button>
    <button class="guide-link" data-action="contact-support">
      <span class="source-icon">${svg('support',22)}</span>
      <span>Техподдержка<small>@luma_lang_bot · /support</small></span>${svg('chevron',18)}
    </button>
    <button class="guide-link" data-action="contact-group">
      <span class="source-icon">${svg('group',22)}</span>
      <span>Группа Luma<small>@lumalearn</small></span>${svg('chevron',18)}
    </button>
    ${notificationPanel()}
    ${levelPanel()}
    ${goalPicker()}
    ${statsPanel()}
    <section class="panel effect-settings"><h2>Эффекты</h2>
      ${[['sound','Звуки игры','sound'],['motion','Анимации','sparkle']].map(([key,label,icon]) =>
        `<button type="button" role="switch" data-action="effect" data-value="${key}" aria-checked="${effects[key]}">
          ${svg(icon,20)} ${label}<span aria-hidden="true"></span>
        </button>`).join('')}
      <small class="field-hint">Озвучка слов работает отдельно.</small>
    </section>
    <section class="panel connection"><h2>${svg('link',22)} ${connected ? 'Holst подключён' : h?.waiting ? 'Подтверди вход в Holst' : 'Подключить Holst'}</h2>
      ${h ? holstPanel(h) : state.bridge ? `
        <form data-form="board" class="form-stack"><label>Ссылка на доску<input type="url" name="url" placeholder="https://app.holst.so/board/…" maxlength="4096" required></label>
        <div class="form-error"></div><button class="button primary">Добавить доску</button></form>
        ${state.boards.map(boardRow).join('')}` : '<p class="field-hint">Подключение Holst отключено на сервере.</p>'}
    </section>
    ${voiceSettings()}
    <section class="panel"><h2>Тема</h2><div class="filters">
    ${[['auto','Авто'],['light','Светлая'],['dark','Тёмная']].map(([id,name]) =>
      `<button data-action="theme" data-value="${id}" aria-pressed="${theme === id}">${name}</button>`).join('')}</div></section>
    </div>`;
}

function streakCard(streak) {
  const {level,earned,required}=levelProgress(state.progress.xp);
  const {label}=streakLook(streak);
  const caption = streak.todayDone ? 'Сегодняшняя практика засчитана.' : 'Выполни цель до полуночи, чтобы зажечь огонёк.';
  const days = plural(streak.current, ['день', 'дня', 'дней']);
  return `<section class="streak-card" aria-labelledby="streak-title">
    <div class="streak-header" title="${caption}">
      <span class="streak-flame ${streak.todayDone ? 'is-lit' : ''}">${streakFire(30)}</span>
      <div><h2 id="streak-title">Серия дней</h2><p><strong>${streak.current}</strong> ${days} подряд</p></div>
      <button class="record" data-action="nav-profile" aria-label="Уровень ${level}, ${earned} из ${required} XP, открыть профиль"><b>Ур. ${level}</b> · ${earned}/${required} XP</button>
    </div>
    <ol class="week" aria-label="Практика за неделю">${streak.week.map((entry, index) => {
      const date = weekDate.format(new Date(entry.day + 'T00:00:00Z'));
      const status = entry.done ? 'практика засчитана' : entry.future ? 'предстоящий день' : 'без практики';
      return `<li class="week-day ${entry.done ? 'done' : ''}" ${entry.today ? 'aria-current="date"' : ''}>
        <span class="sr-only">${escape(date)}, ${status}</span>
        <span aria-hidden="true">${weekdays[index]}</span>
        <span class="day-mark" aria-hidden="true">${entry.done ? svg('check', 17) : '<span></span>'}</span>
      </li>`;
    }).join('')}</ol>
    <p class="sr-only">${caption}</p>
    <div class="streak-details"><span>Рекорд · ${streak.best} ${plural(streak.best,['день','дня','дней'])}</span><strong>${label}</strong></div>
  </section>`;
}
function dictionary() {
  return `${heading('Словарь', 'Всего карточек — ' + formatCount(state.cards.length), button('Добавить слова', 'import', 'plus'))}
    <div class="panel dictionary"><div class="dictionary-tools">
      <label class="search">${svg('search', 19)}<input type="search" id="word-search" placeholder="Найти слово или перевод" aria-label="Найти слово или перевод" value="${escape(query)}"></label>
      <div class="filters" aria-label="Фильтр словаря">${[['all', 'Все слова'], ['due', 'К повторению'], ['holst', 'Из Holst']].map(([key, title]) => `<button data-action="filter" data-value="${key}" aria-pressed="${key === filter}">${title}</button>`).join('')}</div>
    </div><div id="word-list">${wordRows(visibleCards(), true)}</div></div>`;
}

const SpeechInput = window.SpeechRecognition || window.webkitSpeechRecognition;
let listener;

function stopListening() {
  const pending = listener;
  listener = undefined;
  if (!pending) return;
  clearTimeout(pending.timer);
  try { pending.input?.abort(); } finally { recordingEffects(false); }
}

let preferDevice=false, allowFallback=true, modelProgress=null, modelError='';
try { preferDevice=localStorage.getItem('luma-device-voice')==='yes'; } catch {}
const hasDevice = () => state.deviceSpeech && device.supported();
const hasServer = () => state.localSpeech || state.serverSpeech;
const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.OfflineAudioContext);
function voiceEngine() {
  if(preferDevice && hasDevice() && canRecord() && modelProgress===null) return 'device';
  if(SpeechInput && !round?.browserUnavailable) return 'browser';
  if(canRecord() && hasServer() && allowFallback) return 'server';
  return SpeechInput ? 'browser' : 'manual';
}

function selectDevice(enabled) {
  preferDevice=enabled;
  try { localStorage.setItem('luma-device-voice',enabled?'yes':'no'); } catch {}
}

function voiceSettings() {
  if(!hasDevice() || !canRecord()) return '';
  const active=preferDevice && modelProgress===null;
  return `<section class="panel form-stack voice-settings">
    <h2>Распознавание голоса</h2>
    <p class="field-hint">${active?'Выбран Whisper на этом устройстве.':'Сначала речь распознаёт браузер. Если он недоступен, поможет сервер Luma.'}</p>
    <div class="model-info"><span class="source-icon">${svg('mic',24)}</span>
      <div><strong>Whisper на устройстве</strong><small>78 МБ · лучше скачать по Wi-Fi</small></div></div>
    <p class="field-hint">Модель позволяет проверять произношение прямо на телефоне. Сохранённая копия загружается из кеша.</p>
    ${modelError ? `<p class="field-hint" role="alert">${modelError}</p>` : ''}
    ${modelProgress!==null ? `<div class="model-progress"><small>Подготовка Whisper · ${modelProgress}%</small><progress data-model-progress aria-label="Загрузка модели" value="${modelProgress}" max="100"></progress></div>
      <p class="field-hint">Можно тренироваться, пока идёт загрузка. Оставь Luma открытой.</p>` :
      active ? button('Вернуть автоматический режим','voice-default',null,'secondary') :
      button(device.deviceReady()?'Использовать на устройстве':'Загрузить и включить Whisper','voice-download','mic')}
  </section>`;
}

async function prepareVoice() {
  if(modelProgress!==null || !hasDevice()) return;
  modelProgress=0;
  modelError='';
  render();
  try {
    if(!device.deviceReady()) await device.prepare(telegram?.initData ?? '',percent=>{
      modelProgress=percent;
      const progress=app.querySelector('[data-model-progress]');
      if(progress) {
        progress.value=percent;
        progress.previousElementSibling.textContent='Подготовка Whisper · '+percent+'%';
      }
    });
    selectDevice(true);
  } catch {
    selectDevice(false);
    modelError='Модель не загрузилась. Автоматический режим остаётся доступен.';
  } finally {
    modelProgress=null;
    if(screen==='profile' || (round?.mode==='voice' && !listener)) render();
  }
}

function micPermissionHint() {
  return state.local ? 'Разреши доступ к микрофону в настройках браузера.' :
    'Разреши Telegram доступ к микрофону в настройках телефона и открой Luma заново.';
}

// Race only the recognition result. Audio stays in memory until a service failure.
function browserAttempt(track,finish,fallback) {
  let input, timer, settled=false;
  function settle(result) {
    if(settled) return;
    settled=true;
    clearTimeout(timer);
    try { input?.abort(); } catch {}
    if(result) finish(result);
    else fallback();
  }
  const attempt={
    cancel(){ if(!settled){ settled=true;clearTimeout(timer);try {input?.abort();} catch {} } },
    stop(){
      if(settled) return;
      clearTimeout(timer);
      timer=setTimeout(()=>settle(),1500);
      try {input.stop();} catch {settle();}
    }
  };
  try {
    input=new SpeechInput();
    input.lang='en-GB';
    input.continuous=false;
    input.interimResults=false;
    input.onresult=e=>{
      const heard=e.results?.[0]?.[0]?.transcript?.trim();
      settle(heard ? {heard} : undefined);
    };
    input.onerror=e=>{
      if(e.error==='not-allowed') return settle({error:micPermissionHint()});
      if(e.error==='no-speech') return settle({error:'Не удалось расслышать. Попробуй ещё раз.'});
      settle();
    };
    input.onend=()=>settle();
    timer=setTimeout(()=>settle(),track?7000:10000);
    if(track) input.start(track);
    else input.start();
  } catch { settle(); }
  return attempt;
}

async function recordSpeech(engine) {
  const current = round;
  const localModel = engine==='device';
  const canFallback = allowFallback && hasServer();
  const pending = {phase:'permission'};
  listener = pending;
  recordingEffects(true);
  window.speechSynthesis?.cancel();
  current.voice = {};
  render();
  const active = () => listener === pending && round === current;
  const release = () => pending.stream?.getTracks().forEach(track => track.stop());
  const controller = new AbortController();
  pending.input = {abort:()=>{
    pending.browser?.cancel();
    pending.unblock?.();
    release();
    controller.abort();
    if (localModel) device.cancelDevice();
  }};
  const fail = error => {
    if (!active()) return;
    stopListening();
    current.voice = {error};
    render();
  };
  const finish=({heard,error},notice='')=>{
    if(!active()) return;
    if(error) return fail(error);
    const term=current.cards[current.index].term;
    current.voice={heard,matched:spokenForm(heard)===spokenForm(term),notice};
    stopListening();
    render();
    cue(current.voice.matched?'right':'miss','.feedback');
  };
  const browserOnly=()=>{
    pending.phase='browser';
    render();
    pending.browser=browserAttempt(null,finish,()=>fail('Браузер не смог распознать речь. Попробуй ещё раз или выбери самопроверку.'));
  };
  if(engine==='browser' && !(canRecord() && canFallback)) return browserOnly();
  try {
    pending.stream = await navigator.mediaDevices.getUserMedia({audio:true});
    if (!active()) return release();
    const recorder = new MediaRecorder(pending.stream);
    let fallbackReady, browserFailed=false;
    const fallback=new Promise(resolve=>{fallbackReady=resolve;});
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.onerror = () => fail('Не удалось записать звук. Проверь микрофон.');
    pending.unblock=fallbackReady;
    recorder.onstop = async () => {
      pending.browser?.stop();
      release();
      if (!active()) return;
      clearTimeout(pending.timer);
      pending.phase = 'processing';
      render();
      try {
        if(engine==='browser') {
          await fallback;
          if(!active() || document.hidden) return;
          pending.phase='fallback';
          render();
        }
        const bytes = await new Blob(chunks,{type:recorder.mimeType}).arrayBuffer();
        const context = new OfflineAudioContext(1,1,16000);
        const buffer = await context.decodeAudioData(bytes);
        if (!active()) return;
        const samples = buffer.getChannelData(0).subarray(0,96000);
        let text, switched = false;
        if (localModel) {
          try {
            if(!device.deviceReady()) await device.prepare('',null,true);
            if(!active()) return;
            text = await device.transcribe(samples);
          }
          catch {
            if (!active() || controller.signal.aborted || document.hidden) return;
            if (!canFallback || !hasServer()) return fail('Не удалось распознать речь на устройстве. Попробуй ещё раз.');
            switched=true;
            selectDevice(false);
            modelError='Не удалось запустить Whisper. Попробуй загрузить модель заново.';
            pending.phase = 'fallback';
            render();
          }
        }
        if (!localModel || switched) {
          const pcm = new Int16Array(samples.length);
          for (let i=0; i<pcm.length; i++) pcm[i] = Math.round(Math.max(-1,Math.min(1,samples[i]))*32767);
          const audio = (await asDataUrl(new Blob([pcm]))).split(',')[1];
          if (!active() || controller.signal.aborted) return;
          pending.timer = setTimeout(()=>controller.abort(),40000);
          ({text} = await api('/speech',{method:'POST',body:JSON.stringify({audio}),signal:controller.signal}));
        }
        if (!active()) return;
        if (!spokenForm(text)) return fail('Не удалось расслышать. Попробуй ещё раз.');
        finish({heard:text},switched || browserFailed ? 'Ответ распознал сервер Luma.' : '');
      } catch (e) {
        fail(e.name==='TimeoutError' || e.name==='AbortError' ? 'Распознавание заняло слишком много времени. Попробуй ещё раз.' :
          e instanceof Error && e.name==='Error' ? e.message : 'Не удалось обработать запись. Попробуй ещё раз.');
      }
    };
    recorder.start();
    pending.phase = 'recording';
    pending.done = () => {
      if (recorder.state === 'recording') recorder.stop();
    };
    pending.timer = setTimeout(pending.done,5000);
    if(engine==='browser') {
      pending.browser=browserAttempt(pending.stream.getAudioTracks()[0],finish,()=>{
        if(!active()) return;
        current.browserUnavailable=true;
        browserFailed=true;
        fallbackReady();
        if(pending.phase==='recording') {
          pending.phase='server-recording';
          render();
        }
      });
    }
    if(active()) render();
  } catch (e) {
    if(!active()) return;
    if(engine==='browser' && !['NotAllowedError','SecurityError'].includes(e.name)) {
      release();
      return browserOnly();
    }
    fail(e.name === 'NotAllowedError' ? micPermissionHint() : 'Микрофон недоступен. Попробуй самопроверку.');
  }
}

function speakingRound() {
  const card = round.cards[round.index];
  const { heard, matched, error, manual, notice } = round.voice || {};
  const listening = Boolean(listener);
  const engine=voiceEngine();
  const self = manual || engine==='manual';
  const hint = engine==='browser' ? 'Браузер может передать звук своему сервису распознавания.' :
    engine==='device' ? 'Распознавание на устройстве · до 5 секунд.' :
    'Запись до 5 секунд отправится на сервер Luma без сохранения.';
  const status = {fallback:'Проверяем запись на сервере Luma…',permission:'Разреши доступ к микрофону…',
    recording:'Слушаю… До 5 секунд.','server-recording':'Слушаю… Проверит сервер Luma.',processing:'Распознаю речь…'}[listener?.phase] || 'Слушаю…';
  const next = round.index + 1 === round.cards.length ? 'К результатам' : 'Дальше';
  return `<div class="lesson voice">
    <header><h1>Произношение</h1><strong>${round.index+1} из ${round.cards.length}</strong></header>
    <progress value="${round.index+1}" max="${round.cards.length}"></progress>
    <section class="panel">
      <span class="flash-label">ПРОИЗНЕСИ ВСЛУХ</span>
      <h2 lang="en">${escape(card.term)}</h2>
      <p class="ipa">${escape(card.ipa)}</p>
      <p>${escape(card.translation)}</p>
      ${!listening && window.speechSynthesis ? `<button class="button secondary" data-action="speak" data-id="${card.id}">${svg('sound',18)} Послушать</button>` : ''}
      <div role="status">
        ${notice ? `<p class="field-hint">${escape(notice)}</p>` : ''}
        ${error ? `<p class="field-hint">${escape(error)}</p>` : ''}
        ${heard ? `<div class="feedback ${matched ? 'is-right' : 'is-wrong'}">${matched ? 'Совпало!' : 'Не совпало.'} Распознано «${escape(heard)}»</div>` : ''}
        ${self ? '<p class="field-hint">Самопроверка. Произнеси слово и оцени, как получилось.</p>' :
          listening ? `<p data-voice-progress>${status}</p>` : !heard ? `<p class="field-hint">${hint}</p>` : ''}
      </div>
    </section>
    <div class="voice-actions">
      ${!listening && !manual && canRecord() && hasServer() && (engine!=='server' || SpeechInput) ? `<label class="field-hint checkbox"><input type="checkbox" id="voice-fallback" ${allowFallback?'checked':''}> При сбое разрешить проверку записи на сервере Luma</label>` : ''}
      ${self ? button('Нужно повторить','voice-miss','close','secondary') + button('Получилось','voice-pass','check') :
        listening ? (['recording','server-recording'].includes(listener.phase) ? button('Готово','voice-done','check') : '') + button('Отменить','voice-stop','close','secondary') :
        button(heard || error ? 'Ещё попытка' : 'Произнести','voice-start','mic',heard ? 'secondary' : 'primary') +
        (heard ? button(next,'voice-next','arrow') : button('Самопроверка','voice-self',null,'secondary'))}
      ${manual && engine!=='manual' ? button('Вернуть микрофон','voice-auto','mic','secondary') : ''}
    </div>
    ${button('Выйти','finish','back','exit-round')}
  </div>`;
}

const spokenForm = text => text.toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();

app.addEventListener('change', event => {
  if (event.target.id !== 'voice-fallback' || listener) return;
  allowFallback = event.target.checked;
  render();
});

function listen() {
  if (listener) return;
  silence();
  const engine=voiceEngine();
  if(engine!=='manual') return recordSpeech(engine);
}

function pauseVoice() {
  if (!['voice','listen','cards','browse'].includes(round?.mode)) return;
  stopListening();
  window.speechSynthesis?.cancel();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && listener) { pauseVoice(); render(); }
});
window.addEventListener('pagehide', pauseVoice);

const titles = {write:'Письменный перевод',reverse:'Обратный перевод',listen:'Аудирование',gap:'Пропущенное слово'};
const audioAvailable = () => Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);

// The scoring endpoint also creates the run if the first answer wins the race.
function trackRun(run,finished) {
  post('/practice/run',{...run,finished}).catch(()=>{});
}
function newRun(size,mode) {
  return {size,mode,id:Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join(''),step:0};
}
function runResult(current,result) {
  current.run.step++;
  current.xp = (current.xp || 0)+result.reward.gained;
}

function choiceView() {
  const {cards,index,blitz,feedback,answer} = round;
  const card = cards[index];
  round.options ??= choices(card,state.cards);
  return `<section class="lesson quiz">
    <header><h1>${blitz?'Блиц':'Выбор перевода'}</h1>
      <strong>${blitz ? `<span id="clock">${Math.max(0,Math.ceil((round.end-Date.now())/1000))}</span> с · ✓ ${round.correct}` : `${index+1} из ${cards.length}`}</strong></header>
    <progress max="${blitz?60000:cards.length}" value="${blitz?Math.max(0,round.end-Date.now()):index+1}"></progress>
    <div class="panel"><span class="flash-label">ВЫБЕРИ ПЕРЕВОД</span><h2>${escape(card.term)}</h2></div>
    <div class="options">${round.options.map((text,i)=>{
      const right = text===card.translation;
      return `<button class="button secondary ${feedback ? right?'is-right':answer===text?'is-wrong':'' : ''}" data-action="pick-option" data-value="${i}" ${feedback || round.busy ? 'disabled':''}>
        ${feedback && (right || text===answer) ? svg(right?'check':'close',18):''}${escape(text)}</button>`;
    }).join('')}</div>
    ${feedback && !blitz ? button(index+1===cards.length?'К результатам':'Дальше','next','arrow'):''}
    ${button('Выйти','finish','back','exit-round')}</section>`;
}

async function pickOption(i) {
  const current = round;
  if (current.busy || current.feedback || current.ending || (current.blitz && Date.now()>=current.end)) return;
  const card = current.cards[current.index];
  current.busy = true;
  document.querySelectorAll('.options button').forEach(b=>b.disabled=true);
  try {
    const answer = current.options[i];
    const result = await post('/review',{cardId:card.id,choice:answer,run:current.run,blitz:current.blitz});
    updateCard(card,result);
    if (round !== current) return;
    runResult(current,result);
    current.answer = answer;
    current.feedback = result;
    if (result.correct) current.correct++;
    render();
    cue(result.newStudyDay?'goal':result.correct?'right':'miss',result.correct?'.options .is-right':'.options .is-wrong');
    showReward(result,result.correct);
    if (current.blitz) setTimeout(()=>{
      if (round !== current || current.ending || Date.now()>=current.end) return;
      if (current.index+1===current.cards.length) {
        const batch = shuffle([...state.cards]);
        if (batch[0].id===card.id) batch.push(batch.shift());
        current.cards.push(...batch);
      }
      current.index++;
      current.options = current.feedback = null;
      render();
    },result.correct?260:550);
  } catch (e) {
    if (round===current && (!current.blitz || Date.now()<current.end)) notice(e.message);
  } finally {
    current.busy=false;
    if (round===current && !current.feedback) render();
  }
}

async function startBlitz(control) {
  control.disabled=true;
  const start = Date.now();
  const {id,remaining}=await post('/blitz/start',{});
  if (screen!=='practice' || round) return;
  const current = round = {mode:'choice',blitz:true,cards:shuffle([...state.cards]),index:0,correct:0,
    end:Math.round((start+Date.now())/2)+remaining,run:{id,size:0,step:0},xp:0};
  navigate('practice',true);
  enterTask();
  const tick=async()=>{
    if (round!==current) return;
    const left = Math.max(0,current.end-Date.now());
    const clock = app.querySelector('#clock');
    if (clock) {
      clock.textContent=Math.ceil(left/1000);
      clock.closest('.quiz').querySelector('progress').value=left;
    }
    if (left>0 || current.busy) return setTimeout(tick,100);
    current.ending=true;
    document.querySelectorAll('.options button').forEach(b=>b.disabled=true);
    try {
      const result=await post('/blitz/finish',{id});
      if (round!==current) return;
      if (result.remaining) return setTimeout(tick,result.remaining+20);
      if (result.reward) {
        current.xp+=result.reward.gained;
        Object.assign(state.progress,result.reward);
      }
      current.correct=result.correct;
      current.cards.length=current.index=result.attempts;
      current.mode='done';
      render();
      if (current.correct) cue('win','.result');
    } catch (error) {
      if (round !== current) return;
      current.retries = (current.retries || 0)+1;
      if (current.retries < 3) {
        notice('Сохраняем результат…');
        setTimeout(tick,2000);
      } else {
        current.cards.length=current.index=current.run.step;
        current.mode='done';
        render();
        notice('Результат на устройстве. Не удалось подтвердить бонус за финиш.');
      }
    }
  };
  tick();
}

function updateCard(card,result) {
  state.streak=result.streak;
  if(result.newStudyDay) updateFire();
  card.due=result.due;
  card.stage=result.stage;
  card.correct_streak=result.correct_streak;
  card.attempts++;
  if (result.correct) card.correct++;
}

function practice() {
  if (!round) {
    const any = state.cards.length > 0;
    const examples = state.cards.some(gapFor);
    const four = any && choices(state.cards[0],state.cards).length === 4;
    const mistakes = state.cards.filter(needsPractice).length;
    return `${heading('Практика', any ? goalText() + '. Каждое слово засчитывается один раз в день.' : 'Выбери тренировку на сегодня.')}
      <div class="mode-grid">
      ${mode('mix','Микс',`До ${state.streak.target} заданий. Сложные слова встречаются чаще.`,'review-mix',any)}
      ${mode('bolt','Блиц',four?'Выбери как можно больше переводов за 60 секунд.':'Нужно 4 разных перевода.','review-blitz',four)}
      ${mode('clock','Работа над ошибками',mistakes?`На повторении — ${mistakes}. Дай два верных ответа подряд на каждое слово.`:'Пока нет ошибок для повторения.','review-errors',mistakes)}
      ${mode('check','Выбор перевода',four?'Выбери один из четырёх вариантов.':'Нужно 4 разных перевода.','review-choice',four)}
      ${mode('link','Найди пары','Соедини английские слова с переводами.','review-pairs',any)}
      ${mode('layers','Карточки','Листай весь словарь без оценок и расписания.','browse',any)}
      ${mode('sound',titles.listen,audioAvailable() ? 'Запиши по-английски то, что услышишь.' : 'Здесь недоступна озвучка.','review-listen',any && audioAvailable())}
      ${mode('flip',titles.reverse,'Переведи с русского на английский.','review-reverse',any)}
      ${mode('gap',titles.gap,examples ? 'Вставь слово или выражение в предложение.' : 'Добавь в словарь пример с изучаемым словом.','review-gap',examples)}
      ${mode('mic','Произношение','Послушай образец и произнеси вслух.','review-voice',any)}
      ${mode('pencil',titles.write,'Напиши перевод на русском.','review-write',any)}
      </div>${!any ? empty('Пока нет слов для тренировки', 'Импортируй слова или добавь их вручную.', button('Добавить слова', 'import', 'plus')) : ''}`;
  }
  if (round.mode === 'pairs') {
    return `<div class="dashboard pairs-practice">
      ${pairGame()}
      <p class="field-hint" role="status">${goalText()}</p>
      ${button('К тренировкам','finish','back','secondary')}
    </div>`;
  }
  if (round.index >= round.cards.length) {
    return `${heading(round.interval ? 'Повторение' : round.mix ? 'Микс' : 'Практика', goalText())}<div class="panel result">${panda(round.correct>0)}<h2>${round.blitz?'Время вышло!':'Тренировка завершена'}</h2><p class="earned">+${round.xp} XP · Уровень ${state.progress.level}</p><p>Правильных ответов: <strong>${round.correct} из ${round.cards.length}</strong></p>${round.interval && state.cards.some(due) ? button('Продолжить повторение','review-due','arrow') : ''}
      ${button(round.interval ? 'На главную' : 'К тренировкам', 'finish', 'arrow',round.interval && state.cards.some(due) ? 'secondary' : 'primary')}</div>`;
  }
  if (round.mode==='choice') return choiceView();
  const task = round.mode === 'voice' ? speakingRound() : ['cards','browse'].includes(round.mode) ? reviewRound() : writtenRound();
  return (round.mix || round.errors ? `<div class="mix-caption">${round.errors?'Работа над ошибками':'Микс'}</div>` : '') + task;
}

function writtenRound() {
  const {mode,index,cards,feedback,answer} = round;
  const card = cards[index];
  const instructions = {write:'Переведи на русский',reverse:'Переведи на английский',listen:'Запиши услышанное',gap:'Вставь пропуск в нужной форме'};
  const prompt = mode === 'gap' ? gapFor(card).prompt : mode === 'reverse' ? card.translation : card.term;
  const placeholder = mode === 'write' ? 'Ответ на русском' : 'Ответ на английском';
  return `<div class="lesson written">
    <header><h1>${titles[mode]}</h1><strong>${index+1} из ${cards.length}</strong></header>
    <progress max="${cards.length}" value="${index+1}"></progress>
    <div class="panel flashcard"><span class="flash-label">${instructions[mode]}</span>
    ${mode === 'listen' ? `<div class="play-actions">
      <button class="button secondary" data-action="speak" data-id="${card.id}">${svg('sound')} Послушать</button>
      <button class="button secondary" data-action="speak" data-value="slow" data-id="${card.id}">Медленнее</button></div>`
      : `<h2 class="${mode === 'gap' ? 'sentence' : ''}">${escape(prompt)}</h2>`}
    ${mode === 'write' ? `<p class="ipa">${escape(card.ipa)}</p>` : ''}
    ${mode === 'gap' && !feedback ? `<details><summary>Подсказка</summary>${escape(card.translation)}</details>` : ''}
    <form id="answer-form"><label class="sr-only" for="answer">${placeholder}</label>
    <input id="answer" name="answer" placeholder="${placeholder}" maxlength="240" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" required ${feedback ? 'disabled' : ''} value="${escape(answer)}">
    ${feedback ? `<div role="status" class="feedback ${feedback.correct ? 'is-right' : 'is-wrong'}">${feedback.correct ? 'Правильно!' : 'Верный ответ'} <strong>${escape(feedback.expected)}</strong>${mode !== 'write' ? ' — '+escape(card.translation) : ''}</div>${button(index+1 === cards.length ? 'К результатам' : 'Дальше', 'next', 'arrow')}`
      : '<button class="button primary">Проверить</button><button type="button" class="button secondary" data-action="skip-answer">Не знаю</button>'}</form></div>
    ${button('Выйти','finish','back','exit-round')}</div>`;
}

function mode(icon, title, copy, action, enabled) {
  return `<button class="panel exercise" data-action="${action}" ${enabled ? '' : 'disabled'}>
    <span class="source-icon">${svg(icon,22)}</span><span><strong>${title}</strong><small>${copy}</small></span>${svg('chevron',18)}</button>`;
}

const pages = { home, dictionary, practice, profile };
function render() {
  if (!state) return;
  app.innerHTML = `<div class="shell" data-fire="${streakLook(state.streak).color}">
    <aside class="sidebar">
    <button class="brand" data-action="nav-home"><img src="/favicon.svg" width="36" alt="">Luma</button>
    ${streakLink()}
    <button class="quick-add" data-action="import" aria-label="Добавить слова">${svg('plus',22)}</button>
    <nav aria-label="Разделы">${tabs.map(([id, title, icon]) => `<button class="nav-item ${screen === id ? 'active' : ''}" ${screen === id ? 'aria-current="page"' : ''} data-action="nav-${id}">${svg(icon, 20)}<span>${title}</span></button>`).join('')}</nav></aside>
    <main class="content">${pages[screen]()}</main>
  </div>`;
  updateCodeTimer();
  if (screen==='profile') loadBoardNames();
}
function navigate(name, startingRound = false) {
  if (!pages[name]) return;
  if (!startingRound && (name !== screen || round?.interval || round?.mode==='browse')) { pauseVoice(); round = undefined; }
  clearMotion();
  screen = name;
  render();
  window.scrollTo(0, 0);
}
// A second modal keeps the underlying preview and its checkbox selection intact.
function askLuma(title, message, accept, detail='', destructive=true) {
  const box=document.createElement('dialog');
  box.setAttribute('aria-labelledby','decision-title');
  box.setAttribute('aria-describedby','decision-message');
  box.innerHTML=`<form method="dialog" class="form-stack">
    <div class="dialog-header"><h2 id="decision-title">${escape(title)}</h2>
      <button class="icon-button" value="cancel" aria-label="Закрыть">${svg('close')}</button></div>
    ${detail ? `<strong class="delete-term">${escape(detail)}</strong>` : ''}
    <p class="field-hint" id="decision-message">${escape(message)}</p>
    <div class="delete-actions">
      <button class="button secondary" value="cancel" autofocus>Отмена</button>
      <button class="button ${destructive?'danger':'primary'}" value="accept">${escape(accept)}</button>
    </div>
  </form>`;
  document.body.append(box);
  return new Promise(resolve=>{
    box.addEventListener('close',()=>{
      box.remove();
      resolve(box.returnValue==='accept');
    },{once:true});
    box.showModal();
  });
}

function showDialog(title, body) {
  const wasOpen = dialog.open;
  dialog.innerHTML = `<div class="dialog-header"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-button" data-action="close" aria-label="Закрыть">${svg('close')}</button></div>${body}`;
  if (!wasOpen) dialog.showModal();
}

function importDialog() {
  const kinds = [['image', 'Фото'], ['text', 'Список'], ['manual', 'Вручную']];
  if (importType === 'manual') {
    wordDialog(null, 'Добавить слова');
    return;
  }
  showDialog('Добавить слова', `<div class="filters modal-tabs">${importTabs(kinds)}</div>
    <form class="form-stack" data-form="import">
      <p class="field-hint">${importType === 'image' ? 'DeepSeek выделит жирные слова и сохранит карточки с переводом.' : 'Вставь английские слова, выражения или заметки с выделенной лексикой.'}</p>
      ${importType === 'image' ? `<label for="photo" class="drop-zone">${svg('photo', 26)}<strong id="photo-name">${escape(selectedPhoto?.name || 'Выбрать фото')}</strong><small>JPG, PNG, WebP или GIF · до 5 МБ</small></label><input class="sr-only" id="photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif">`
      : '<label><span class="sr-only">Список слов</span><textarea name="notes" maxlength="8000" required placeholder="Каждое слово с новой строки"></textarea></label>'}
      ${state.imageAnalysis ? '' : `<p class="field-hint">Для распознавания нужен ключ DeepSeek. Слова можно добавить вручную.</p>`}
      <div class="form-error"></div><button class="button primary" ${state.imageAnalysis ? '' : 'disabled'}>${svg('sparkle', 19)} Распознать и добавить</button>
    </form>`);
}
function importTabs(kinds = [['image', 'Фото'], ['text', 'Список'], ['manual', 'Вручную']]) {
  return kinds.map(([key, label]) => `<button type="button" data-action="import-tab" data-value="${key}" aria-pressed="${key === importType}">${label}</button>`).join('');
}
function wordDialog(card, title = 'Редактировать слово') {
  showDialog(title, `${card ? '' : `<div class="filters modal-tabs">${importTabs()}</div>`}
    <form class="form-stack" data-form="card" data-id="${card?.id ?? ''}">
      <label>Слово или выражение<input name="term" lang="en" autocomplete="off" autocapitalize="off" value="${escape(card?.term)}" required maxlength="100" placeholder="На английском"></label>
      <label>Перевод<input name="translation" value="${escape(card?.translation)}" required maxlength="200" placeholder="На русском"></label>
      ${!card && state.imageAnalysis ? '<div class="word-suggestions" aria-live="polite"></div>' : ''}
      <label class="checkbox"><input name="phrasal" type="checkbox" ${card?.phrasal ? 'checked' : ''}> Фразовый глагол</label>
      <label>Транскрипция<input name="ipa" value="${escape(card?.ipa)}" maxlength="80" placeholder="Необязательно"></label>
      <label>Пример<textarea name="example" maxlength="320" placeholder="Предложение на английском">${escape(card?.example)}</textarea></label>
      <div class="form-error"></div><button class="button primary">Сохранить слово</button>
    </form>`);
  if(!card && state.imageAnalysis) suggestTranslations(dialog.querySelector('form'));
}

function suggestTranslations(form) {
  const box=form.querySelector('.word-suggestions');
  const {term,translation,ipa,example,phrasal}=form.elements;
  const hint='DeepSeek предложит перевод после паузы в наборе.';
  const filled=new Set();
  const reset=field=>{if(field===phrasal) field.checked=false; else field.value='';};
  let timer,version=0,choices=[],phrasalEdited=false;
  box.textContent=hint;
  for(const field of [translation,ipa,example,phrasal]) field.oninput=()=>{
    filled.delete(field);
    if(field===phrasal) phrasalEdited=true;
    if(field===translation) for(const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed','false');
  };
  term.oninput=()=>{
    clearTimeout(timer);
    const current=++version;
    for(const field of filled) reset(field);
    filled.clear();
    choices=[];
    box.textContent=hint;
    const value=term.value.trim();
    if(!/^[a-z][a-z0-9’' .,/()–-]{0,99}$/i.test(value)) return;
    const active=()=>current===version && form.isConnected && dialog.open;
    timer=setTimeout(async()=>{
      if(!active()) return;
      box.textContent='Ищем варианты перевода…';
      try {
        const result=await post('/suggest',{term:value});
        if(!active()) return;
        choices=result.choices;
        if(!choices.length) { box.textContent='Не нашли перевод. Проверь написание или впиши свой вариант.'; return; }
        box.innerHTML=`<strong>${svg('sparkle',16)} Переводы DeepSeek</strong>`+
          choices.map((c,i)=>`<button type="button" aria-pressed="false" data-sense="${i}">
            <b>${escape(c.translation)}</b>${c.example?`<span lang="en">${escape(c.example)}</span>`:''}</button>`).join('');
      } catch {
        if(active()) box.textContent='Подсказки временно недоступны. Можно вписать перевод вручную.';
      }
    },850);
  };
  box.onclick=event=>{
    const button=event.target.closest('button[data-sense]');
    if(!button) return;
    const choice=choices[button.dataset.sense];
    for(const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b===button));
    for(const field of [translation,ipa,example,phrasal]) {
      if(field===phrasal && phrasalEdited) continue;
      if(field!==translation && field!==phrasal && field.value && !filled.has(field)) continue;
      if(field===phrasal) field.checked=choice.phrasal;
      else field.value=choice[field.name];
      filled.add(field);
    }
  };
}
function begin(mode, cards) {
  const tasks = mode === 'cards' ? cards.map(card => ({mode,card})) :
    exercises(cards,mode === 'errors' ? 'write' : mode,audioAvailable(),state.streak.target);
  cards = tasks.map(t => t.card);
  if (!cards.length) { notice('Нет слов для тренировки.'); return; }
  round = { interval:mode==='cards',run:newRun(cards.length,mode==='cards'?'interval':mode), xp:0, errors:mode==='errors', mode:tasks[0].mode, mix:mode === 'mix', tasks, marks: [], cards, index: 0, correct: 0, revealed: false, hinted: false, answer: '', feedback: null };
  trackRun(round.run);
  navigate(round.interval ? 'home' : 'practice', true);
  enterTask();
}
async function grade(value) {
  unlockAudio();
  const current = round;
  const card = current.cards[current.index];
  const result = await post('/review', { cardId: card.id, run:current.run, ...value });
  updateCard(card,result);
  if (current !== round) return;
  runResult(current,result);
  showReward(result,result.correct);
  if (result.correct) round.correct++;
  if ('answer' in value || value.skipped) {
    round.answer = value.answer || '';
    round.feedback = result;
    render();
    cue(result.newStudyDay ? 'goal' : result.correct ? 'right' : 'miss','.feedback');
  } else {
    if (round.mode === 'cards') {
      round.marks[round.index] = result.correct ? 'remembered' : 'retry';
      if (!result.correct) {
        round.feedback = result;
        const lesson = document.querySelector('.lesson');
        lesson.querySelector('.turn').disabled = false;
        lesson.querySelector('.segments .filled').className = 'retry';
        lesson.querySelector('.actions').innerHTML = reviewActions();
        lesson.querySelector('[data-action="next"]').focus({preventScroll:true});
        cue('miss',`.segments i:nth-child(${round.index+1})`);
        return;
      }

    }
    const alreadyHeard = Boolean(round.voice?.heard);
    moveNext(result.newStudyDay ? 'goal' : alreadyHeard ? null : result.correct ? 'right' : 'miss');
  }
}
function moveNext(sound = null) {
  pauseVoice();
  round.options = undefined;
  round.voice = undefined;
  round.index++;
  round.mode = round.tasks[round.index]?.mode;
  round.revealed = false;
  round.hinted = false;
  round.answer = '';
  round.feedback = null;
  render();
  const complete = round.index === round.cards.length;
  if (complete && round.correct && sound !== 'goal' && sound !== 'miss') cue('win','.result');
  else {
    enterTask();
    if (sound) cue(sound);
  }
}
function asDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
document.addEventListener('click', async event => {
  const control = event.target.closest('button[data-action]');
  if (!control || control.disabled) return;
  const { action, value } = control.dataset;
  const cardId = Number(control.dataset.id);
  try {
    if (action.startsWith('nav-')) return navigate(action.slice(4));
    if (action === 'owner') return await ownerPanel();
    if (action === 'allow-alerts') {
      control.disabled=true;
      try { if(await grantWriteAccess()) render(); }
      finally { control.disabled=false; }
      return;
    }
    if (action === 'subscription') return await subscription(control,value);
    if (action === 'guide') return openGuide();
    if (action === 'contact-support' || action === 'contact-group') {
      const url = action === 'contact-support' ? 'https://t.me/luma_lang_bot?start=support' : 'https://t.me/lumalearn';
      if (telegram?.initData && telegram.openTelegramLink && telegram.isVersionAtLeast?.('6.1')) {
        return telegram.openTelegramLink(url);
      }
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (action === 'jump-stats' || action === 'jump-holst') {
      document.querySelector(action === 'jump-stats' ? '.stats' : '.connection').scrollIntoView({block:'start'});
      return;
    }
    if (action === 'activity') {
      document.querySelector('#day-info').textContent=value;
      return;
    }
    if (action === 'pick-option') { unlockAudio(); return pickOption(Number(value)); }
    if (action === 'review-blitz') { unlockAudio(); return await startBlitz(control); }
    if (action === 'review-choice') return begin('choice',state.cards);
    if (action === 'review-errors') return begin('errors',state.cards.filter(needsPractice));
    if (action === 'effect') {
      toggleEffect(value);
      control.setAttribute('aria-checked',String(effects[value]));
      return;
    }
    if (/^(pair|voice-|home-reveal|hint|next|goal)/.test(action)) unlockAudio();
    if (action === 'goal') {
      if (state.streak.target === Number(value)) return;
      const options = control.parentElement.querySelectorAll('button');
      options.forEach(b => b.disabled = true);
      try {
        const result = await post('/goal',{target:Number(value)});
        stateRequest++;
        state.streak = result.streak;
        if (screen === 'profile') document.querySelector('.goal-picker').outerHTML = goalPicker();
        if (result.newStudyDay) cue('goal');
        notice(result.newStudyDay ? 'Цель достигнута! День засчитан.' : `Цель сохранена · ${value} слов в день`);
      } finally { options.forEach(b => b.disabled = false); }
      return;
    }
    if (action === 'theme') {
      theme = value;
      try { localStorage.setItem('luma-theme', theme); } catch { /* Session only */ }
      applyTheme();
      document.querySelectorAll('[data-action="theme"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === theme)));
      return;
    }
    if (action === 'holst-pick') return pickFrame(state.holst.boards.find(b=>b.id===value));
    if (action === 'holst-preview') return previewLesson(value);
    if (action === 'holst-follow') return followAnalysis(value);
    if (action.startsWith('holst-')) {
      if (action==='holst-logout' && state.holst.connected && !await askLuma(
        'Выйти из Holst?', 'Доски отключатся, а неподтверждённые подборки удалятся. Карточки и прогресс сохранятся.', 'Выйти')) return;
      if (action==='holst-disconnect') {
        const board=state.holst.boards.find(b=>b.id===value);
        return showDialog('Отключить доску?',`<form class="form-stack" data-form="disconnect-board" data-id="${value}">
          <div class="delete-term"><strong>${escape(boardTitle(board))}</strong><br><small>${escape(board.board)}</small></div>
          <p class="field-hint">Luma перестанет проверять доску и удалит её неподтверждённые подборки. Карточки и прогресс останутся в словаре.</p>
          <div class="form-error"></div>
          <div class="delete-actions"><button type="button" class="button secondary" data-action="close">Отмена</button>
          <button class="button danger">Отключить</button></div>
        </form>`);
      }
      if (action==='holst-undo' && !await askLuma(
        'Отменить импорт?', 'Удалим новые карточки из этой подборки. Слова, которые ты изменил или уже повторял, останутся.',
        'Удалить', state.holst.last?.title)) return;
      if (action==='holst-skip' && !await askLuma(
        'Пропустить подборку?', 'Слова не попадут в словарь. Позже можно снова выбрать этот фрейм.',
        'Пропустить', state.holst.drafts.find(d=>d.draft===value)?.title, false)) return;
      control.disabled=true;
      const result=await lessonPost(action.slice(6),{id:value});
      if(dialog.open) dialog.close();
      await load();
      if(action==='holst-skip' && state.holst.drafts.length) return previewLesson(state.holst.drafts[0].draft);
      if(action==='holst-undo') notice('Удалено — '+result.removed+' · сохранено — '+result.kept);
      return;
    }
    if (action === 'remove') {
      if (!await askLuma('Отключить доску?', 'Синхронизация остановится. Карточки и прогресс сохранятся.',
        'Отключить', state.boards.find(b=>b.id===value)?.board)) return;
      control.disabled = true;
      await post('/boards/remove', { id: value });
      return await load();
    }
    if (action === 'pair') return await pickPair(cardId, value);
    if (action === 'pair-next') { game = newGame(); refreshPairs(); return enterTask(); }
    if (action === 'home-reveal' || action === 'hint') {
      const card = document.querySelector('.study-card');
      if (card.querySelector('.turn').disabled) return;
      if (action === 'hint' && !round.hinted && round.cards[round.index].example?.trim()) {
        cue('hint');
        round.hinted = true;
        card.querySelector('.hint-area').innerHTML = reviewHint();
        if (event.detail === 0) card.querySelector('.hint-button').focus({preventScroll:true});
        return;
      }
      cue('flip');
      turnCard(card, !round.revealed);
      if (event.detail === 0) card.querySelector('.turn').focus({preventScroll:true});
      return;
    }
    if (action === 'reload') return location.reload();
    if (action === 'close') return dialog.close();
    if (action === 'manual') { importType = 'manual'; return wordDialog(null, 'Добавить слово'); }
    if (action === 'import') { importType = state.imageAnalysis ? 'image' : 'manual'; selectedPhoto = undefined; return importDialog(); }
    if (action === 'import-tab') { importType = value; return importDialog(); }
    if (action === 'delete-card') {
      const card = state.cards.find(c => c.id === cardId);
      return showDialog('Удалить карточку?', `<form class="form-stack" data-form="delete-card" data-id="${card.id}">
        <p class="delete-term"><strong>${escape(card.term)}</strong> — ${escape(card.translation)}</p>
        <p class="field-hint">Карточка и её прогресс повторений удалятся из словаря. Серия дней сохранится.</p>
        <div class="form-error"></div>
        <div class="delete-actions"><button type="button" data-action="close" class="button secondary">Отмена</button>
        <button class="button danger">Удалить</button></div>
      </form>`);
    }
    if (action === 'edit') return wordDialog(state.cards.find(card => card.id === cardId));
    if (action === 'filter') { filter = value; return render(); }
    if (action === 'next') return moveNext();
    if (action === 'finish') { pauseVoice(); round = undefined; render(); await load(); return; }
    if (action === 'review-pairs') {
      round = {mode:'pairs'};
      navigate('practice',true);
      return enterTask();
    }
    if (action === 'browse') {
      round = {mode:'browse',run:newRun(state.cards.length,'browse'),cards:[...state.cards],index:0,revealed:false,hinted:false};
      trackRun(round.run,round.cards.length===1);
      navigate('practice',true);
      return enterTask();
    }
    if (action === 'browse-next') return browseStep(1);
    if (action === 'browse-prev') return browseStep(-1);
    if (action === 'browse-first') return browseStep(-round.index);
    if (action === 'review-due') return begin('cards',state.cards.filter(due)
      .sort((a,b)=>(a.due || Infinity)-(b.due || Infinity)).slice(0,12));
    if (['review-mix','review-listen','review-reverse','review-gap','review-voice','review-write'].includes(action))
      return begin(action.slice(7),state.cards);
    if (action === 'skip-answer') {
      const form = control.form;
      if (form.querySelector('.primary').disabled) return;
      form.querySelectorAll('button').forEach(b => b.disabled = true);
      try { await grade({remembered:false,skipped:true,mode:round.mode}); }
      finally { form.querySelectorAll('button').forEach(b => b.disabled = false); }
      return;
    }
    if (screen==='profile' && action==='voice-download') return prepareVoice();
    if (screen==='profile' && action==='voice-default') {
      selectDevice(false);
      return render();
    }
    if (action.startsWith('voice-') && round?.mode === 'voice') {
      if (round.saving) return;
      if (action === 'voice-done') return listener?.done?.();
      if (action === 'voice-start') return listen();
      if (['voice-stop','voice-self','voice-auto'].includes(action)) {
        pauseVoice();
        round.voice = {manual:action === 'voice-self'};
        return render();
      }
      const current = round;
      current.saving = true;
      control.parentElement.querySelectorAll('button').forEach(b => b.disabled = true);
      try {
        await grade({remembered:action === 'voice-next' ? current.voice.matched : action === 'voice-pass'});
      } catch (error) { render(); throw error; }
      finally { current.saving = false; }
      return;
    }
    if (action === 'right' || action === 'wrong') {
      const card = document.querySelector('.study-card');
      if (round.feedback || card.querySelector('.turn').disabled) return;
      if (action === 'wrong') turnCard(card, true);
      card.querySelector('.turn').disabled = true;
      control.parentElement.querySelectorAll('button').forEach(button => button.disabled = true);
      try { await grade({ mode:'interval', remembered: action === 'right' }); }
      catch (error) { render(); throw error; }
      return;
    }
    if (action === 'speak') {
      silence();
      if (!window.speechSynthesis) { notice('Озвучивание недоступно на этом устройстве.'); return; }
      const speech = new SpeechSynthesisUtterance(state.cards.find(card => card.id === cardId).term);
      speech.lang = 'en-GB';
      speech.rate = value === 'slow' ? 0.65 : 1;
      speech.onerror = e => {
        if (!['canceled','interrupted'].includes(e.error)) notice('Озвучка недоступна. Проверь голос английского языка на устройстве.');
      };
      speechSynthesis.cancel();
      speechSynthesis.speak(speech);
    }
  } catch (error) {
    control.disabled = false;
    const errorBox=dialog.open && control.closest('form')?.querySelector('.form-error');
    if (errorBox) errorBox.innerHTML=err(error.message);
    else notice(error.message);
  }
});

document.addEventListener('input', event => {
  if (event.target.id === 'word-search') {
    query = event.target.value;
    document.querySelector('#word-list').innerHTML = wordRows(visibleCards(), true);
  }
});
document.addEventListener('change', async ({target}) => {
  const id=target.dataset.watch;
  if (!id) return;
  target.disabled=true;
  try {
    await lessonPost('watch',{id,enabled:target.checked});
    await load();
  } catch(error) {
    target.checked=!target.checked;
    notice(error.message);
  } finally {target.disabled=false;}
});
dialog.addEventListener('change', event => {
  if (event.target.id !== 'photo') return;
  selectedPhoto = event.target.files[0];
  dialog.querySelector('#photo-name').textContent = selectedPhoto?.name || 'Выбрать фото';
});
document.addEventListener('submit', async event => {
  const form = event.target;
  const type = form.dataset.form || (form.id === 'answer-form' ? 'answer' : '');
  if (!type) return;
  event.preventDefault();
  const submit = form.querySelector('button:not([type=button])');
  if (!submit || submit.disabled) return;
  const values = new FormData(form);
  const fields = Object.fromEntries(values);
  const errorBox = form.querySelector('.form-error');
  submit.disabled = true;
  if (type === 'holst-start') submit.dataset.sending = 'true';
  if (errorBox) errorBox.innerHTML = '';
  try {
    if (type === 'answer') { await grade({ answer: fields.answer, mode:round.mode }); return; }
    if (type === 'import') {
      const kind = importType;
      if (kind === 'image' && (!selectedPhoto || selectedPhoto.size > 5_242_880)) throw new Error('Выбери фото до 5 МБ.');
      const original = submit.textContent;
      submit.textContent = 'Распознаём…';
      let result;
      try {
        result = await post('/import', { type: kind, value: kind === 'image' ? await asDataUrl(selectedPhoto) : fields.notes });
      } finally { submit.textContent = original; }
      if (!result.found) throw new Error(kind === 'image' ? 'Жирные слова не найдены. Попробуй более чёткое фото.' : 'Слова для карточек не найдены.');
      selectedPhoto = undefined;
      notice(result.added ? `Добавлено: ${result.added} ${plural(result.added, ['слово', 'слова', 'слов'])}.` : 'Эти слова уже есть в словаре.');
      round = undefined;
      screen = 'dictionary';
      filter = 'all';
      query = '';
    }
    if (type==='disconnect-board') {
      await lessonPost('disconnect',{id:form.dataset.id});
      notice('Доска отключена');
    }
    if (type === 'delete-card') {
      await api('/cards/' + form.dataset.id, {method:'DELETE'});
      notice('Карточка удалена.');
    }
    if (type === 'card') {
      fields.phrasal = fields.phrasal === 'on';
      if (form.dataset.id) await api(`/cards/${form.dataset.id}`, { method: 'PATCH', body: JSON.stringify(fields) });
      else await post('/cards', fields);
      notice('Слово сохранено.');
    }
    if(type==='analyze') {
      if(frameRefresh) {
        submit.textContent='Ждём обновления доски…';
        await frameRefresh;
        submit.textContent='Найти слова';
        if(!dialog.open || !form.isConnected || form.querySelector('input:checked[name=frame]')?.value!==fields.frame) return;
        submit.disabled=true;
      }
      const job=await lessonPost('analyze',{id:form.dataset.id,frame:fields.frame,nearby:fields.nearby==='on'});
      if(dialog.open && form.isConnected) followAnalysis(job.id);
      await load();
      return;
    }
    if(type==='save-lesson') {
      const result=await lessonPost('save',{id:form.dataset.id,selected:values.getAll('selected').map(Number)});
      notice('Добавлено '+wordCount(result.added));
    }
    if (type.startsWith('holst-')) {
      const original = submit.textContent;
      submit.textContent = type === 'holst-connect' ? 'Читаем доску…' : 'Подожди…';
      try {
        await post('/personal-holst/' + type.slice(6), Object.fromEntries(Object.entries(fields).map(([k,v]) => [k,v.trim()])));
      } catch (error) {
        if (type !== 'holst-confirm') throw error;
        await load();
        return notice(error.message);
      } finally { submit.textContent = original; }
    }
    if (type === 'board') {
      await post('/boards', { url: fields.url.trim() });
      notice('Доска сохранена.');
    }
    if (dialog.open) dialog.close();
    await load();
    if(type==='save-lesson' && state.holst.drafts.length) return previewLesson(state.holst.drafts[0].draft);
  } catch (error) {
    if (errorBox) errorBox.innerHTML = err(error.message);
    else notice(error.message);
  } finally {
    submit.disabled = (type==='save-lesson' && !form.querySelector(':checked')) || (type==='analyze' && !form.querySelector('input[name=frame]:checked'));
    if (type === 'holst-start') {
      delete submit.dataset.sending;
      updateCodeTimer();
    }
  }
});

async function resumeLessons() {
  if (!state || document.hidden) return;
  if (!canRefresh()) {
    const prior=state.streak;
    const now=new Date();
    const day=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
    if(prior.week.some(entry=>entry.today && entry.day===day)) return;
    try {
      const {streak,progress}=await api('/state');
      if(state.streak!==prior) return;
      state.streak=streak;
      state.progress=progress;
      updateFire();
      if(screen==='home' && !round && !game?.busy) render();
    } catch { /* The next state refresh will retry. */ }
    return;
  }
  const previous=new Set(state.holst?.drafts?.map(d=>d.draft));
  try {
    await load({background:true});
    const next=state.holst?.drafts?.find(d=>!previous.has(d.draft));
    if(next && canRefresh()) await previewLesson(next.draft);
  } catch { /* Refresh will retry after connectivity returns. */ }
}

async function boot() {
  // Deferred Telegram SDK normally runs first. Give the embedded webview a moment if it is still loading.
  if (location.hash.includes('tgWebAppData') && !window.Telegram?.WebApp) {
    await new Promise(resolve => {
      if (document.readyState === 'complete') resolve();
      else {
        window.addEventListener('load', resolve, { once: true });
        setTimeout(resolve, 1800);
      }
    });
  }
  telegram = window.Telegram?.WebApp;
  applyTheme();
  telegram?.onEvent('themeChanged', applyTheme);
  telegram?.onEvent('deactivated', () => {
    pauseEffects(true);
    if (listener) { pauseVoice(); render(); }
    window.speechSynthesis?.cancel();
  });
  telegram?.onEvent('activated', () => { pauseEffects(document.hidden); resumeLessons(); });
  telegram?.ready();
  telegram?.expand();
  await load();
  const params=new URLSearchParams(location.search);
  const requested=params.get('lesson');
  const pending=state.holst?.drafts;
  const first=pending?.find(d=>d.draft===requested) || pending?.[0];
  if(first) previewLesson(first.draft,first.draft===requested && params.get('skip')==='1');
  else if(requested) notice('Подборка уже обработана или недоступна.');
  setInterval(resumeLessons, 30_000);
  // A new local day must not interrupt a recording or discard a typed answer.
  function scheduleMidnight() {
    const midnight=new Date();
    midnight.setHours(24,0,0,100);
    setTimeout(()=>{
      scheduleMidnight();
      resumeLessons();
    },Math.max(100,midnight.getTime()-Date.now()));
  }
  scheduleMidnight();
  // Poll Luma for progress only. Reading state never starts a Holst sync.
  setInterval(() => {
    if (screen === 'profile' && (state?.holst?.lessonJob?.running || state?.holst?.boards.some(b => b.running))) refresh();
  }, 4000);
  document.addEventListener('visibilitychange', () => {
    updateCodeTimer();
    resumeLessons();
  });
}
boot().catch(error => {
  app.innerHTML = `<main class="boot"><img src="/favicon.svg" width="48" alt=""><h1>Luma</h1><p>${escape(error.message)}</p>${button('Попробовать ещё раз', 'reload', 'arrow', 'secondary')}</main>`;
});
