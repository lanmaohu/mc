import { DEFAULT_RULES, FIELDS, checkRules, changedRules } from '../sky/workshopRules.js';
import { MAX_CARDS, applyEdits, checkCards, cardText } from '../sky/workshopCards.js';
import { examples, newCard, proposal, selectedProposal, setField } from './workshopDraft.js';
import { count, workshopSheet } from './workshopView.js';
export { workshopSummary } from './workshopView.js';

const sample = '5 分钟后床消失，第一分钟出宝箱，之后每分钟出一次，箭塔伤害翻倍。';
const requestId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join('');

// Only the applied draft can be played or saved. The proposal never mutates it.
export class Workshop {
  constructor(arcade) {
    this.a = arcade;
    this.clear();
    const root = arcade.root;
    root.addEventListener('compositionstart', e => {
      if (e.target.dataset.ws) this.composing = true;
    });
    root.addEventListener('compositionend', e => {
      this.composing = false;
      this.input(e.target);
      if (this.delayed) this.receive(this.delayed);
    });
    root.addEventListener('input', e => {
      if (!e.isComposing) this.input(e.target);
    });
    const viewport = globalThis.visualViewport;
    if (viewport) {
      const resize = () => {
        arcade.dim.classList.toggle('ws-keyboard',viewport.height+100<globalThis.innerHeight);
        arcade.dim.style.setProperty('--ws-height',viewport.height+'px');
        arcade.dim.style.setProperty('--ws-top',viewport.offsetTop+'px');
      };
      viewport.addEventListener('resize',resize);
      viewport.addEventListener('scroll',resize);
      resize();
    }
    globalThis.addEventListener?.('beforeunload', e => {
      if (this.unsaved) { e.preventDefault(); e.returnValue=true; }
    });
  }

  get v2() { return this.a.workshopV2===true; }

  get dirty() {
    return this.name!==(this.work?.name||'') ||
      JSON.stringify(this.cards)!==JSON.stringify(this.work?.cards||[]) ||
      Object.keys(changedRules(this.work?.rules || DEFAULT_RULES,this.rules)).length>0;
  }

  get unsaved() {
    return this.dirty || !!this.editing || !!this.text.trim() || !!this.suggestion;
  }

  players() {
    return this.a.lobby.players.filter(p=>p.workshop && (!this.cards.length || p.workshopV2));
  }

  availableSelection() {
    return this.selected.filter(id=>this.players().some(p=>p.id===id));
  }

  clear() {
    clearTimeout(this.timer);
    this.playId = this.pending = this.retry = this.remaining = this.enabled = this.delayed = null;
    this.page = 'editor';
    this.error = '';
    this.composing = false;
    this.confirm = this.target = this.cached = null;
    this.works = [];
    this.load(null);
  }

  load(work) {
    this.work = work;
    this.name = work?.name || '';
    this.rules = work?.rules || DEFAULT_RULES;
    this.cards = work?.cards || [];
    this.editing = this.example = null;
    this.viewText = this.promptOpen = this.afterSaveInvite = false;
    this.copy = false;
    this.text = '';
    this.selected = [];
    this.size = 1;
    this.undo = this.suggestion = null;
    this.revision = (this.revision || 0)+1;
  }

  open(snapshot) {
    if (this.a.active) return;
    // Keep local unsaved trials when returning through the main world.
    if (snapshot?.mine && !this.unsaved && !(this.work && !snapshot.id)) {
      if (snapshot.id) this.load(snapshot);
      else { this.load(null); this.rules = snapshot.rules; this.cards = snapshot.cards || []; }
    }
    this.error = '';
    this.page = this.editing ? 'card' : 'editor';
    this.confirm = this.cached = null;
    this.composing = false;
    this.a.setPage('workshop');
    if (!this.pending) this.request('list');
  }

  sheet() {
    // The lobby refreshes periodically. Keep the same DOM and IME selection
    // while typing; only the invite picker depends on the current roster.
    if (!this.cached || this.page==='invite') this.cached = workshopSheet(this);
    return this.cached;
  }

  paint(scroll=false) {
    this.cached = null;
    if (this.a.page!=='workshop') return;
    const el = this.a.root.querySelector('[data-ws]:focus');
    this.a.paint();
    if (scroll) this.a.el('.ca-body').scrollTop = 0;
    if (el && !el.isConnected) {
      const next = this.a.root.querySelector('[data-ws="'+el.dataset.ws+'"]');
      if (next && !next.readOnly) {
        next.focus({preventScroll:true});
        next.setSelectionRange(el.selectionStart,el.selectionEnd);
      }
    }
  }

