function normalizeBatches(value) {
  if (value === undefined || value === null || value === "") {
    return 1;
  }

  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 1;
  }

  return Math.max(1, Math.min(99, Math.trunc(number)));
}

function normalizeAmount(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function stockOf(inventory, item) {
  if (!inventory || typeof inventory !== "object") {
    return 0;
  }

  const amount = normalizeAmount(inventory[item], 0);
  return Math.max(0, amount);
}

/**
 * Calculate the output and outstanding materials for one crafting target.
 *
 * A null recipe means the target itself is gathered, at one item per batch.
 */
export function supplyGoal(key, recipe, batches, inventory) {
  if (typeof key !== "string" || key.trim() === "") {
    return null;
  }

  const normalizedBatches = normalizeBatches(batches);
  const targetRecipe = recipe ?? null;
  const outputPerBatch = targetRecipe === null
    ? 1
    : Math.max(0, normalizeAmount(targetRecipe.outputCount, 1));
  const cost = targetRecipe === null
    ? { [key]: 1 }
    : (targetRecipe.cost && typeof targetRecipe.cost === "object"
        ? targetRecipe.cost
        : {});

  const missing = {};
  for (const [item, perBatchValue] of Object.entries(cost)) {
    const perBatch = Math.max(0, normalizeAmount(perBatchValue, 0));
    const required = perBatch * normalizedBatches;
    const shortage = required - stockOf(inventory, item);
    if (shortage > 0) {
      missing[item] = shortage;
    }
  }

  return {
    key,
    batches: normalizedBatches,
    output: outputPerBatch * normalizedBatches,
    missing,
    ready: Object.keys(missing).length === 0,
  };
}
