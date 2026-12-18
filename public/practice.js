// Level n starts after 100 + 150 + ... + 50*n XP.
export function levelThreshold(level) {
  return 25*(level-1)*(level+2);
}

export function levelProgress(xp) {
  const completed=Math.floor((Math.sqrt(9+4*xp/25)-3)/2);
  const level=completed+1, start=levelThreshold(level);
  return {level,earned:xp-start,required:levelThreshold(level+1)-start};
}

export function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// Only hide a contiguous phrase. Use the actual written form for grading.
export function gapFor({term, example}) {
  if (!example || !/^[a-z][a-z'’ -]*$/i.test(term)) return null;
  const [first,...rest] = term.toLowerCase().split(' ');
  const forms = new Set([first]);
  if (/^[a-z]{3,}$/.test(first)) {
    const y = /[^aeiou]y$/.test(first);
    forms.add(y ? first.slice(0,-1)+'ies' : first + (/(s|x|z|ch|sh|o)$/.test(first) ? 'es' : 's'));
    forms.add(y ? first.slice(0,-1)+'ied' : first + (first.endsWith('e') ? 'd' : 'ed'));
    forms.add(first.replace(/([^e])e$/, '$1')+'ing');
    if (/[aeiou][bdgmnprt]$/.test(first)) {
      forms.add(first+first.at(-1)+'ed');
      forms.add(first+first.at(-1)+'ing');
    }
  }
  const pattern = ['(?:'+[...forms].join('|')+')',...rest].join('\\s+').replace(/['’]/g,"['’]");
  const match = new RegExp("(?<![a-z0-9'’-])"+pattern+"(?![a-z0-9'’-])",'gi');
  const hits = [...example.matchAll(match)];
  if (!hits.length || hits.some(h => h[0].toLowerCase() !== hits[0][0].toLowerCase())) return null;
  const prompt = example.replace(match,'_____');
  return /[a-z]/i.test(prompt) ? {prompt,answer:hits[0][0]} : null;
}

export function needsPractice(card) {
  return card.attempts > card.correct && (card.correct_streak ?? card.stage) < 2;
}

export function priority(card, now = Date.now()) {
  const errorRate = card.attempts ? 1-card.correct/card.attempts : 0;
  return 1 + 4*errorRate + (needsPractice(card) ? 4 : 0) +
    (!card.attempts ? 2 : card.due <= now ? 2 : 0);
}

export function choices(card, cards) {
  const unique = new Map();
  for (const c of [card,...shuffle([...cards])]) {
    const key = c.translation.trim().toLowerCase().replaceAll('ё','е');
    if (!unique.has(key)) unique.set(key,c.translation);
    if (unique.size === 4) break;
  }
  return shuffle([...unique.values()]);
}

export function exercises(cards, mode, audio, target = 10) {
  // Weighted sampling without replacement. The highest keys are popped first.
  const pool = mode === 'mix' ? cards.map(card => ({card,key:Math.log(Math.random())/priority(card)}))
    .sort((a,b) => a.key-b.key).map(entry => entry.card) : shuffle([...cards]);
  const gaps = pool.filter(card => gapFor(card));
  if (mode !== 'mix') return (mode === 'gap' ? gaps : pool).slice(0,12).map(card => ({card,mode}));
  const limit = Math.min(target,cards.length);
  const tasks = [];
  const used = new Set();
  const available = ['write','reverse','voice'];
  if (audio) available.push('listen');
  while (tasks.length < limit) {
    const modes = shuffle([...available]);
    while (gaps.length && used.has(gaps.at(-1))) gaps.pop();
    // Reserve the example before assigning the remaining cards in each cycle.
    const reserved = gaps.pop();
    if (reserved) {
      used.add(reserved);
      modes.splice(Math.floor(Math.random()*(modes.length+1)),0,'gap');
    }
    if (modes[0] === tasks.at(-1)?.mode) modes.push(modes.shift());
    for (const kind of modes) {
      if (tasks.length === limit) break;
      while (pool.length && used.has(pool.at(-1))) pool.pop();
      const card = kind === 'gap' ? reserved : pool.pop();
      if (!card) continue;
      used.add(card);
      tasks.push({card,mode:kind});
    }
  }
  return tasks;
}
