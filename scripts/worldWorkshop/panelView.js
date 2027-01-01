import { describeCard } from './rules.js';
import { examples } from './draft.js';

const emblem = `<svg width="46" height="46" viewBox="0 0 24 24" shape-rendering="crispEdges" aria-hidden="true">
 <path fill="#0c1930" d="M1 1h22v22H1z"/>
 <path fill="#193759" d="M4 9h16v11H4z"/><path fill="#2c5c77" d="M4 10h12v9H4z"/>
 <path fill="#219a86" d="M4 6h16v5h-4v2h-2v-2h-4v1H8v-2H4z"/>
 <path fill="#76edbe" d="M6 4h12v2h2v2H4V6h2z"/><path fill="#fff19f" d="M9 12h5v5H9z"/>
 <path fill="#ef9f30" d="M9 12h5v1H9zm1 2h3v3h-3zM1 4h3v1H1zm1-1h1v3H2zM19 1h1v2h-1zM21 15h2v1h-2z"/>
</svg>`;

const landscape = `<svg class="landscape" viewBox="0 0 160 38" shape-rendering="crispEdges" aria-hidden="true">
 <path fill="#0c1a33" d="M0 0h160v38H0z"/>
 <path fill="#ffe27d" d="M125 4h5v2h-3v6h4v-1h2v2h-2v1h-6v-2h-2V6h2zM15 6h1v1h-1zm58 0h2v2h-2zm69 3h1v1h-1z"/>
 <path fill="#648fc5" d="M26 10h1v1h-1zm21-6h1v1h-1zm61 5h1v1h-1zM60 18h2v1h-2zM7 15h2v2H7z"/>
 <path fill="#1c3859" d="M0 23h13v-5h12v4h12v-9h8v5h6v6h24v-4h9v3h9v-8h9v4h9v4h22v-5h16v5h11v12H0z"/>
 <path id="ww-fir" fill="#237060" d="M18 13h4v4h3v4h3v4h-3v2H15v-2h-3v-4h3v-4h3z"/>
 <use href="#ww-fir" x="15" y="5"/><use href="#ww-fir" x="121" y="-3"/><use href="#ww-fir" x="104" y="5"/>
 <path fill="#ad7348" d="M19 27h2v5h-2zm121-3h2v6h-2zM70 22h19v10H70z"/>
 <path fill="#54405d" d="M67 22h3v-3h3v-3h4v-3h5v3h4v3h3v3h3v2H67zM77 26h4v6h-4z"/>
 <path fill="#f4bc59" d="M72 26h3v3h-3zm12 0h3v3h-3zm-6-8h3v3h-3zM98 27h2v3h-2z"/>
 <path fill="#43bb92" d="M0 31h39v-2h19v3h50v-3h21v1h31v8H0z"/>
 <path fill="#17544e" d="M0 33h39v-2h19v3h50v-3h21v1h31v6H0z"/>
</svg>`;

const group = (name, title, options) => `<fieldset><legend>${title}</legend><div class="segments">
  ${Object.entries(options).map(([value,label]) => `<label><input type="radio" name="${name}" value="${value}"><span>${label}</span></label>`).join('')}
</div></fieldset>`;

const meter = (name, title, min, max, step, unit) =>
  `<label class="meter"><span>${title}</span><output for="ww-${name}"></output>
    <input id="ww-${name}" aria-label="${title}" type="range" name="${name}" min="${min}" max="${max}" step="${step}" data-unit="${unit}">
  </label>`;

