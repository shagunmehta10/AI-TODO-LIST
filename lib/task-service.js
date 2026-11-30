import { ValidationError, validateTodo, validateTodoId, validateSearch } from "./task-validation.js";

export function createTaskService(repository) {
  if (!repository) throw new Error("A task repository is required.");

  return {
    async listTasks() {
      return repository.list();
    },

    async createTask(todo) {
      return repository.create(validateTodo(todo));
    },

    async setTaskCompletion(id, completed) {
      const taskId = validateTodoId(id);
      if (typeof completed !== "boolean") {
        throw new ValidationError("Task completion must be true or false.");
      }
      return repository.updateCompletion(taskId, completed);
    },

    async deleteTask(id) {
      return repository.deleteById(validateTodoId(id));
    },

    async searchTasks(search) {
      return repository.search(validateSearch(search));
    },
  };
}