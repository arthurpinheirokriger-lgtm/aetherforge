import assert from "node:assert/strict";
import { deskQuote } from "./economy.ts";

for (const hours of [0, -3, Number.NaN]) {
  const quote = deskQuote(hours);
  assert.equal(quote.cloud, 0);
  assert.equal(quote.fee, 0);
  assert.equal(quote.saved, 0);
}

const two = deskQuote(2);
assert.equal(two.cloud, 1.6);
assert.equal(two.fee, 0.32);
assert.equal(two.saved, 1.28);
assert.equal(two.saved + two.fee, two.cloud);
console.log(JSON.stringify(two));
