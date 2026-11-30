import { validateTodo, validateTodoId, validateSearch } from "./task-validation.js";

export function createTaskService(repository) {
  if (!repository) throw new Error("A task repository is required.");

  return {
    async listTasks() {
      return repository.list();
    },

    async createTask(todo) {
      return repository.create(validateTodo(todo));
    },

    async deleteTask(id) {
      return repository.deleteById(validateTodoId(id));
    },

    async searchTasks(search) {
      return repository.search(validateSearch(search));
    },
  };
}
