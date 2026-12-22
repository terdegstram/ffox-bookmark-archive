import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';

export function assertFirefoxClosed() {
  if (process.platform !== 'win32') throw new Error('--delete-removed currently supports Windows only.');
  const tasks = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq firefox.exe'], { encoding: 'utf8', timeout: 5000 });
  if (/"firefox\.exe"/i.test(tasks)) throw new Error('Close Firefox before using --delete-removed. No bookmarks were deleted.');
}

export function createFirefoxRemover(profilePath, backupDir, ensureClosed = assertFirefoxClosed) {
  ensureClosed();
  let backupPath;
  const dbPath = path.join(profilePath, 'places.sqlite');
  return {
    async backup() {
      ensureClosed();
      if (!backupPath) {
        await fs.mkdir(backupDir, { recursive: true });
        const destination = path.resolve(backupDir, `places-before-delete-${randomUUID()}.sqlite`);
        const db = new Database(dbPath, { readonly: true, fileMustExist: true });
        try { await db.backup(destination); } finally { db.close(); }
        backupPath = destination;
      }
      return backupPath;
    },
    remove(bookmark) {
      if (!backupPath) throw new Error('A Firefox database backup is required before deletion.');
      ensureClosed();
      const db = new Database(dbPath, { fileMustExist: true, timeout: 5000 });
      try {
        // Fail closed on incompatible schemas. Firefox remains the owner of
        // this database; never delete places/history or folders.
        for (const [table, columns] of [
          ['moz_bookmarks', ['id','guid','type','fk','parent','position','lastModified','syncStatus','syncChangeCounter']],
          ['moz_bookmarks_deleted', ['guid','dateRemoved']],
          ['moz_places', ['id','url']]
        ]) {
          const present = new Set(db.pragma(`table_info(${table})`).map(column => column.name));
          if (columns.some(column => !present.has(column))) throw new Error(`Unsupported Firefox schema: ${table}`);
        }
        return db.transaction(() => {
          ensureClosed();
          const row = db.prepare('SELECT b.*, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id=b.fk WHERE b.guid=?').get(bookmark.guid);
          if (!row) return { state: 'already_absent', backupPath };
          if (row.type !== 1 || row.url !== bookmark.url) throw new Error('Bookmark changed since scanning; deletion refused.');
          const now = Date.now() * 1000;
          if (row.syncStatus === 2) db.prepare('INSERT OR REPLACE INTO moz_bookmarks_deleted(guid,dateRemoved) VALUES (?,?)').run(row.guid, now);
          const hasAnnos = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='moz_items_annos'").get();
          if (hasAnnos) db.prepare('DELETE FROM moz_items_annos WHERE item_id=?').run(row.id);
          db.prepare('DELETE FROM moz_bookmarks WHERE id=?').run(row.id);
          db.prepare('UPDATE moz_bookmarks SET position=position-1 WHERE parent=? AND position>?').run(row.parent, row.position);
          db.prepare('UPDATE moz_bookmarks SET lastModified=?, syncChangeCounter=syncChangeCounter+1 WHERE id=?').run(now, row.parent);
          const placeColumns = new Set(db.pragma('table_info(moz_places)').map(column => column.name));
          if (placeColumns.has('foreign_count')) db.prepare('UPDATE moz_places SET foreign_count=MAX(0,foreign_count-1) WHERE id=?').run(row.fk);
          if (placeColumns.has('recalc_frecency')) db.prepare('UPDATE moz_places SET recalc_frecency=1 WHERE id=?').run(row.fk);
          return { state: 'deleted', backupPath, deletedAt: new Date().toISOString() };
        }).exclusive();
      } finally { db.close(); }
    }
  };
}
