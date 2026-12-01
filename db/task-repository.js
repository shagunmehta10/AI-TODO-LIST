import { ilike, eq, and, isNull } from "drizzle-orm";
import { db } from "./index.js";
import { todosTable } from "./schema.js";

const ownedBy = (userId) => eq(todosTable.userId, userId);

export const taskRepository = {
  async claimLegacyTasks(userId) {
    if (!userId) throw new Error("A verified user ID is required.");
    const result = await db.update(todosTable)
      .set({ userId, updatedAt: new Date() })
      .where(isNull(todosTable.userId))
      .returning({ id: todosTable.id });
    return result.length;
  },

  async list(userId) {
    return db.select().from(todosTable)
      .where(userId ? ownedBy(userId) : isNull(todosTable.userId))
      .orderBy(todosTable.id);
  },

  async create(todo, userId) {
    const [created] = await db.insert(todosTable)
      .values({ todo, ...(userId ? { userId } : {}) })
      .returning({ id: todosTable.id, todo: todosTable.todo, completed: todosTable.completed });
    return created;
  },

  async updateCompletion(id, completed, userId) {
    const [updated] = await db.update(todosTable)
      .set({ completed, updatedAt: new Date() })
      .where(and(eq(todosTable.id, id), userId ? ownedBy(userId) : isNull(todosTable.userId)))
      .returning({
        id: todosTable.id, todo: todosTable.todo, completed: todosTable.completed,
        updatedAt: todosTable.updatedAt,
      });
    return updated ?? { message: "No task found with that ID." };
  },

  async deleteById(id, userId) {
    const [deleted] = await db.delete(todosTable)
      .where(and(eq(todosTable.id, id), userId ? ownedBy(userId) : isNull(todosTable.userId)))
      .returning({ id: todosTable.id, todo: todosTable.todo });
    return deleted ?? { message: "No task found with that ID." };
  },

  async search(search, userId) {
    return db.select().from(todosTable)
      .where(and(ilike(todosTable.todo, `%${search}%`), userId ? ownedBy(userId) : isNull(todosTable.userId)))
      .orderBy(todosTable.id);
  },
};
