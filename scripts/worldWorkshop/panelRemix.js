import { playPlan } from './playOptions.js';
import { RemixSession } from './remixSession.js';
import { Suggestions } from './suggestions.js';

// The two editors share a quota, but only the owner of a request may consume its reply.
export function createRemixBinding(transport, renderPrompt, renderRemix) {
  const proposals = new Suggestions(transport, renderPrompt);
  const session = new RemixSession({ ...transport, repaint: renderRemix });

  function enter(source) {
    if (source ? !session.open(source) : !session.syncScope()) return false;
    // Re-negotiate after a reconnect, even if an earlier service supported revise.
    if (transport.online()) session.setStatus({ enabled:false, remaining:session.remaining ?? 0 });
    proposals.refresh();
    return true;
  }

  function receive(msg) {
    if (msg?.action === 'revise') {
      if (session.owner !== transport.scope() || !transport.online()) return;
      // A cancelled request may still get a definitive failure. Let the session
      // retire its retry ID, but only a live request can update the shared quota.
      const pending = session.pending;
      session.receive(msg);
      if (pending && !session.pending && proposals.owner === session.owner) proposals.setQuota(session);
    } else if (proposals.matches(msg)) {
      proposals.receive(msg);
      session.receive(msg);
    }
  }

  function close() {
    session.pause();
    proposals.close();
  }

  return { proposals, session, enter, receive, close };
}

// Keep the unselected cards for the confirmation only. Never send them to the runner.
export function playSelection(from, snapshot, { mode, running, room }, revision) {
  if (!snapshot) return null;
  const { cards, selected, name } = snapshot;
  const chosen = cards.filter((_, i) => !selected || selected[i]);
  const skipped = cards.filter((_, i) => selected && !selected[i]);
  const plan = playPlan(chosen, { mode, running, room, partial:from === 'draft' });
  return {
    from, name:name || '未命名作品', mode, running, revision, skipped,
    roomRevision:room.revision, runId:room.ownRun?.runId,
    proposal:room.proposal?.proposalId, sharedId:room.shared?.runId,
    ...plan, confirm:!plan.issue && (plan.confirm || !!skipped.length),
  };
}
