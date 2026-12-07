// Подделка Cloudflare D1 поверх встроенного SQLite в Node 22 — для проверки у себя.
'use strict';
const { DatabaseSync } = require('node:sqlite');
module.exports = function d1Local(file) {
  const db = new DatabaseSync(file || ':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    runSync() {
      const prepared = db.prepare(sql);
      if (prepared.columns().length) return { success: true, results: prepared.all(...args) };
      prepared.run(...args); return { success: true, results: [] };
    },
    async run() { return this.runSync(); },
  });
  return {
    prepare: sql => stmt(sql),
    async batch(list) { db.exec('BEGIN'); try { const results = list.map(s => s.runSync()); db.exec('COMMIT'); return results; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
};
