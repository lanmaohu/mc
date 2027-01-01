import { chatLength } from '../chatRules.js';
import { createRemixBinding } from './panelRemix.js';
import { previewName } from './panelView.js';

// One composer, one editable copy. Generation and conversation can both update
// the shared quota, so render only once after the whole reply has been applied.
export function createStudio(transport, repaint = () => {}) {
  let depth = 0;
  let generation = null;
  const paint = () => { if (!depth) repaint(); };
  const binding = createRemixBinding(transport, paint, paint);
  const { proposals, session } = binding;

  function action(operation) {
    return (...args) => {
      depth++;
      try { return operation(...args); }
      finally { depth--; paint(); }
    };
  }

  function discardProposal() {
    generation = null;
    proposals.clear();
  }

  function load(snapshot) {
    if (!session.open(snapshot, { allowEmpty: true })) return false;
    discardProposal();
    return true;
  }

  function open() {
    close();
    if (!session.current) load({ cards: [] });
    binding.enter();
  }

  function close() {
    generation = null;
    binding.close();
  }

  function view() {
    const state = session.view();
    if (proposals.owner && proposals.owner !== transport.scope()) close();
    const { rows, selected, name, dirty, canUndo, canRetry, question, choices, input, changes, history } = state;
    const active = proposals.owner === transport.scope() && state.active;
    const connected = active && transport.online() && proposals.enabled;
    const busy = state.busy || (active && proposals.pending?.action === 'suggest');
    return {
      snapshot: { name: rows.length ? name : '', cards: rows.map(row => row.card), selected },
      revision: session.version, dirty, canUndo, busy, canRetry, question, choices, input, changes, history,
      canGenerate: active && proposals.available, canRevise: active && state.available,
      remaining: connected ? proposals.remaining : null,
      message: (active && proposals.message) || state.message,
    };
  }

  function setInput(text) {
    if (typeof text !== 'string' || session.input === text) return;
    session.setInput(text);
    proposals.message = session.message = '';
  }

  function consume() {
    if (!generation || !proposals.preview || !session.syncScope()) return false;
    const { text, append } = generation;
    const { cards } = proposals.preview;
    generation = proposals.preview = null;
    const input = session.input;
    if (!append && session.original.rows.length) session.open({ cards: [] }, { allowEmpty: true });
    if (session.editCards(-1, cards, previewName(cards, text.trim()) || '我的新玩法')) {
      session.setInput(input === text ? '' : input);
      return true;
    }
    proposals.message = '';
    return false;
  }

  function generate(local = false, append = false) {
    if (!session.syncScope() || session.pending || (!local && proposals.pending?.action === 'suggest')) return false;
    const text = session.input;
    discardProposal();
    session.message = '';
    const length = chatLength(text);
    if (!length || length > 200) {
      session.message = '请填写 1 至 200 字的描述。';
      return false;
    }
    const cards = append ? session.current.rows.map(row => row.card) : [];
    if (cards.length >= 5) {
      session.message = '每件作品最多 5 条规则。';
      return false;
    }
    if (!local && !proposals.available) return false;
    generation = { text, append };
    if (local) {
      proposals.local(text);
      return consume();
    }
    proposals.generate(text, cards);
    return proposals.pending?.action === 'suggest';
  }

  const applyReply = action(msg => {
    binding.receive(msg);
    consume();
  });

  function receive(msg) {
    if (proposals.matches(msg) || (msg?.type === 'world_workshop' && msg.action === 'revise' &&
        msg.sessionId === session.sessionId && msg.baseRevision === session.revision)) applyReply(msg);
  }

  function change(operation) {
    return action((...args) => {
      discardProposal();
      return operation(...args);
    });
  }

  return {
    view, setInput, open: action(open), close: action(close),
    clear: action(() => { close(); session.clear(); }),
    load: action(load), reset: action(() => load({ cards: [] })),
    saved: action(name => session.markSaved(name)),
    receive, generate: action(generate),
    revise: action(() => {
      if (proposals.pending?.action === 'suggest') return false;
      discardProposal();
      return session.submit();
    }),
    edit: change((index, card) => session.editCards(index, card === null ? [] : [card])),
    toggle: change(index => session.toggle(index)), choose: change(index => session.choose(index)),
    undo: change(() => session.undo()), restore: change(() => session.restore()),
  };
}
