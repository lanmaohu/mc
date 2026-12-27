const LINE_ITEMS = new Set([
  "dirt",
  "grass",
  "tree",
  "stone",
  "sand",
  "leaves",
  "peachLeaves",
  "glowstone",
  "snow",
]);
const AXES = new Set(["x", "y", "z"]);
const MAX_CELLS = 8;
const AXIS_THRESHOLD = 0.55;

function isInteger(value) {
  return Number.isInteger(value);
}

function isCell(cell) {
  return Boolean(
    cell
      && typeof cell === "object"
      && isInteger(cell.x)
      && isInteger(cell.y)
      && isInteger(cell.z),
  );
}

function copyCell(cell) {
  return { x: cell.x, y: cell.y, z: cell.z };
}

function finiteComponent(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function roundHalfAwayFromZero(value) {
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
}

export function lineItem(key) {
  return typeof key === "string" && LINE_ITEMS.has(key) ? key : null;
}

export function lineCells(start, axis, sign, length) {
  if (
    !isCell(start)
    || !AXES.has(axis)
    || (sign !== 1 && sign !== -1)
    || !isInteger(length)
    || length < 1
    || length > MAX_CELLS
  ) {
    return [];
  }

  const cells = [];
  for (let offset = 0; offset < length; offset += 1) {
    cells.push({
      x: start.x + (axis === "x" ? sign * offset : 0),
      y: start.y + (axis === "y" ? sign * offset : 0),
      z: start.z + (axis === "z" ? sign * offset : 0),
    });
  }
  return cells;
}

export function dragLine(start, delta, lockedAxis = null) {
  if (!isCell(start)) {
    return { axis: null, sign: 0, length: 0, cells: [] };
  }

  const movement = {
    x: finiteComponent(delta?.x),
    y: finiteComponent(delta?.y),
    z: finiteComponent(delta?.z),
  };

  let axis = AXES.has(lockedAxis) ? lockedAxis : null;
  const locked = axis !== null;

  if (!locked) {
    const primary = ["x", "y", "z"].reduce((best, candidate) => (
      Math.abs(movement[candidate]) > Math.abs(movement[best])
        ? candidate
        : best
    ));

    if (Math.abs(movement[primary]) < AXIS_THRESHOLD) {
      return {
        axis: null,
        sign: 0,
        length: 1,
        cells: [copyCell(start)],
      };
    }
    axis = primary;
  }

  const displacement = roundHalfAwayFromZero(movement[axis]);
  const sign = movement[axis] < 0 ? -1 : 1;
  const length = Math.min(MAX_CELLS, Math.abs(displacement) + 1);

  return {
    axis,
    sign,
    length,
    cells: lineCells(start, axis, sign, length),
  };
}

export function checkLine(cells, stock, reasonAt = () => "") {
  if (!Array.isArray(cells)) return { ok:false, errors:[] };
  const count=typeof stock === 'number' ? stock : stock?.count;
  const errors=cells.map((c,i)=>{
    if (i>=MAX_CELLS) return 'line exceeds 8 cells';
    if (!isCell(c)) return 'invalid cell';
    const reason=reasonAt(c,i);
    if (reason) return reason;
    const available=Number.isFinite(count) ? count-i :
      Array.isArray(stock) ? stock[i] : stock?.[[c.x,c.y,c.z].join(',')];
    return available>=1 ? '' : 'insufficient stock';
  });
  return {ok:cells.length>0 && errors.every(s=>!s),errors};
}
