import test from "node:test";
import assert from "node:assert/strict";
import { validateTodo, validateTodoId, validateSearch } from "../lib/task-validation.js";

test("accepts and trims a valid task", () => {
  assert.equal(validateTodo("  Learn Node.js  "), "Learn Node.js");
});
test("rejects an empty task", () => {
  assert.throws(() => validateTodo("  "), /non-empty todo/);
});
test("accepts a valid positive task ID", () => {
  assert.equal(validateTodoId("5"), 5);
});
test("rejects an invalid task ID", () => {
  assert.throws(() => validateTodoId(0), /positive todo ID/);
});
test("accepts and trims a search query", () => {
  assert.equal(validateSearch("  DSA  "), "DSA");
});
test("rejects an empty search query", () => {
  assert.throws(() => validateSearch(" "), /non-empty search/);
});
