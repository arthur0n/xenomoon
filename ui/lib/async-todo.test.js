import { test } from "node:test";
import assert from "node:assert/strict";
import { isAsyncTodo } from "./async-todo.js";

test("isAsyncTodo: only an owner task with no kind is an ASYNC TODO", () => {
  assert.equal(isAsyncTodo({ owner: "user" }), true);
  assert.equal(isAsyncTodo({ owner: "user", kind: "question" }), false);
  assert.equal(isAsyncTodo({ owner: "user", kind: "objective" }), false);
  assert.equal(isAsyncTodo({ owner: "agent" }), false);
  assert.equal(isAsyncTodo({ owner: "agent", kind: "flow" }), false);
});
