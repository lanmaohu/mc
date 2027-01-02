import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createServer } from 'vite';
import { createStudio } from '../scripts/worldWorkshop/studioSession.js';
import { fillTuner, readTuner, tunerMarkup } from '../scripts/worldWorkshop/panelTune.js';
import { getPlayCards } from '../scripts/worldWorkshop/playOptions.js';

function installGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,name,original);
    else delete globalThis[name];
  });
}

// A small DOM for the panel's actual markup, delegated events and focus handling.
function installDom(t) {
  const document = {activeElement:null};
  const dataKey = name => name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());

  class Element {
    constructor(tag) {
      this.tag = tag.toLowerCase();
      this.tagName = this.tag.toUpperCase();
      this.ownerDocument = document;
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.attributes = new Map();
      this.listeners = new Map();
      this.className = '';
      this.id = '';
      this.name = '';
      this.value = '';
      this._text = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.scrollTop = 0;
      this.clientHeight = 500;
      this.offsetHeight = 100;
      this.style = {
        setProperty(key,value) { this[key]=value; },
        removeProperty(key) { delete this[key]; },
      };
      const classes = () => this.className.split(/\s+/).filter(Boolean);
      this.classList = {
        contains:name=>classes().includes(name),
        add:(...names)=>{ this.className=[...new Set([...classes(),...names])].join(' '); },
        remove:(...names)=>{ this.className=classes().filter(name=>!names.includes(name)).join(' '); },
        toggle:(name,force)=>{
          const enabled = force === undefined ? !this.classList.contains(name) : !!force;
          if (enabled) this.classList.add(name);
          else this.classList.remove(name);
          return enabled;
        },
      };
    }

    get isConnected() {
      return this === document.body || !!this.parentElement?.isConnected;
    }

    get offsetWidth() {
      return this.isConnected && !this.closest('[hidden]') ? 100 : 0;
    }

    get childElementCount() {
      return this.children.length;
    }

    get options() {
      return this.children.filter(child=>child.tag==='option');
    }

    get textContent() {
      return this._text + this.children.map(child=>child.textContent).join('');
    }

    set textContent(value) {
      this.replaceChildren();
      this._text = String(value ?? '');
    }

    set innerHTML(html) {
      this.replaceChildren();
      const stack = [this];
      const tokens = String(html).match(/<\/?[\w:-]+[^>]*>|[^<]+/g) || [];
      for (const token of tokens) {
        if (!token.startsWith('<')) {
          stack.at(-1)._text += token.trim();
          continue;
        }
        if (token.startsWith('</')) {
          if (stack.length > 1) stack.pop();
          continue;
        }
        const match = token.match(/^<([\w:-]+)([^>]*)>/);
        if (!match) continue;
        const [,tag,attrs] = match;
        const element = new Element(tag);
        for (const attribute of attrs.matchAll(/([\w:-]+)(?:="([^"]*)"|='([^']*)'|=([^\s>]+))?/g)) {
          element.setAttribute(attribute[1],attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
        }
        stack.at(-1).append(element);
        if (!/\/>$/.test(token) && !['input','br','hr','img','meta','link'].includes(element.tag))
          stack.push(element);
      }
      if (this.tag === 'select' && this.options.length) this.value = this.options[0].value;
      if (this.tag === 'form') {
        const elements = Object.create(null);
        for (const el of this.querySelectorAll('[name]')) elements[el.name] = el;
        elements.namedItem = name => elements[name] ?? null;
        this.elements = elements;
      }
    }

    setAttribute(name,value) {
      const text = String(value);
      this.attributes.set(name,text);
      if (name.startsWith('data-')) this.dataset[dataKey(name)] = text;
      else if (name === 'class') this.className = text;
      else if (name === 'hidden' || name === 'disabled' || name === 'open') this[name] = true;
      else if (['id','name','value','type','title'].includes(name)) this[name] = text;
    }

    getAttribute(name) {
      if (name.startsWith('data-')) return this.dataset[dataKey(name)] ?? null;
      if (name === 'class') return this.className;
      if (name === 'hidden' || name === 'disabled' || name === 'open') return this[name] ? '' : null;
      if (name === 'id' || name === 'name') return this[name] || null;
      return this.attributes.get(name) ?? null;
    }

    removeAttribute(name) {
      this.attributes.delete(name);
      if (name.startsWith('data-')) delete this.dataset[dataKey(name)];
      else if (name === 'hidden' || name === 'disabled' || name === 'open') this[name] = false;
    }

    append(...children) {
      for (const child of children) {
        if (typeof child === 'string') {
          this._text += child;
          continue;
        }
        child.parentElement = this;
        this.children.push(child);
      }
    }

    replaceChildren(...children) {
      for (const child of this.children) child.parentElement = null;
      this.children = [];
      this._text = '';
      this.append(...children);
    }

    add(child) {
      this.append(child);
    }

    remove() {
      if (!this.parentElement) return;
      const siblings = this.parentElement.children;
      const index = siblings.indexOf(this);
      if (index >= 0) siblings.splice(index,1);
      this.parentElement = null;
    }

    contains(element) {
      return element === this || this.children.some(child=>child.contains(element));
    }

    matches(selector) {
      return selector.split(',').some(part=>{
        const simple = part.trim();
        if (simple === '*') return true;
        if (simple.startsWith('#')) return this.id === simple.slice(1);
        if (simple.startsWith('.')) return this.classList.contains(simple.slice(1));
        const tag = simple.match(/^[\w-]+/);
        if (tag && tag[0].toLowerCase() !== this.tag) return false;
        const attrs = [...simple.matchAll(/\[([\w-]+)(?:=["']?([^\]"']+)["']?)?\]/g)];
        if (!tag && !attrs.length) return false;
        return attrs.every(([,name,value])=>{
          const actual = this.getAttribute(name);
          return value === undefined ? actual !== null : String(actual) === value;
        });
      });
    }

    closest(selector) {
      for (let element=this; element; element=element.parentElement)
        if (element.matches(selector)) return element;
      return null;
    }

    querySelectorAll(selector) {
      const result = [];
      const visit = element => {
        for (const child of element.children) {
          if (child.matches(selector)) result.push(child);
          visit(child);
        }
      };
      if (selector === '[data-rule] select') {
        return this.querySelectorAll('[data-rule]').flatMap(field=>field.querySelectorAll('select'));
      }
      if (selector === '[data-invention] label > *') {
        return this.querySelectorAll('[data-invention]').flatMap(field=>
          field.querySelectorAll('label').flatMap(label=>label.children));
      }
      visit(this);
      return result;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }

    addEventListener(type,listener,options) {
      const listeners = this.listeners.get(type) ?? [];
      const capture = options === true || !!options?.capture;
      const entry = {listener,capture};
      listeners.push(entry);
      this.listeners.set(type,listeners);
      options?.signal?.addEventListener('abort',()=>{
        const index = listeners.indexOf(entry);
        if (index >= 0) listeners.splice(index,1);
      },{once:true});
    }

    emit(type,init={}) {
      const event = {
        type,target:this,defaultPrevented:false,stopped:false,
        preventDefault(){ this.defaultPrevented=true; },
        stopPropagation(){ this.stopped=true; },
        ...init,
      };
      const path = [];
      for (let node=this; node; node=node.parentElement) path.push(node);
      const invoke = (node,capture) => {
        event.currentTarget = node;
        for (const entry of node.listeners.get(type) ?? [])
          if (entry.capture === capture) entry.listener.call(node,event);
      };
      for (const node of [...path].reverse()) {
        invoke(node,true);
        if (event.stopped) return event;
      }
      for (const node of path) {
        invoke(node,false);
        if (event.stopped) break;
      }
      return event;
    }

    click() {
      if (this.disabled || this.closest('[hidden]')) return;
      this.focus();
      this.emit('click');
    }

    focus() {
      if (!this.disabled) document.activeElement = this;
    }

    blur() {
      if (document.activeElement === this) document.activeElement = document.body;
    }

    select() {
      this.setSelectionRange(0,this.value.length);
    }

    setSelectionRange(start,end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    }

    showModal() {
      this.open = true;
    }

    close() {
      this.open = false;
    }

    scrollIntoView(options) {
      this.lastScroll = options;
    }
  }

  document.body = new Element('body');
  document.activeElement = document.body;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_,tag) => new Element(tag);
  document.querySelector = selector => document.body.querySelector(selector);
  document.querySelectorAll = selector => document.body.querySelectorAll(selector);
  document.getElementById = id => document.querySelector('#'+id);

  class Option extends Element {
    constructor(text,value) {
      super('option');
      this.textContent = text;
      this.value = String(value);
    }
  }

  const visualViewport = Object.assign(new EventTarget(),{height:720,offsetTop:0});
  installGlobal(t,'document',document);
  installGlobal(t,'Option',Option);
  installGlobal(t,'matchMedia',query=>({matches:query==='(pointer: fine)'}));
  installGlobal(t,'requestAnimationFrame',callback=>{ callback(0); return 1; });
  installGlobal(t,'visualViewport',visualViewport);
  return {document,visualViewport};
}

