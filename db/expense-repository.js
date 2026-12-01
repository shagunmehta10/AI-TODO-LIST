export function createExpenseRepository(pool) {
  if (!pool) throw new Error("A PostgreSQL pool is required.");
  const columns = 'id, name, amount::text AS amount, category, expense_date::text AS "expenseDate", notes, created_at AS "createdAt", updated_at AS "updatedAt"';
  return {
    async list(userId, query = "") {
      const values = [userId];
      let where = "user_id = $1";
      if (query) {
        values.push("%" + query.replace(/[\\%_]/g, "\\$&") + "%");
        where += " AND (name ILIKE $2 OR category ILIKE $2 OR COALESCE(notes, '') ILIKE $2)";
      }
      const { rows } = await pool.query("SELECT " + columns + " FROM expenses WHERE " + where + " ORDER BY expense_date DESC, id DESC LIMIT 500", values);
      return rows;
    },
    async create(userId, item) {
      const { rows } = await pool.query(
        'INSERT INTO expenses (user_id, name, amount, category, expense_date, notes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ' + columns,
        [userId, item.name, item.amount, item.category, item.expenseDate, item.notes ?? null]
      );
      return rows[0];
    },
    async update(userId, id, item) {
      const fields = { name: "name", amount: "amount", category: "category", expenseDate: "expense_date", notes: "notes" };
      const entries = Object.entries(item).filter(([key]) => fields[key]);
      if (!entries.length) {
        const { rows } = await pool.query("SELECT " + columns + " FROM expenses WHERE id = $1 AND user_id = $2", [id, userId]);
        return rows[0] ?? null;
      }
      const values = [id, userId];
      const assignments = entries.map(([key, value], index) => {
        values.push(value);
        return fields[key] + " = $" + (index + 3);
      });
      assignments.push("updated_at = NOW()");
      const { rows } = await pool.query(
        "UPDATE expenses SET " + assignments.join(", ") + " WHERE id = $1 AND user_id = $2 RETURNING " + columns,
        values
      );
      return rows[0] ?? null;
    },
    async remove(userId, id) {
      const { rowCount } = await pool.query("DELETE FROM expenses WHERE id = $1 AND user_id = $2", [id, userId]);
      return rowCount > 0;
    }
  };
}
