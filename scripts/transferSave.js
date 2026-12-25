// Keep processing operation receipts. Only the final snapshot may be retried
// before it is sent, never the inventory actions that led to it.
export function transferSave({ send, lock, unlock, lost }) {
  let pending;
  function stop(nonce) {
    if (!pending || (nonce && nonce !== pending.nonce)) return;
    clearTimeout(pending.poll);
    clearTimeout(pending.deadline);
    pending = null;
    unlock();
  }
  return {
    start(nonce) {
      if (!nonce || pending?.nonce === nonce) return;
      stop();
      lock();
      const request = pending = {nonce};
      request.deadline = setTimeout(() => {
        if (pending !== request) return;
        stop(nonce);
        lost();
      }, 15000);
      function attempt() {
        if (pending !== request) return;
        if (!send(nonce)) request.poll = setTimeout(attempt, 80);
      }
      attempt();
    },
    stop
  };
}