// Vite loads the panel's CSS imports. The sibling HUD is isolated at its public
// boundary; draft loading, selection, input and play planning use real modules.
async function panelFixture(t) {
  const vite = await createServer({
    configFile:false,
    optimizeDeps:{disabled:true},
    server:{middlewareMode:true,hmr:{server:new EventEmitter()},watch:null},
    plugins:[{
      name:'world-workshop-ux-test-boundaries',
      enforce:'pre',
      load(id) {
        if (id.endsWith('/worldWorkshop/panelStatus.js')) {
          return `
            export function createStatus({button}) {
              return {
                running:false,
                room:{},
                update(state) {
                  this.running = !!state.running;
                  button('status').hidden = !this.running;
                },
                roomState(next) { this.room = next || {}; },
                reset() { this.running = false; this.room = {}; },
                inspect() {},
                vote() {},
                stopShared() {},
              };
            }
          `;
        }
        if (id.endsWith('/worldWorkshop/studioSession.js')) {
          return `
            export const binding = {};
            export function createStudio(...args) {
              return binding.create(...args);
            }
          `;
        }
        return null;
      },
    }],
  });
  t.after(()=>vite.close());

  const {binding} = await vite.ssrLoadModule('/scripts/worldWorkshop/studioSession.js');
  let studio, refresh;
  let busy = false;
  binding.create = (options,render) => {
    studio = createStudio(options,render);
    refresh = render;
    return {
      ...studio,
      view() {
        const view = studio.view();
        return busy ? {...view,busy:true} : view;
      },
    };
  };
  const {createWorldPanel} = await vite.ssrLoadModule('/scripts/worldWorkshop/panel.js');
  const {document,visualViewport} = installDom(t);
  let mode = 'solo';
  const onClose = t.mock.fn();
  const onStart = t.mock.fn(()=>true);
  const panel = createWorldPanel({
    scope:()=>'local',
    online:()=>false,
    mode:()=>mode,
    send:()=>false,
    onStart,onClose,
    onStop:()=>{},
    onInspect:()=>{},
    onVote:()=>{},
    onStopShared:()=>{},
    onDrink:()=>{},
  });
  const dialog = document.getElementById('world-workshop');
  const field = name => dialog.querySelector('#ww-'+name);
  const button = name => dialog.querySelector('[data-act="'+name+'"]');
  const type = text => {
    const prompt = field('prompt');
    prompt.focus();
    prompt.value = text;
    prompt.emit('input');
  };
  panel.open({running:false});
  return {
    panel,dialog,document,visualViewport,field,button,type,onClose,onStart,
    view:()=>studio.view(),
    setBusy(value) {
      busy = value;
      refresh();
    },
    setMode(value) {
      mode = value;
      panel.update({running:false});
    },
  };
}

