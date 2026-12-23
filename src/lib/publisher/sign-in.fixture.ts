import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type { NewsletterDB } from "../newsletter/types";

export const owner = "did:plc:jhvnnnd3adml7t6anu3ay7ip";
export const other = `did:plc:${"b".repeat(24)}`;

/** The sign-in's tables, in memory. */
export function signInDatabase() {
  const sql = new Database(":memory:");
  sql.exec(readFileSync("migrations/0017_publisher_sign_in.sql", "utf8"));
  const prepare = (query: string) => {
    let values: any[] = [];
    const statement = {
      bind(...bound: any[]) {
        values = bound;
        return statement;
      },
      first: async () => sql.query(query).get(...values) ?? null,
      all: async () => ({ results: sql.query(query).all(...values) }),
      run: async () => ({ meta: sql.query(query).run(...values) }),
    };
    return statement;
  };
  const batch = (statements: { run(): Promise<unknown> }[]) => Promise.all(statements.map((s) => s.run()));
  return { sql, db: { prepare, batch } as unknown as NewsletterDB };
}
