import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE task_boards (
      thread_id TEXT PRIMARY KEY NOT NULL REFERENCES orchestration_v2_projection_threads(thread_id) ON DELETE CASCADE,
      board_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      total INTEGER NOT NULL,
      done INTEGER NOT NULL,
      needs_input INTEGER NOT NULL,
      waiting_for INTEGER NOT NULL,
      in_progress INTEGER NOT NULL
    ) WITHOUT ROWID
  `;
});
