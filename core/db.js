import fs from 'node:fs';
import path from 'node:path';

/**
 * Storage Adapter — local JSON persistence for $0 dev/testing,
 * designed with MongoDB-compatible collection semantics (records, suppression, audit, budget).
 * Switch DB_ADAPTER=mongo in production without rewriting services.
 */
export function createJsonStore(dataDir = './data') {
  fs.mkdirSync(dataDir, { recursive: true });

  const fileFor = (collection) => {
    const safe = collection.replace(/[^a-z0-9_-]/gi, '');
    return path.join(dataDir, `${safe}.json`);
  };

  function readAll(collection) {
    const file = fileFor(collection);
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : [];
  }

  function writeAll(collection, rows) {
    const file = fileFor(collection);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rows, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  return {
    adapter: 'json',
    dataDir,
    readAll,
    writeAll,
    findOne(collection, predicate) {
      return readAll(collection).find(predicate) || null;
    },
    findMany(collection, predicate = () => true) {
      return readAll(collection).filter(predicate);
    },
    insert(collection, doc) {
      const rows = readAll(collection);
      rows.push(doc);
      writeAll(collection, rows);
      return doc;
    },
    updateById(collection, idField, idValue, updater) {
      const rows = readAll(collection);
      const idx = rows.findIndex((r) => r[idField] === idValue);
      if (idx === -1) return null;
      rows[idx] = updater(structuredClone(rows[idx]));
      writeAll(collection, rows);
      return rows[idx];
    }
  };
}