function assertGuide(field, expected) {
  const guide = field('guide');
  assert.equal(guide.dataset.step,expected);
  const steps = [...guide.querySelectorAll('[data-guide-step]')];
  assert.deepEqual(steps.map(el=>el.dataset.guideStep),['compose','review','running']);
  for (const el of steps) {
    assert.equal(el.getAttribute('aria-current'),el.dataset.guideStep === expected ? 'step' : null);
  }
}

test('UX-1/3 blank guide, manual focus restoration and demo loading preserve the single composer',async t=>{
  const fixture = await panelFixture(t);
  const {panel,dialog,document,field,button,type,view,onClose,onStart} = fixture;
  try {
    const prompt = field('prompt');
    const manual = button('manual');
    const demo = button('try-demo');
    assert.equal(dialog.open,true);
    assert.equal(dialog.dataset.active,'false');
    assertGuide(field,'compose');
    assert.equal(field('current').hidden,true);
    assert.equal(field('featured-wrap').hidden,false);
    assert.equal(field('manual').hidden,true);
    assert.equal(field('manual').contains(demo),true);
    assert.equal(demo.hidden,false);
    assert.equal(demo.disabled,false);
    assert.equal(manual.disabled,false);
    assert.equal(manual.getAttribute('aria-expanded'),'false');
    assert.equal(field('compose-title').textContent,'② 或者自己写一句新规则');
    assert.equal(button('generate').textContent,'免费生成规则');
    assert.equal(button('local').hidden,true);
    assert.equal(button('add').disabled,false);

    // An existing game is the current step only when no draft is open.
    panel.update({running:true});
    assert.equal(dialog.dataset.active,'false');
    assert.equal(field('current').hidden,true);
    assertGuide(field,'running');
    panel.update({running:false});
    assertGuide(field,'compose');

    type('天黑时夜视 20 秒。');
    manual.click();
    assert.equal(dialog.dataset.slot,'manual');
    assert.equal(field('slots').hidden,false);
    assert.equal(field('manual').hidden,false);
    assert.equal(manual.getAttribute('aria-expanded'),'true');
    assert.equal(prompt.value,'天黑时夜视 20 秒。');
    assert.equal(view().input,prompt.value);
    assert.equal(field('prompt'),prompt);
    assert.equal(view().snapshot.cards.length,0);

    manual.click();
    assert.equal(dialog.dataset.slot,'');
    assert.equal(field('manual').hidden,true);
    assert.equal(field('slots').hidden,true);
    assert.equal(manual.getAttribute('aria-expanded'),'false');
    assert.equal(document.activeElement,manual);
    assert.equal(prompt.value,'天黑时夜视 20 秒。');

    manual.click();
    demo.focus();
    const cancel = dialog.emit('cancel');
    assert.equal(cancel.defaultPrevented,true);
    assert.equal(field('manual').hidden,true);
    assert.equal(document.activeElement,manual);
    assert.equal(onClose.mock.callCount(),0);
    assert.equal(prompt.value,'天黑时夜视 20 秒。');

    manual.click();
    button('dismiss').click();
    assert.equal(field('manual').hidden,true);
    assert.equal(document.activeElement,manual);
    assert.equal(view().input,'天黑时夜视 20 秒。');

    // Loading a demo must still protect unsaved text.
    manual.click();
    demo.click();
    assert.equal(field('manual').hidden,true);
    assert.equal(field('confirm').hidden,false);
    assert.equal(manual.disabled,true);
    assert.equal(button('add').disabled,true);
    assert.equal(view().input,'天黑时夜视 20 秒。');
    assert.equal(view().snapshot.cards.length,0);
    assert.equal(document.activeElement,button('cancel'));
    button('cancel').click();
    assert.equal(manual.disabled,false);
    assert.equal(field('confirm').hidden,true);
    assert.equal(document.activeElement,manual);
    assert.equal(prompt.value,'天黑时夜视 20 秒。');

    type('');
    manual.click();
    demo.click();
    assert.equal(field('manual').hidden,true);
    assert.equal(field('slots').hidden,true);
    assert.equal(manual.getAttribute('aria-expanded'),'false');
    assert.equal(dialog.dataset.active,'true');
    assert.equal(field('current').hidden,false);
    assert.equal(field('featured-wrap').hidden,true);
    assert.equal(field('name').textContent,'超级跑酷');
    assert.equal(view().snapshot.name,'超级跑酷');
    assert.deepEqual(view().snapshot.cards,getPlayCards('jump'));
    assert.equal(field('cards').children.length,2);
    assertGuide(field,'review');
    assert.equal(demo.hidden,true);
    assert.equal(demo.disabled,true);
    assert.equal(field('draft-tag').textContent,'草稿 · 点「开始玩」生效');
    assert.equal(field('draft-tag').className,'tag gold');
    assert.equal(button('start').textContent,'开始玩（立即生效）');
    assert.equal(button('start').disabled,false);
    assert.equal(field('compose-title').textContent,'添加一条新规则');
    assert.equal(button('generate').textContent,'免费加这条');
    assert.equal(onStart.mock.callCount(),0);
    assert.equal(field('prompt'),prompt);

    type('天亮时夜视 10 秒。');
    const before = structuredClone(view().snapshot);
    const rows = [...field('cards').children];
    manual.click();
    assert.equal(field('manual').hidden,false);
    assert.equal(demo.hidden,true);
    assert.equal(demo.disabled,true);
    assert.equal(prompt.value,'天亮时夜视 10 秒。');
    assert.equal(view().input,prompt.value);
    assert.deepEqual(view().snapshot,before);
    assert.equal(field('cards').children[0],rows[0]);
    assert.equal(field('cards').children[1],rows[1]);
    button('dismiss').click();
    assert.equal(document.activeElement,manual);
    assert.equal(field('prompt'),prompt);
    assert.equal(prompt.value,'天亮时夜视 10 秒。');
    assert.deepEqual(view().snapshot,before);

    button('new').click();
    assert.equal(field('confirm').hidden,false);
    assert.equal(manual.disabled,true);
    assert.equal(button('add').disabled,true);
    manual.click();
    assert.equal(dialog.dataset.slot,'confirm');
    button('cancel').click();
    assert.equal(manual.disabled,false);
    assert.equal(document.activeElement,button('new'));
    assert.deepEqual(view().snapshot,before);

    panel.update({running:true});
    assertGuide(field,'review');
    assert.equal(field('draft-tag').textContent,'草稿 · 另有玩法生效中');
    assert.equal(field('draft-tag').className,'tag gold');
    assert.equal(button('start').textContent,'替换并开始玩');
    assert.equal(prompt.value,'天亮时夜视 10 秒。');
    panel.update({running:false});
    assertGuide(field,'review');
    assert.equal(field('draft-tag').textContent,'草稿 · 点「开始玩」生效');
    assert.equal(field('draft-tag').className,'tag gold');
    assert.equal(button('start').textContent,'开始玩（立即生效）');
    assert.equal(onStart.mock.callCount(),0);
  } finally {
    panel.close();
  }
  assert.equal(dialog.open,false);
});

