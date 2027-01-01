import { chatLength } from '../chatRules.js';
import { checkCards } from './rules.js';

export const examples = [
  { name: '轻身赶路', text: '每 10 秒加速 20% 持续 4 秒；入夜时夜视 20 秒。' },
  { name: '受伤脱身', text: '受伤时生命不高于一半，加速 35% 持续 6 秒。' },
  { name: '天亮疾跳', text: '天亮时跳得更高 25% 持续 10 秒。' },
];

export const v2Examples = [
  {name:'雷夜守村',text:'入夜时雷暴 20 秒。入夜时在我附近生成 3 只亡灵巡逻兵。每击杀 1 只怪，回复 10 点生命。'},
  {name:'矿脉寻宝',text:'每挖 3 块天然铁矿，有 50% 概率额外掉落 1 个铁矿。'},
  {name:'筑城能手',text:'每放置 10 块石头，跳跃高度提升 30% 持续 8 秒。'},
];


export function workName(value) {
  if (typeof value !== 'string' || value.length > 256 ||
      /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
  const name = value.normalize('NFC').trim();
  return /[^\s\p{Default_Ignorable_Code_Point}\p{M}]/u.test(name) && chatLength(name) <= 20 ? name : null;
}

// Copy and validate the whole snapshot. Selection belongs to the draft, never to a running card.
function snapshot(value) {
  const cards = checkCards(value?.cards);
  const selected = value?.selected;
  if (!cards || !Array.isArray(selected) || selected.length !== cards.length ||
      !cards.every((_, i) => typeof selected[i] === 'boolean')) return null;
  return { name: workName(value.name) || '', cards, selected: [...selected] };
}

export class WorldDraft {
  current = { name: '', cards: [], selected: [] };
  history = [];

  replace(value) {
    const next = snapshot(value);
    if (!next) return false;
    if (JSON.stringify(next) !== JSON.stringify(this.current)) {
      if (this.history.length >= 50) this.history.shift();
      this.history.push(this.current);
      this.current = next;
    }
    return true;
  }

  undo() {
    if (this.history.length) this.current = this.history.pop();
  }

  // One batch creates one undo step. Rejected batches never partially apply.
  append(additions, suggestedName = '') {
    const { name, cards, selected } = this.current;
    return this.replace({
      name: cards.length ? name : suggestedName,
      cards: [...cards, ...additions],
      selected: [...selected, ...additions.map(() => true)],
    });
  }

  toggle(index) {
    const next = snapshot(this.current);
    next.selected[index] = !next.selected[index];
    return this.replace(next);
  }

  edit(index, card) {
    const next = snapshot(this.current);
    if (!next.cards[index]) return false;
    if (card === null) {
      next.cards.splice(index, 1);
      next.selected.splice(index, 1);
    } else next.cards[index] = card;
    return this.replace(next);
  }

  playable() {
    const { cards, selected } = this.current;
    return checkCards(cards.filter((_, index) => selected[index]));
  }
}

// Reject unknown versions and damaged data instead of replacing the library on the next save.
export function openLibrary(scope, storage = globalThis.localStorage) {
  const key='world-workshop:'+scope, v2Key='world-workshop-v2:'+scope;
  let old=storage.getItem(key), current=storage.getItem(v2Key);
  const raw=current??old;
  const parsed=raw===null?{version:1,works:[]}:JSON.parse(raw);
  if (parsed?.version!==(current===null?1:2) || !Array.isArray(parsed.works)) throw new Error('Invalid library');
  const names=new Set(), damaged=[], works=[];
  for (const value of parsed.works) {
    const work=snapshot(value);
    if (!work?.name || !work.cards.length || names.has(work.name) ||
        (current===null && work.cards.some(c=>c.format===2))) {
      damaged.push(value);
      continue;
    }
    names.add(work.name);
    works.push(work);
  }
  if (!works.length && damaged.length) throw new Error('Invalid library');

  function commit(next) {
    if (storage.getItem(key)!==old || storage.getItem(v2Key)!==current) throw new Error('Library changed');
    // A V1-only save stays readable in older versions. Never overwrite the old library on upgrade.
    const upgrade=current!==null || next.some(w=>w.cards.some(c=>c.format===2));
    const encoded=JSON.stringify({version:upgrade?2:1,works:[...next,...damaged]});
    storage.setItem(upgrade?v2Key:key,encoded);
    if (upgrade) current=encoded;
    else old=encoded;
    works.splice(0,works.length,...next);
  }
  return {
    works, damagedCount:damaged.length,
    save(value) {
      const work=snapshot(value);
      if (!work?.name || !work.cards.length) throw new Error('Invalid work');
      commit([work,...works.filter(other=>other.name!==work.name)]);
    },
    remove(name) {
      commit(works.filter(work=>work.name!==name));
    },
  };
}
