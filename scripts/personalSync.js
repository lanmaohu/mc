const hasOwn = (value, key) =>
  value !== null &&
  typeof value === 'object' &&
  Object.prototype.hasOwnProperty.call(value, key);

const isVersion = (value) =>
  Number.isSafeInteger(value) && value >= 0;

const isPacketVersion = (value) =>
  Number.isSafeInteger(value) && value >= -1;

const isPersonal = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  isVersion(value.version);

function readPreviousState(previousState) {
  if (
    previousState === null ||
    typeof previousState !== 'object' ||
    Array.isArray(previousState)
  ) {
    return null;
  }

  const hasPacketVersion = hasOwn(previousState, 'pv');
  const packetVersion = previousState.pv;

  if (hasPacketVersion && !isPacketVersion(packetVersion)) {
    return null;
  }

  if (!hasOwn(previousState, 'personal')) {
    return !hasPacketVersion || packetVersion === -1
      ? { version: -1, personal: null }
      : null;
  }

  const personal = previousState.personal;

  if (personal === null || personal === undefined) {
    return !hasPacketVersion || packetVersion === -1
      ? { version: -1, personal: null }
      : null;
  }

  if (!isPersonal(personal)) {
    return null;
  }

  if (
    hasPacketVersion &&
    (packetVersion === -1 || packetVersion !== personal.version)
  ) {
    return null;
  }

  return { version: personal.version, personal };
}

export function encodePersonal(state, previousVersion, full = false) {
  if (
    state === null ||
    typeof state !== 'object' ||
    Array.isArray(state)
  ) {
    throw new TypeError('state must be an object');
  }

  const personal = state.personal;
  const isEmpty = personal === undefined || personal === null;

  if (!isEmpty && !isPersonal(personal)) {
    throw new TypeError('personal must have a non-negative safe integer version');
  }

  const version = isEmpty ? -1 : personal.version;
  const includePersonal = Boolean(full) || previousVersion !== version;
  const encoded = { ...state, pv: version };

  if (includePersonal) {
    encoded.personal = isEmpty ? null : personal;
  } else {
    delete encoded.personal;
  }

  return encoded;
}

export function decodePersonal(state, previousState) {
  if (
    state === null ||
    typeof state !== 'object' ||
    Array.isArray(state)
  ) {
    return null;
  }

  if (!hasOwn(state, 'pv')) {
    return state;
  }

  const packetVersion = state.pv;

  if (!isPacketVersion(packetVersion)) {
    return null;
  }

  const { pv: _pv, ...decoded } = state;
  const hasPersonal = hasOwn(state, 'personal');
  const personal = state.personal;

  if (hasPersonal) {
    if (personal === null || personal === undefined) {
      if (packetVersion !== -1) {
        return null;
      }

      decoded.personal = null;
      return decoded;
    }

    if (
      !isPersonal(personal) ||
      packetVersion === -1 ||
      packetVersion !== personal.version
    ) {
      return null;
    }

    decoded.personal = personal;
    return decoded;
  }

  const previous = readPreviousState(previousState);

  if (previous === null || previous.version !== packetVersion) {
    return null;
  }

  decoded.personal = previous.personal;
  return decoded;
}
