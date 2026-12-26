const RETRY_TEXT = '个人纪录未保存，请重试';

export function recoveryAction(startError) {
  if (
    startError === '' ||
    startError === undefined ||
    startError === 'save_failed' ||
    startError === 'not_ready'
  ) {
    return 'finish';
  }

  return 'expired';
}

export function recoveryStatus(error) {
  if (error === '' || error === undefined) {
    return { retry: false, text: '' };
  }

  if (error === 'unregistered') {
    return { retry: false, text: '本局未登记，成绩未保存' };
  }

  if (error === 'stale') {
    return { retry: false, text: '本轮已失效，未写入纪录' };
  }

  return { retry: true, text: RETRY_TEXT };
}

export function sameRun(ride, id, sessionKey) {
  if (
    id === undefined ||
    id === null ||
    id === '' ||
    typeof sessionKey !== 'string' ||
    sessionKey.length === 0
  ) {
    return false;
  }

  return (
    ride?.ticket === id &&
    ride?.sessionKey === sessionKey &&
    ride?.session?.panel?.pageKey === sessionKey
  );
}