  input(el) {
    if (this.a.page!=='workshop') return;
    const key = el.dataset.ws;
    if (key!=='text' && key!=='name') return;
    if (this[key]!==el.value) {
      this.revision++;
      this[key] = el.value;
      if (key==='text' && this.example && this.example.text!==el.value) {
        this.example=null;
        this.a.root.querySelector('.ws-samples .chosen')?.classList.remove('chosen');
      }
      this.suggestion = null;
      this.retry = null;
      this.a.root.querySelector('.ws-issue button[data-k="ws/retry"]')?.setAttribute('hidden','');
    }
    const max = key==='name'?16:200, length = count(el.value);
    el.setAttribute('aria-invalid',length>max?'true':'false');
    const badge = this.a.root.querySelector('.ws-count');
    if (badge) badge.textContent = length+' / '+max+' 字';
  }

  keyboard(e) {
    if (e.type!=='keydown' || e.isComposing || this.composing || e.keyCode===229) return;
    if (e.code==='Escape' && !e.repeat) {
      e.preventDefault();
      if (e.target.dataset.ws) e.target.blur();
      else this.click('ws/back');
    } else if (e.code==='Tab') {
      e.preventDefault();
      const nodes = [...this.a.dim.querySelectorAll('button:enabled, textarea:enabled, input:enabled')]
        .filter(el=>el.getClientRects().length);
      const i = nodes.indexOf(e.target);
      nodes[(i+(e.shiftKey?-1:1)+nodes.length)%nodes.length]?.focus();
    }
  }

  show(page) {
    this.page = page;
    this.error = '';
    this.retry = this.confirm = null;
    this.paint(true);
  }

  ask(title,message,accept,danger=false) {
    this.confirm = {title,message,accept,danger};
    this.paint(true);
  }

  replaceDraft(accept) {
    if (this.unsaved) {
      this.ask('放弃未保存的草稿？','当前的描述和未保存的调整将丢失。',accept,true);
    } else accept();
  }

  revise(next,{scroll=false,undo=true,cards=this.cards}={}) {
    const clean = checkRules(next), list = checkCards(cards);
    if (!clean || !list) return this.fail('参数超出范围或步长不正确。');
    this.revision++;
    this.undo = undo?{rules:this.rules,cards:this.cards}:null;
    this.rules = clean;
    this.cards = list;
    this.suggestion = null;
    this.error = '';
    this.retry = null;
    this.paint(scroll);
  }

  openCard(index) {
    if (index==null && this.cards.length>=MAX_CARDS)
      return this.fail('已有 5 条规则。请先修改或删除一条，再添加新规则。');
    this.editing = index==null ? newCard() : this.cards[index];
    if (!this.editing) return;
    this.revision++;
    this.suggestion=null;
    this.show('card');
  }

  updateCard(edit) {
    const change = applyEdits(this.cards,[edit]);
    if (change.error) return this.fail(change.error);
    this.page='editor';
    this.editing=null;
    this.promptOpen=false;
    this.revise(this.rules,{scroll:true,cards:change.cards});
  }

  applySuggestion() {
    if (!this.suggestion) return;
    const result = selectedProposal(this.rules,this.cards,this.suggestion);
    if (result.error || !result.size) return this.fail(result.error||'请至少选中一项建议。');
    const apply = () => {
      this.text = '';
      this.promptOpen = false;
      this.revise(result.rules,{scroll:true,cards:result.cards});
    };
    if (!result.remove.length) return apply();
    const summary = result.remove.map(e=>cardText(this.cards.find(c=>c.id===e.id))).join('。');
    this.ask('确定删除 '+result.remove.length+' 条规则？',summary+'。确认后将一起应用选中的改动。',apply,true);
  }

  fail(reason,retry=null) {
    this.error = reason;
    this.retry = retry;
    this.paint(true);
  }

