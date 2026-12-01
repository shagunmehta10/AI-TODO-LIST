export function createProductivityRepository(pool) {
  if (!pool) throw new Error("A PostgreSQL pool is required.");

  return {
    async listReminders(userId) {
      const { rows } = await pool.query(
        'SELECT id, title, due_at AS "dueAt", timezone, status, created_at AS "createdAt", sent_at AS "sentAt" FROM reminders WHERE user_id = $1 ORDER BY due_at ASC',
        [userId]
      );
      return rows;
    },

    async createReminder(userId, item) {
      const { rows } = await pool.query(
        'INSERT INTO reminders (user_id, title, due_at, timezone) VALUES ($1, $2, $3, $4) RETURNING id, title, due_at AS "dueAt", timezone, status, created_at AS "createdAt"',
        [userId, item.title, item.dueAt, item.timezone]
      );
      return rows[0];
    },

    async updateReminder(userId, id, item) {
      const { rows } = await pool.query(
        'UPDATE reminders SET title = COALESCE($3, title), due_at = COALESCE($4, due_at), timezone = COALESCE($5, timezone), status = COALESCE($6, status) WHERE id = $1 AND user_id = $2 AND status IN (\'pending\', \'cancelled\') RETURNING id, title, due_at AS "dueAt", timezone, status, created_at AS "createdAt"',
        [id, userId, item.title ?? null, item.dueAt ?? null, item.timezone ?? null, item.status ?? null]
      );
      return rows[0] ?? null;
    },

    async deleteReminder(userId, id) {
      const { rowCount } = await pool.query("DELETE FROM reminders WHERE id = $1 AND user_id = $2", [id, userId]);
      return rowCount > 0;
    },

    async listNotes(userId, query = "") {
      const values = [userId];
      let where = "n.user_id = $1";
      if (query) {
        values.push("%" + query + "%");
        where += " AND (n.title ILIKE $2 OR n.content ILIKE $2)";
      }
      const sql = 'SELECT n.id, n.title, n.content, n.created_at AS "createdAt", n.updated_at AS "updatedAt", ' +
        "COALESCE(json_agg(json_build_object('id', a.id, 'fileName', a.file_name, 'mimeType', a.mime_type, 'sizeBytes', a.size_bytes)) FILTER (WHERE a.id IS NOT NULL), '[]') AS attachments " +
        "FROM notes n LEFT JOIN note_attachments a ON a.note_id = n.id AND a.user_id = n.user_id " +
        "WHERE " + where + ' GROUP BY n.id ORDER BY n.updated_at DESC';
      const { rows } = await pool.query(sql, values);
      return rows;
    },

    async createNote(userId, item) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          'INSERT INTO notes (user_id, title, content) VALUES ($1, $2, $3) RETURNING id, title, content, created_at AS "createdAt", updated_at AS "updatedAt"',
          [userId, item.title, item.content]
        );
        const note = result.rows[0];
        const attachments = item.attachments ?? [];
        for (const attachment of attachments) {
          const data = Buffer.from(attachment.dataBase64, "base64");
          if (!data.length || data.length > 5 * 1024 * 1024) {
            throw new Error("Each attachment must be between 1 byte and 5 MB.");
          }
          await client.query(
            "INSERT INTO note_attachments (note_id, user_id, file_name, mime_type, size_bytes, file_data) VALUES ($1, $2, $3, $4, $5, $6)",
            [note.id, userId, attachment.fileName, attachment.mimeType, data.length, data]
          );
        }
        await client.query("COMMIT");
        return note;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async updateNote(userId, id, item) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          'UPDATE notes SET title = COALESCE($3, title), content = COALESCE($4, content), updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id, title, content, created_at AS "createdAt", updated_at AS "updatedAt"',
          [id, userId, item.title ?? null, item.content ?? null]
        );
        const note = rows[0] ?? null;
        if (!note) {
          await client.query("ROLLBACK");
          return null;
        }
        for (const attachment of item.attachments ?? []) {
          const data = Buffer.from(attachment.dataBase64, "base64");
          if (!data.length || data.length > 5 * 1024 * 1024) throw new Error("Each attachment must be between 1 byte and 5 MB.");
          await client.query(
            "INSERT INTO note_attachments (note_id, user_id, file_name, mime_type, size_bytes, file_data) VALUES ($1, $2, $3, $4, $5, $6)",
            [note.id, userId, attachment.fileName, attachment.mimeType, data.length, data]
          );
        }
        await client.query("COMMIT");
        return note;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteNote(userId, id) {
      const { rowCount } = await pool.query("DELETE FROM notes WHERE id = $1 AND user_id = $2", [id, userId]);
      return rowCount > 0;
    },

    async deleteAttachment(userId, noteId, attachmentId) {
      const { rowCount } = await pool.query(
        "DELETE FROM note_attachments WHERE note_id = $1 AND id = $2 AND user_id = $3",
        [noteId, attachmentId, userId]
      );
      return rowCount > 0;
    },

    async getAttachment(userId, noteId, attachmentId) {
      const { rows } = await pool.query(
        'SELECT file_name AS "fileName", mime_type AS "mimeType", file_data AS data FROM note_attachments WHERE note_id = $1 AND id = $2 AND user_id = $3',
        [noteId, attachmentId, userId]
      );
      return rows[0] ?? null;
    },

    async savePushSubscription(userId, subscription) {
      const { rows } = await pool.query(
        "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4) ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth RETURNING id",
        [userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
      );
      return rows[0];
    },

    async deletePushSubscription(userId, endpoint) {
      await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [userId, endpoint]);
    },

    async listPushSubscriptions(userId) {
      const { rows } = await pool.query(
        "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
        [userId]
      );
      return rows.map((row) => ({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }));
    },

    async claimDueReminders(limit = 100) {
      const { rows } = await pool.query(
        "WITH due AS (SELECT id FROM reminders WHERE status = 'pending' AND due_at <= NOW() ORDER BY due_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED) " +
        "UPDATE reminders r SET status = 'processing', processing_at = NOW(), attempt_count = attempt_count + 1 FROM due WHERE r.id = due.id " +
        'RETURNING r.id, r.user_id AS "userId", r.title, r.due_at AS "dueAt"',
        [limit]
      );
      return rows;
    },

    async finishReminder(id, status) {
      await pool.query(
        "UPDATE reminders SET status = $2, processing_at = NULL, sent_at = CASE WHEN $2 = 'sent' THEN NOW() ELSE sent_at END WHERE id = $1",
        [id, status]
      );
    },

    async retryStaleReminders() {
      await pool.query(
        "UPDATE reminders SET status = 'pending', processing_at = NULL WHERE status = 'processing' AND processing_at < NOW() - INTERVAL '10 minutes'"
      );
    },
  };
}
