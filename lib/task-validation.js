export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

export function validateTodo(todo) {
  if (typeof todo !== "string" || !todo.trim()) {
    throw new ValidationError("A non-empty todo string is required.");
  }
  return todo.trim();
}

export function validateTodoId(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId < 1) {
    throw new ValidationError("A valid positive todo ID is required.");
  }
  return numericId;
}

export function validateSearch(search) {
  if (typeof search !== "string" || !search.trim()) {
    throw new ValidationError("A non-empty search query is required.");
  }
  return search.trim();
}
