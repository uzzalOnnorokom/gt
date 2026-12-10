import type { Database } from '@sqlite.org/sqlite-wasm';

// A D1Database over the phone's SQLite database, so the Worker's routes run on the phone unchanged.
// It has only what the routes use: prepare, bind, first, all, run and batch, with meta.changes.
// SQLite WASM runs synchronously in this Web Worker, so a batch cannot interleave with another request.
type Row = Record<string, unknown>;
type SqlParam = string | number | null;

const toParam = (value: unknown): SqlParam =>
  value === undefined || value === null ? null : typeof value === 'boolean' ? Number(value) : (value as SqlParam);

class LocalStatement {
  constructor(private readonly db: Database, private readonly sql: string, private readonly params: SqlParam[] = []) {}

  bind(...params: unknown[]) {
    return new LocalStatement(this.db, this.sql, params.map(toParam));
  }

  execute() {
    const results = this.db.exec({
      sql: this.sql,
      bind: this.params.length ? this.params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    }) as Row[];
    return { results, success: true, meta: { changes: this.db.changes(), duration: 0 } };
  }

  async first(column?: string) {
    const row = this.execute().results[0];
    if (!row) return null;
    return column === undefined ? row : row[column];
  }

  async all() {
    return this.execute();
  }

  async run() {
    return this.execute();
  }
}

export function localD1(db: Database) {
  const d1 = {
    prepare: (sql: string) => new LocalStatement(db, sql),
    // Like D1, a batch is one transaction: any failing statement undoes them all.
    async batch(statements: LocalStatement[]) {
      return db.transaction(() => statements.map((s) => s.execute()));
    },
  };
  return d1 as unknown as D1Database;
}
