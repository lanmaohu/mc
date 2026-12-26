import assert from "node:assert/strict";
import test from "node:test";

import {
  checkLine,
  dragLine,
  lineCells,
  lineItem,
} from "../scripts/buildLine.js";

test("allows only the build line whitelist", () => {
  for (const item of [
    "dirt",
    "grass",
    "tree",
    "stone",
    "sand",
    "leaves",
    "snow",
  ]) {
    assert.equal(lineItem(item), item);
  }

  for (const item of ["", "water", "Wood", "dirt ", null]) {
    assert.equal(lineItem(item), null);
  }
});

test("lineCells supports each axis and direction and returns new cells", () => {
  const start = { x: 2, y: 3, z: 4 };

  assert.deepEqual(lineCells(start, "x", 1, 3), [
    { x: 2, y: 3, z: 4 },
    { x: 3, y: 3, z: 4 },
    { x: 4, y: 3, z: 4 },
  ]);
  assert.deepEqual(lineCells(start, "y", -1, 2), [
    { x: 2, y: 3, z: 4 },
    { x: 2, y: 2, z: 4 },
  ]);
  assert.deepEqual(lineCells(start, "z", 1, 1), [
    { x: 2, y: 3, z: 4 },
  ]);
  assert.deepEqual(lineCells(start, "z", -1, 8), [
    { x: 2, y: 3, z: 4 },
    { x: 2, y: 3, z: 3 },
    { x: 2, y: 3, z: 2 },
    { x: 2, y: 3, z: 1 },
    { x: 2, y: 3, z: 0 },
    { x: 2, y: 3, z: -1 },
    { x: 2, y: 3, z: -2 },
    { x: 2, y: 3, z: -3 },
  ]);

  const single = lineCells(start, "x", 1, 1);
  assert.notEqual(single[0], start);
  assert.deepEqual(start, { x: 2, y: 3, z: 4 });
});

test("lineCells rejects zero, nine, and otherwise malformed cells", () => {
  assert.deepEqual(lineCells({ x: 0, y: 0, z: 0 }, "x", 1, 0), []);
  assert.deepEqual(lineCells({ x: 0, y: 0, z: 0 }, "x", 1, 9), []);
  assert.deepEqual(lineCells({ x: 0.5, y: 0, z: 0 }, "x", 1, 2), []);
  assert.deepEqual(lineCells({ x: 0, y: 0, z: 0 }, "diagonal", 1, 2), []);
  assert.deepEqual(lineCells({ x: 0, y: 0, z: 0 }, "x", 0, 2), []);
  assert.deepEqual(lineCells({ x: 0, y: 0, z: 0 }, "x", 1, 1.5), []);
});

test("dragLine stays undecided below the axis threshold and returns one cell", () => {
  assert.deepEqual(dragLine({ x: 1, y: 2, z: 3 }, {
    x: 0.2,
    y: 0.4,
    z: 0.1,
  }), {
    axis: null,
    sign: 0,
    length: 1,
    cells: [{ x: 1, y: 2, z: 3 }],
  });
});

test("dragLine chooses and locks the main axis", () => {
  const start = { x: 0, y: 0, z: 0 };
  const main = dragLine(start, { x: 0.2, y: 1.7, z: 1.6 });
  assert.equal(main.axis, "y");
  assert.equal(main.sign, 1);
  assert.equal(main.length, 3);
  assert.deepEqual(main.cells, [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 2, z: 0 },
  ]);

  const locked = dragLine(start, { x: -8, y: 0.8, z: 3 }, "z");
  assert.equal(locked.axis, "z");
  assert.equal(locked.sign, 1);
  assert.equal(locked.length, 4);
  assert.deepEqual(locked.cells, [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: 2 },
    { x: 0, y: 0, z: 3 },
  ]);
});

test("dragLine caps at eight cells and can reverse into a shorter line", () => {
  const start = { x: 0, y: 0, z: 0 };
  const positive = dragLine(start, { x: 12, y: 0, z: 0 });
  assert.equal(positive.length, 8);
  assert.equal(positive.cells.length, 8);
  assert.deepEqual(positive.cells.at(-1), { x: 7, y: 0, z: 0 });

  const reverse = dragLine(start, { x: -2, y: 0, z: 0 });
  assert.equal(reverse.axis, "x");
  assert.equal(reverse.sign, -1);
  assert.equal(reverse.length, 3);
  assert.deepEqual(reverse.cells, [
    { x: 0, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: -2, y: 0, z: 0 },
  ]);
});

test("checkLine validates terrain, obstacles, and corresponding cell stock", () => {
  const cells = lineCells({ x: 0, y: 0, z: 0 }, "x", 1, 3);

  assert.deepEqual(checkLine(cells, [1, 1, 1]), {
    ok: true,
    errors: ["", "", ""],
  });

  assert.deepEqual(checkLine(
    cells,
    [1, 0, 1],
    (_cell, index) => (index === 0 ? "occupied" : ""),
  ), {
    ok: false,
    errors: ["occupied", "insufficient stock", ""],
  });
});

test("checkLine rejects empty, overlong, and misplaced cell arrays", () => {
  assert.deepEqual(checkLine([], []), { ok: false, errors: [] });

  const nine = lineCells({ x: 0, y: 0, z: 0 }, "x", 1, 8);
  nine.push({ x: 8, y: 0, z: 0 });
  const overlong = checkLine(nine, Array(9).fill(1));
  assert.equal(overlong.ok, false);
  assert.equal(overlong.errors.length, 9);
  assert.equal(overlong.errors[8], "line exceeds 8 cells");

  assert.deepEqual(checkLine([{ x: 0.5, y: 0, z: 0 }], [1]), {
    ok: false,
    errors: ["invalid cell"],
  });
});

test("checkLine supports coordinate stock maps and global counts", () => {
  const cells = lineCells({ x: 1, y: 2, z: 3 }, "x", 1, 3);
  const coordinateStock = {
    "1,2,3": 1,
    "2,2,3": 1,
    "3,2,3": 0,
  };

  assert.deepEqual(checkLine(cells, coordinateStock), {
    ok: false,
    errors: ["", "", "insufficient stock"],
  });
  assert.deepEqual(checkLine(cells, { count: 3 }), {
    ok: true,
    errors: ["", "", ""],
  });
  assert.deepEqual(checkLine(cells, 2), {
    ok: false,
    errors: ["", "", "insufficient stock"],
  });
});