test('UX-3 independent slots restore their explicit invoker and nested confirmations preserve it',async t=>{
  const {panel,dialog,document,field,button,type,onClose} = await panelFixture(t);
  try {
    const manual = button('manual');
    const quick = button('quick');
    const works = button('works');
    const more = button('more');

    field('body').scrollTop = 180;
    dialog.querySelector('[data-play=jump]').click();
    assert.equal(dialog.dataset.active,'true');
    assert.equal(field('body').scrollTop,0);

    manual.click();
    assert.equal(dialog.dataset.slot,'manual');
    assert.equal(document.activeElement,manual);

    // Simulate a pointer tap that dispatches click without focusing the button.
    quick.emit('click');
    assert.equal(dialog.dataset.slot,'quick');
    assert.equal(field('manual').hidden,true);
    assert.equal(field('quick').hidden,false);
    button('dismiss').focus();
    const cancel = dialog.emit('cancel');
    assert.equal(cancel.defaultPrevented,true);
    assert.equal(dialog.dataset.slot,'');
    assert.equal(document.activeElement,quick);
    assert.equal(onClose.mock.callCount(),0);

    manual.click();
    works.emit('click');
    assert.equal(dialog.dataset.slot,'tools');
    button('dismiss').click();
    assert.equal(document.activeElement,works);

    more.click();
    assert.equal(dialog.dataset.slot,'examples');
    works.emit('click');
    assert.equal(dialog.dataset.slot,'tools');
    dialog.emit('cancel');
    assert.equal(document.activeElement,works);

    // Switching tools within the same slot must refresh the return target.
    button('add').click();
    assert.equal(dialog.dataset.slot,'tools');
    works.emit('click');
    assert.equal(works.getAttribute('aria-expanded'),'true');
    dialog.emit('cancel');
    assert.equal(dialog.dataset.slot,'');
    assert.equal(document.activeElement,works);

    panel.update({running:true});
    button('status').click();
    assert.equal(dialog.dataset.slot,'status');
    manual.emit('click');
    assert.equal(dialog.dataset.slot,'manual');
    dialog.emit('cancel');
    assert.equal(document.activeElement,manual);

    // A confirmation entered from the quick section must not replace its
    // return target with the new button or either confirmation control.
    type('天亮时夜视 10 秒。');
    manual.click();
    quick.emit('click');
    assert.equal(dialog.dataset.slot,'quick');
    button('new').click();
    assert.equal(dialog.dataset.slot,'confirm');
    assert.equal(document.activeElement,button('cancel'));
    assert.equal(quick.disabled,true);
    dialog.emit('cancel');
    assert.equal(dialog.dataset.slot,'');
    assert.equal(quick.disabled,false);
    assert.equal(document.activeElement,quick);
    assert.equal(field('prompt').value,'天亮时夜视 10 秒。');
    assert.equal(onClose.mock.callCount(),0);

    // A standalone confirmation should instead restore its own invoker.
    button('start').emit('click');
    assert.equal(dialog.dataset.slot,'confirm');
    assert.equal(document.activeElement,button('cancel'));
    button('cancel').click();
    assert.equal(document.activeElement,button('start'));
  } finally {
    panel.close();
  }
});