// This shell contains only fixed labels and built-in examples. Dynamic content uses text nodes.
export const markup = `
 <header>
  ${emblem}
  <div class="brand">
    <h2 id="ww-title">AI 创造工坊 <span>主世界</span></h2>
    <p>规则仅对自己生效，编辑时仍可能受伤。</p>
  </div>
  <button data-act="stop" class="danger" hidden>停止运行</button>
  <button data-act="close" autofocus>返回<span class="wide">主世界　Esc</span></button>
 </header>
 <nav aria-label="工坊分区">
   <button data-act="prompt">输入与建议</button>
   <button data-act="draft">草稿</button>
   <button data-act="add">手调</button>
   <button data-act="works">本机作品</button>
 </nav>
 <div class="panes">
  <section data-page="prompt" aria-label="描述与建议">
   <div class="scroll">
    <div class="row">
      <h3><label for="ww-prompt">想怎样去冒险？</label></h3>
      <span class="tag" id="ww-quota"></span>
    </div>
    <div class="examples">${examples.map(({name}, i) => `<button data-act="sample" data-index="${i}">${i === 0 ? '★ ' : ''}${name}</button>`).join('')}</div>
    <div class="prompt-box">
      <textarea id="ww-prompt" rows="3" maxlength="2048" placeholder="每 10 秒加速 20% 持续 4 秒；入夜时夜视 20 秒。" spellcheck="false" autocomplete="off"></textarea>
      <span id="ww-count"></span>
    </div>
    <div class="row request">
      <p id="ww-help"></p>
      <button data-act="local">本地解析</button>
      <button data-act="generate" class="primary">生成 AI 建议</button>
    </div>
    <div class="row preview-head">
      <h4 id="ww-source">建议卡片</h4><span id="ww-picked"></span>
    </div>
    <p id="ww-feedback" role="status"></p>
    <div class="stack" id="ww-suggestions"></div>
   </div>
   <footer>
     <p id="ww-add-hint"></p>
     <button data-act="apply" class="gold">应用到草稿</button>
   </footer>
  </section>
  <section data-page="draft" aria-label="当前草稿">
   <div class="scroll">
    <div class="row">
     <h3>当前草稿 <span class="tag" id="ww-total"></span></h3>
     <button data-act="undo">撤销</button>
     <button data-act="works" class="wide">本机作品</button>
    </div>
    <p id="ww-name"></p>
    <div id="ww-empty">
      ${landscape}
      <h4>给冒险添一条规则</h4>
      <p>试试「轻身赶路」，或从一张手调卡开始。</p>
    </div>
    <div id="ww-cards" class="stack"></div>
    <div class="row actions">
      <button data-act="add">＋ 新增手调卡</button>
      <button data-act="works" id="ww-save-open">保存到本机</button>
    </div>
    <p class="note">同类效果只取最强值。进入竞技场或小游戏、死亡或断线时，所有效果都会停止。</p>
   </div>
   <footer class="activation">
    <p id="ww-state" role="status"></p>
    <button data-act="start" class="primary">▶ 在主世界启用</button>
   </footer>
  </section>
  <section data-page="add" hidden aria-label="手调规则卡">
   <div class="scroll">
    <div class="row"><h3 id="ww-tune-title"></h3><button data-act="draft">取消</button></div>
    <form id="ww-tuner">
     ${group('when', '触发时机', {every:'每隔',night:'入夜',dawn:'天亮',hurt:'受伤'})}
     ${meter('interval', '触发间隔', 5, 120, 5, '秒')}
     ${group('half', '生命条件', {no:'不限',yes:'生命不高于一半'})}
     ${group('effect', '效果', {speed:'加速',jump:'跳得更高',vision:'夜视'})}
     ${meter('percent', '提升幅度', 10, 50, 5, '%')}
     ${meter('duration', '持续时间', 1, 30, 1, '秒')}
    </form>
   </div>
   <footer>
    <p id="ww-check" role="status"></p>
    <button data-act="commit" class="gold">加入草稿</button>
   </footer>
  </section>
  <section data-page="works" hidden aria-label="本机作品">
   <div class="scroll">
    <div class="row"><h3>本机作品</h3><button data-act="draft">返回草稿</button></div>
    <p>仅保存在当前浏览器。重载只替换草稿，进入世界后需手动启用。</p>
    <div class="row">
      <input type="text" id="ww-work-name" aria-label="作品名称" placeholder="作品名称，最多 20 字" maxlength="256" autocomplete="off">
      <button data-act="save" class="primary">命名保存</button>
    </div>
    <p id="ww-work-message" role="status"></p>
    <div id="ww-works" class="stack"></div>
   </div>
   <footer hidden>
    <p id="ww-confirm-message"></p>
    <button data-act="cancel">取消</button>
    <button data-act="confirm" class="danger">确认</button>
   </footer>
  </section>
 </div>`;

const effects = { speed:'加速', jump:'跳高', vision:'夜视' };
export const effectLabel = card => effects[card.effect] + (card.percent ? ' +' + card.percent + '%' : '');

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function action(key, text, index, label) {
  const button = node('button', text);
  button.dataset.act = key;
  button.dataset.index = index;
  button.setAttribute('aria-label', label);
  return button;
}

export function cardNode(card, i, selected, preview) {
  const item = node(preview ? 'label' : 'article', '', 'card');
  const main = node('div', '', 'details');
  const title = node('strong', effectLabel(card));
  title.append(node('span', card.duration + ' 秒', 'duration'));
  main.append(title, node('p', describeCard(card)));
  const check = node('input');
  check.type = 'checkbox';
  check.dataset.index = i;
  check.dataset.act = preview ? 'pick' : 'toggle';
  check.checked = selected;
  check.setAttribute('aria-label', (preview ? '选择建议 ' : '选用规则 ') + (i + 1) + '，' + describeCard(card));
  if (preview) item.append(check, main);
  else {
    check.setAttribute('role', 'switch');
    const controls = node('div', '', 'actions');
    controls.append(action('edit', '手调', i, '手调规则 ' + (i + 1)), action('remove', '移除', i, '移除规则 ' + (i + 1)));
    main.append(controls);
    item.append(node('b', '#' + (i + 1)), main, check);
  }
  return item;
}

export function workNode(work, i) {
  const item = node('article', '', 'row work');
  const summary = node('div');
  summary.append(node('strong', work.name), node('p', work.cards.length + ' 张 · ' + work.cards.map(effectLabel).join('、')));
  item.append(summary, action('load','重载',i,'重载作品 ' + work.name), action('delete','删除',i,'删除作品 ' + work.name));
  return item;
}
