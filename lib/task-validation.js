export function validateTodo(todo) {
  if (typeof todo !== "string" || !todo.trim()) {
    throw new Error("A non-empty todo string is required.");
  }
  return todo.trim();
}

export function validateTodoId(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId < 1) {
    throw new Error("A valid positive todo ID is required.");
  }
  return numericId;
}

export function validateSearch(search) {
  if (typeof search !== "string" || !search.trim()) {
    throw new Error("A non-empty search query is required.");
  }
  return search.trim();
}