test('UX-3 a directly dispatched demo click cannot replace or prompt to replace an active draft',async t=>{
  const {panel,dialog,field,button,type,view,onStart} = await panelFixture(t);
  try {
    dialog.querySelector('[data-play=mine]').click();
    assert.deepEqual(view().snapshot.cards,getPlayCards('mine'));
    type('天亮时夜视 10 秒。');
    const before = structuredClone(view().snapshot);
    const revision = view().revision;
    const demo = button('try-demo');
    button('manual').click();
    assert.equal(dialog.dataset.slot,'manual');
    assert.equal(demo.hidden,true);
    assert.equal(demo.disabled,true);

    demo.emit('click');
    assert.equal(dialog.dataset.slot,'manual');
    assert.equal(field('confirm').hidden,true);
    assert.deepEqual(view().snapshot,before);
    assert.equal(view().revision,revision);

    // Exercise the action guard independently of hidden/disabled DOM checks.
    demo.hidden = false;
    demo.disabled = false;
    demo.emit('click');
    assert.equal(dialog.dataset.slot,'manual');
    assert.equal(field('confirm').hidden,true);
    assert.deepEqual(view().snapshot,before);
    assert.equal(view().revision,revision);
    assert.equal(view().input,'天亮时夜视 10 秒。');
    assert.equal(field('prompt').value,'天亮时夜视 10 秒。');
    assert.equal(onStart.mock.callCount(),0);

    button('dismiss').click();
    assert.equal(demo.hidden,true);
    assert.equal(demo.disabled,true);
  } finally {
    panel.close();
  }
});

