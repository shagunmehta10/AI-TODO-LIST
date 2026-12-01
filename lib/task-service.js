import { ValidationError, validateTodo, validateTodoId, validateSearch } from "./task-validation.js";

export function createTaskService(repository) {
  if (!repository) throw new Error("A task repository is required.");

  return {
    async listTasks(userId) {
      return repository.list(userId);
    },
    async createTask(todo, userId) {
      return repository.create(validateTodo(todo), userId);
    },
    async setTaskCompletion(id, completed, userId) {
      const taskId = validateTodoId(id);
      if (typeof completed !== "boolean") {
        throw new ValidationError("Task completion must be true or false.");
      }
      return repository.updateCompletion(taskId, completed, userId);
    },
    async deleteTask(id, userId) {
      return repository.deleteById(validateTodoId(id), userId);
    },
    async searchTasks(search, userId) {
      return repository.search(validateSearch(search), userId);
    },
  };
}
