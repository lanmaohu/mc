import assert from "node:assert/strict";
import test from "node:test";

import { supplyGoal } from "../scripts/supplyGoal.js";

const recipe = {
  key: "station",
  cost: { tree: 1, coal: 1 },
  outputCount: 4,
};

test("rejects an empty target key", () => {
  assert.equal(supplyGoal("", recipe, 1, {}), null);
  assert.equal(supplyGoal("   ", recipe, 1, {}), null);
  assert.equal(supplyGoal(null, recipe, 1, {}), null);
});

test("calculates batch output and defaults batches to one", () => {
  assert.deepEqual(supplyGoal("station", recipe, undefined, {
    tree: 1,
    coal: 1,
  }), {
    key: "station",
    batches: 1,
    output: 4,
    missing: {},
    ready: true,
  });

  assert.deepEqual(supplyGoal("station", recipe, 3, {
    tree: 3,
    coal: 3,
  }), {
    key: "station",
    batches: 3,
    output: 12,
    missing: {},
    ready: true,
  });
});

test("normalizes batches to an integer from 1 through 99", () => {
  assert.equal(supplyGoal("station", recipe, 4.9, {}).batches, 4);
  assert.equal(supplyGoal("station", recipe, 0, {}).batches, 1);
  assert.equal(supplyGoal("station", recipe, -8, {}).batches, 1);
  assert.equal(supplyGoal("station", recipe, 140, {}).batches, 99);
  assert.equal(supplyGoal("station", recipe, "not-a-number", {}).batches, 1);
});

test("moves from ready to missing as stocked materials decrease", () => {
  assert.deepEqual(supplyGoal("station", recipe, 2, {
    tree: 2,
    coal: 2,
  }).missing, {});
  assert.equal(supplyGoal("station", recipe, 2, {
    tree: 2,
    coal: 2,
  }).ready, true);

  const partial = supplyGoal("station", recipe, 2, {
    tree: 1,
    coal: 2,
  });
  assert.deepEqual(partial.missing, { tree: 1 });
  assert.equal(partial.ready, false);

  const depleted = supplyGoal("station", recipe, 2, {});
  assert.deepEqual(depleted.missing, { tree: 2, coal: 2 });
  assert.equal(depleted.ready, false);
});

test("a null recipe gathers one target item per batch", () => {
  assert.deepEqual(supplyGoal("tree", null, 3, { tree: 2 }), {
    key: "tree",
    batches: 3,
    output: 3,
    missing: { tree: 1 },
    ready: false,
  });

  const supplied = supplyGoal("tree", null, 3, { tree: 5 });
  assert.equal(supplied.output, 3);
  assert.deepEqual(supplied.missing, {});
  assert.equal(supplied.ready, true);
});