test('UX-1/2 mode hints refresh, busy and tool locks are distinct, and short screens reveal submit controls',async t=>{
  const fixture = await panelFixture(t);
  const {panel,dialog,field,button,type,view,setMode,setBusy,visualViewport} = fixture;
  try {
    const hints = {
      solo:'单机：全部玩法立即生效',
      freeplay:'自由试玩：个人增益立即生效，共享/自创需 20 秒全房投票',
      survival:'生存房：仅部分个人规则可用，自创物件仅预览保存',
    };
    for (const [mode,hint] of Object.entries(hints)) {
      setMode(mode);
      assert.equal(field('mode-hint').textContent,hint);
      assertGuide(field,'compose');
    }
    setMode('solo');
    type('天黑时夜视 20 秒。');
    setBusy(true);
    assert.equal(button('manual').disabled,true);
    assert.equal(button('try-demo').disabled,true);
    assert.equal(button('add').disabled,true);
    assert.equal(button('works').disabled,true);
    assert.equal(button('generate').disabled,true);
    assert.equal(button('generate').textContent,'处理中…');
    button('manual').click();
    assert.equal(field('manual').hidden,true);
    setBusy(false);
    assert.equal(button('manual').disabled,false);
    assert.equal(button('try-demo').disabled,false);
    assert.equal(button('add').disabled,false);
    assert.equal(button('generate').disabled,false);

    button('works').click();
    assert.equal(dialog.dataset.slot,'tools');
    assert.equal(button('manual').disabled,false);
    assert.equal(button('add').disabled,true);
    button('manual').click();
    assert.equal(dialog.dataset.slot,'manual');
    assert.equal(field('tools').hidden,true);
    assert.equal(field('manual').hidden,false);
    assert.equal(field('prompt').value,'天黑时夜视 20 秒。');
    assert.equal(view().input,'天黑时夜视 20 秒。');
    button('dismiss').click();

    const prompt = field('prompt');
    prompt.focus();
    visualViewport.height = 330;
    visualViewport.offsetTop = 12;
    visualViewport.dispatchEvent(new Event('resize'));
    assert.equal(dialog.classList.contains('short'),true);
    assert.equal(dialog.style['--view-h'],'330px');
    assert.equal(dialog.style['--view-y'],'12px');
    assert.deepEqual(field('prompt-controls').lastScroll,{block:'nearest',inline:'nearest'});
    assert.equal(field('prompt-controls').contains(prompt),true);
    assert.equal(field('prompt-controls').contains(button('generate')),true);
    assert.equal(field('prompt-controls').contains(button('add')),true);
    assert.equal(prompt.value,'天黑时夜视 20 秒。');

    // Clicking submit moves focus off the prompt, but a short viewport must
    // still keep the composer visible when the first draft is rendered.
    field('body').scrollTop = 180;
    field('prompt-controls').lastScroll = null;
    button('generate').click();
    assert.equal(field('body').scrollTop,180);
    assert.deepEqual(field('prompt-controls').lastScroll,{block:'nearest',inline:'nearest'});
    assertGuide(field,'review');
    assert.equal(field('current').hidden,false);
    assert.equal(field('featured-wrap').hidden,true);
    assert.equal(field('prompt'),prompt);
    assert.equal(view().snapshot.cards.length,1);

    visualViewport.height = 720;
    visualViewport.dispatchEvent(new Event('resize'));
    assert.equal(dialog.classList.contains('short'),false);

    const toggle = field('cards').querySelector('[data-act=toggle]');
    toggle.checked = false;
    toggle.emit('change');
    assert.equal(button('start').disabled,true);
    assert.equal(button('start').textContent,'开始玩');
  } finally {
    panel.close();
  }
});