  request(action,data={},id=requestId()) {
    if (this.pending && (this.pending.action==='suggest' || this.pending.action==='list') && action!=='suggest') {
      this.pending = this.delayed = null;
      clearTimeout(this.timer);
    }
    if (this.pending) return this.a.toast('请等上一次请求完成');
    const carriesDraft = ['suggest','save'].includes(action) || (action==='play' && data.practice==='solo');
    if (carriesDraft && !this.v2 && this.cards.length)
      return this.fail('服务器尚未支持新规则，请刷新后再试。');
    const packet = {...(this.v2 && carriesDraft?{cards:this.cards}:{}),...data,action,requestId:id};
    const retry = ()=>this.request(action,data,id);
    this.error = '';
    this.retry = this.suggestion = null;
    if (!this.a.send('workshop',packet)) return this.fail('连接中断，草稿已保留。',retry);
    if (action==='play') {
      this.playId = id;
      return; // Existing invitation and ready flow takes over.
    }
    this.pending = {action,id,revision:this.revision,invite:action==='save'&&this.afterSaveInvite};
    this.timer = setTimeout(()=>{
      this.pending = this.delayed = null;
      this.fail('未及时收到回复，草稿已保留。可以手调或重试同一请求。',retry);
    },action==='suggest'?9500:7000);
    this.paint();
  }

  receive(msg) {
    if (msg.action==='play' && msg.requestId===this.playId && msg.error) {
      this.playId = null;
      return this.fail(msg.error);
    }
    const op = this.pending;
    if (!op || msg.requestId!==op.id || msg.action!==op.action) return;
    clearTimeout(this.timer);
    if (this.composing) { this.delayed = msg; return; }
    this.delayed = this.pending = null;
    const guest = this.a.mpClient?.accountGame?.guest;
    if (typeof msg.enabled==='boolean') this.enabled = !guest && msg.enabled;
    if (Number.isInteger(msg.remaining)) this.remaining = guest ? 0 : msg.remaining;
    if (op.action==='suggest' && (op.revision!==this.revision || this.page!=='editor')) return this.paint();
    if (msg.error) return this.fail(msg.error,op.action==='list' ? ()=>this.request('list') : null);
    if (op.action==='suggest') {
      const suggestion = proposal(this.rules,this.cards,msg);
      if (!suggestion || (!this.v2 && msg.edits?.length))
        return this.fail('建议中的数值无效，草稿没有变化。');
      if (!suggestion.changes.length && !suggestion.issues.length)
        return this.fail('规则没有变化。试试更明确的描述。');
      this.suggestion = suggestion;
      this.viewText = false;
      return this.paint(true);
    }
    this.works = msg.works;
    if (op.action==='save' || op.action==='delete') {
      const saved = this.works.find(w=>w.id===msg.savedId);
      if (op.action==='save' || this.work?.id===this.target?.id) this.load(saved||null);
      this.show(op.invite && saved ? 'invite' : 'library');
      if(this.a.page==='workshop')this.a.toast(saved?'已保存「'+saved.name+'」v'+saved.version:'作品已删除');
    } else this.paint();
  }

  save() {
    const name = this.name.trim();
    if (!name || count(name)>16 || /[\p{Cc}\u2028\u2029]/u.test(name))
      return this.fail('名称需为 1 至 16 个可见字符，不能包含换行或控制字符。');
    const prior = this.copy ? null : this.work;
    this.request('save', {...(prior?{id:prior.id}:{}),version:prior?.version||0,name,rules:this.rules});
  }

