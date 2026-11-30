import test from "node:test";
import assert from "node:assert/strict";
import { createTaskService } from "../lib/task-service.js";

function createMemoryRepository() {
  let nextId = 1;
  const tasks = [];

  return {
    tasks,
    async list() {
      return [...tasks];
    },
    async create(todo) {
      const task = { id: nextId++, todo };
      tasks.push(task);
      return task;
    },
    async deleteById(id) {
      const index = tasks.findIndex((task) => task.id === id);
      if (index === -1) return { message: "No task found with that ID." };
      return tasks.splice(index, 1)[0];
    },
    async search(search) {
      const query = search.toLowerCase();
      return tasks.filter((task) => task.todo.toLowerCase().includes(query));
    },
  };
}

test("creates a task and returns its ID", async () => {
  const service = createTaskService(createMemoryRepository());
  assert.deepEqual(await service.createTask("  Learn Angular  "), {
    id: 1,
    todo: "Learn Angular",
  });
});

test("lists created tasks", async () => {
  const service = createTaskService(createMemoryRepository());
  await service.createTask("Practice DSA");
  assert.deepEqual(await service.listTasks(), [
    { id: 1, todo: "Practice DSA" },
  ]);
});

test("searches tasks without case sensitivity", async () => {
  const service = createTaskService(createMemoryRepository());
  await service.createTask("Practice DSA");
  await service.createTask("Read system design");
  assert.deepEqual(await service.searchTasks("dsa"), [
    { id: 1, todo: "Practice DSA" },
  ]);
});

test("deletes a task by ID", async () => {
  const service = createTaskService(createMemoryRepository());
  await service.createTask("Practice DSA");
  assert.deepEqual(await service.deleteTask(1), {
    id: 1,
    todo: "Practice DSA",
  });
  assert.deepEqual(await service.listTasks(), []);
});

test("rejects invalid task input before repository access", async () => {
  const repository = createMemoryRepository();
  const service = createTaskService(repository);
  await assert.rejects(() => service.createTask("  "), /non-empty todo/);
  await assert.rejects(() => service.deleteTask(0), /positive todo ID/);
  await assert.rejects(() => service.searchTasks(" "), /non-empty search/);
  assert.deepEqual(repository.tasks, []);
});

test("returns a safe result when a task ID does not exist", async () => {
  const service = createTaskService(createMemoryRepository());
  assert.deepEqual(await service.deleteTask(99), {
    message: "No task found with that ID.",
  });
});