test('UX-2 keyboard submission preserves the focused composer when a draft becomes active',async t=>{
  const {panel,dialog,document,field,type,view} = await panelFixture(t);
  try {
    const prompt = field('prompt');
    const controls = field('prompt-controls');
    const body = field('body');
    assert.equal(dialog.classList.contains('short'),false);
    type('天黑时夜视 20 秒。');
    assert.equal(document.activeElement,prompt);
    body.scrollTop = 145;
    controls.lastScroll = null;

    const submit = prompt.emit('keydown',{key:'Enter'});
    assert.equal(submit.defaultPrevented,true);
    assert.equal(view().snapshot.cards.length,1);
    assert.equal(dialog.dataset.active,'true');
    assertGuide(field,'review');
    assert.equal(document.activeElement,prompt);
    assert.equal(body.scrollTop,145);
    assert.deepEqual(controls.lastScroll,{block:'nearest',inline:'nearest'});
  } finally {
    panel.close();
  }
});

test('UX-2 loading a featured draft in a short viewport keeps the composer in view',async t=>{
  const {panel,dialog,document,field,visualViewport,view} = await panelFixture(t);
  try {
    visualViewport.height = 330;
    visualViewport.dispatchEvent(new Event('resize'));
    assert.equal(dialog.classList.contains('short'),true);

    const body = field('body');
    const controls = field('prompt-controls');
    body.scrollTop = 120;
    controls.lastScroll = null;
    dialog.querySelector('[data-play=jump]').click();

    assert.deepEqual(view().snapshot.cards,getPlayCards('jump'));
    assertGuide(field,'review');
    assert.equal(document.activeElement,field('prompt'));
    assert.equal(body.scrollTop,120);
    assert.deepEqual(controls.lastScroll,{block:'nearest',inline:'nearest'});
  } finally {
    panel.close();
  }
});

