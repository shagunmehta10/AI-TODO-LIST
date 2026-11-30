import { ilike, eq } from "drizzle-orm";
import { db } from "./index.js";
import { todosTable } from "./schema.js";

export const taskRepository = {
  async list() {
    return db.select().from(todosTable).orderBy(todosTable.id);
  },

  async create(todo) {
    const [created] = await db
      .insert(todosTable)
      .values({ todo })
      .returning({ id: todosTable.id, todo: todosTable.todo, completed: todosTable.completed });

    return created;
  },

  async updateCompletion(id, completed) {
    const [updated] = await db
      .update(todosTable)
      .set({ completed, updatedAt: new Date() })
      .where(eq(todosTable.id, id))
      .returning({
        id: todosTable.id,
        todo: todosTable.todo,
        completed: todosTable.completed,
        updatedAt: todosTable.updatedAt,
      });

    return updated ?? { message: "No task found with that ID." };
  },

  async deleteById(id) {
    const [deleted] = await db
      .delete(todosTable)
      .where(eq(todosTable.id, id))
      .returning({ id: todosTable.id, todo: todosTable.todo });

    return deleted ?? { message: "No task found with that ID." };
  },

  async search(search) {
    return db
      .select()
      .from(todosTable)
      .where(ilike(todosTable.todo, `%${search}%`))
      .orderBy(todosTable.id);
  },
};