  click(k) {
    if (this.a.page!=='workshop' || this.composing) return;
    const [,action,arg,value] = k.split('/');
    if (this.pending && !['suggest','list'].includes(this.pending.action)) return;
    if (action==='retry') return this.retry?.();
    if (this.confirm) {
      const {accept} = this.confirm;
      this.confirm = null;
      if (action==='confirm') return accept();
      return this.paint();
    }
    const item = this.works[Number(arg)];
    switch(action) {
      case 'back':
        if (this.page==='card') this.editing=null;
        if (this.page==='history') return this.show('library');
        if (this.page!=='editor') return this.show('editor');
        if (this.suggestion) { this.suggestion = null; return this.paint(); }
        return this.replaceDraft(()=>{
          this.clear();
          this.a.setPage('lobby');
        });
      case 'done': return this.show('editor');
      case 'base': case 'manual': this.revision++; this.suggestion = null; return this.show('manual');
      case 'prompt':
        this.promptOpen=!this.promptOpen;
        return this.paint(true);
      case 'viewText':
        this.viewText=!this.viewText;
        return this.paint();
      case 'add': case 'card':
        if (this.v2) return this.openCard(action==='add'?null:Number(arg));
        return;
      case 'field':
        if (!this.editing) return;
        this.editing=setField(this.editing,arg,value);
        this.error='';
        return this.paint();
      case 'commit': {
        if (!this.editing) return;
        const op=this.cards.some(c=>c.id===this.editing.id)?'replace':'add';
        return this.updateCard({op,card:this.editing});
      }
      case 'remove': {
        if (!this.editing) return;
        const {id} = this.editing;
        const original=this.cards.find(c=>c.id===id);
        if (!original) return;
        return this.ask('删除这条规则？',cardText(original),
          ()=>this.updateCard({op:'remove',id}),true);
      }
      case 'toggle': {
        const choice = this.suggestion?.changes[Number(arg)];
        if (!choice) return;
        choice.selected=!choice.selected;
        this.error='';
        return this.paint();
      }
      case 'sample':
        this.example = this.v2 ? examples[Number(arg||0)] : null;
        this.text = this.example?.text || sample;
        this.retry=null;
        this.error='';
        this.suggestion=null;
        this.revision++;
        return this.paint();
      case 'generate':
        this.a.root.querySelector('#ws-text:focus')?.blur();
        if (this.a.mpClient?.accountGame?.guest || !this.enabled || !this.remaining)
          return this.fail('暂时无法生成，可继续手动调整规则。');
        if (!this.text.trim() || count(this.text)>200) return this.fail('请输入 1 至 200 个可见字符。');
        return this.request('suggest',{text:this.text.trim(),rules:this.rules});
      case 'reject': this.suggestion = null; return this.paint(true);
      case 'apply': return this.applySuggestion();
      case 'less': case 'more':
        if (Object.hasOwn(FIELDS,arg))
          this.revise({...this.rules,[arg]:this.rules[arg]+(action==='less'?-1:1)*FIELDS[arg].step});
        return;
      case 'undo':
        if (this.undo) this.revise(this.undo.rules,{cards:this.undo.cards,undo:false});
        return;
      case 'reset':
        return this.ask('恢复标准值？','六项规则将恢复为神通模板，已保存的版本不变。',()=>this.revise(DEFAULT_RULES));
      case 'save':
        this.copy = false;
        if (!this.work && !this.name && this.example) this.name=this.example.name;
        return this.show('name');
      case 'submit': case 'submitInvite':
        this.afterSaveInvite = action==='submitInvite';
        return this.save();
      case 'copy':
        this.copy = true;
        this.name = '';
        return this.show('name');
      case 'reload':
        return this.replaceDraft(()=>{
          this.load(null);
          this.show('library');
          this.request('list');
        });
      case 'library': this.revision++; this.suggestion = null; return this.show('library');
      case 'refresh': return this.request('list');
      case 'history': this.target = item; return this.show('history');
      case 'new': case 'edit': case 'pick': case 'rename':
        if (item?.corrupt) return this.fail('此版本无法读取，请尝试恢复历史版本。');
        return this.replaceDraft(()=>{
          this.load(item||null);
          this.show(action==='pick'?'invite':action==='rename'?'name':'editor');
        });
      case 'delete':
        this.target = item;
        return this.ask('删除「'+item.name+'」？','该作品的所有版本和未保存改动都会删除，无法撤销。已锁定的邀请和对局仍有效。',()=>
          this.request('delete',{id:item.id,version:item.version}),true);
      case 'restore': {
        const work = this.target, v = work.versions[Number(arg)];
        if (v.corrupt) return this.fail('此版本无法读取，请换一个版本。');
        this.afterSaveInvite=false;
        return this.ask('恢复到 v'+v.version+'？','将另存为 v'+(work.version+1)+'，作品名称也会恢复。'+(this.unsaved?'当前未保存的草稿会丢失。':''),()=>
          this.request('save',{id:work.id,version:work.version,name:v.name,rules:v.rules,...(this.v2?{cards:v.cards||[]}:{})}));
      }
      case 'try': return this.request('play',{practice:'solo',rules:this.rules});
      case 'invite':
        if (!this.work || this.dirty) return this.fail('请先保存玩法再邀请好友。');
        return this.show('invite');
      case 'size': this.size = Number(arg); this.selected = []; return this.paint();
      case 'friend': {
        const selected = this.availableSelection();
        this.selected = selected.includes(arg) ? selected.filter(id=>id!==arg)
          : [...selected,arg].slice(0,this.size*2-1);
        return this.paint();
      }
      case 'send': {
        const others = this.availableSelection();
        if (!this.work || this.dirty || others.length!==this.size*2-1) return;
        return this.request('play',{id:this.work.id,version:this.work.version,size:this.size,others});
      }
    }
  }
}