test('UX-2 category help follows every manual tuner category and is optional in simple mocks',t=>{
  const {document} = installDom(t);
  const form = document.createElement('form');
  form.innerHTML = tunerMarkup;
  const tip = form.querySelector('#ww-category-tip');
  assert.ok(tip);
  assert.equal(tip.className,'hint');
  assert.ok(tunerMarkup.indexOf('id="ww-category-tip"') > tunerMarkup.indexOf('class="category"'));
  assert.ok(tunerMarkup.indexOf('id="ww-category-tip"') < tunerMarkup.indexOf('<fieldset data-invention'));

  fillTuner(form);
  const tips = {
    rule:'普通规则：满足时机自动触发（如放方块加速、天黑夜视、打怪回血）。',
    block:'新方块：放指定方块就会变出带特效的机关（靠近的人都会触发）。',
    potion:'新药水：开始后点屏幕药瓶或按 F7 饮用，只对自己生效。',
    combo:'组合玩法：同时触发 1–3 种效果，还可以搭配「喝工坊药水」。',
  };
  for (const [kind,text] of Object.entries(tips)) {
    form.elements.category.value = kind;
    const rule = readTuner(form,'solo');
    assert.equal(tip.textContent,text);
    assert.equal(rule.effect.kind,kind === 'rule' ? 'speed' : kind);
    for (const field of form.querySelectorAll('[data-rule]'))
      assert.equal(field.hidden,kind !== 'rule');
    for (const field of form.querySelectorAll('[data-invention]'))
      assert.equal(field.hidden,kind === 'rule');
    if (kind === 'block') {
      assert.equal(form.querySelector('#ww-invention-tip').textContent,
        '放下所选方块，上方留空一格。进入范围的人都会触发效果。');
    }
    if (kind === 'potion') assert.match(form.querySelector('#ww-invention-tip').textContent,/F7/);
  }

  for (const label of ['用哪种方块生成它','生效方式','常开','循环生效','生效几秒','休息几秒'])
    assert.ok(tunerMarkup.includes(label),label);
  assert.doesNotMatch(tunerMarkup,/放什么作为底座|激活方式|循环激活|激活几秒|休眠几秒/);

  form.elements.category.value = 'rule';
  const query = form.querySelector.bind(form);
  form.querySelector = selector => selector === '#ww-category-tip' ? null : query(selector);
  assert.doesNotThrow(()=>readTuner(form,'solo'));
  form.querySelector = selector => selector === '#ww-category-tip' ? {} : query(selector);
  assert.doesNotThrow(()=>readTuner(form,'solo'));
});

test('UX-5 CSS protects the composer and provides readable responsive guide and cover states',()=>{
  const css = readFileSync(new URL('../scripts/worldWorkshop/panel.css',import.meta.url),'utf8');
  assert.match(css,/#world-workshop\.short #ww-guide\s*\{\s*display:\s*none;/);
  for (const step of ['compose','review','running'])
    assert.ok(css.includes('#ww-guide[data-step='+step+']'),step);
  for (const selector of ['#ww-featured-wrap','.card-summary','.short-summary','#ww-draft-tag',
    '#ww-compose-title','#ww-compose-hint','.rules-hint','#ww-manual','.manual-grid','.mcard kbd'])
    assert.ok(css.includes(selector),selector);
  const narrow = css.split('@media (max-width: 600px)')[1];
  assert.ok(narrow);
  assert.match(narrow,/\.short-summary\s*\{\s*display:\s*block;/);
  assert.match(narrow,/\.card-summary\s*\{\s*display:\s*none;/);
  const compact = css.split('@media (max-width: 400px)')[1];
  assert.match(compact,/h2::before\s*\{\s*display:\s*none;/);
  const smallest = css.split('@media (max-width: 365px)')[1];
  assert.match(smallest,/header:has\(\[data-act=status\]:not\(\[hidden\]\)\) #ww-mode\s*\{\s*display:\s*none;/);
  assert.match(css,/header button\s*\{[^}]*white-space:\s*nowrap;/);
});
