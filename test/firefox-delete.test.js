import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { createFirefoxRemover } from '../src/firefox-delete.js';

test('deletes only matching bookmark, backs up, preserves history, order and sync tombstone', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-delete-fixture-'));
  const dbPath = path.join(dir, 'places.sqlite');
  const db = new Database(dbPath);
  let closed = true;
  try {
    db.exec(`CREATE TABLE moz_places(id INTEGER PRIMARY KEY,url TEXT,foreign_count INTEGER,recalc_frecency INTEGER);
      CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY,guid TEXT UNIQUE,type INTEGER,fk INTEGER,parent INTEGER,position INTEGER,lastModified INTEGER,syncStatus INTEGER,syncChangeCounter INTEGER);
      CREATE TABLE moz_bookmarks_deleted(guid TEXT PRIMARY KEY,dateRemoved INTEGER);
      CREATE TABLE moz_items_annos(item_id INTEGER,content TEXT);
      INSERT INTO moz_places VALUES(1,'https://example.test/removed',2,0),(2,'https://example.test/keep',1,0);
      INSERT INTO moz_bookmarks VALUES(10,'folder',2,NULL,0,0,1,2,0),(11,'remove',1,1,10,0,1,2,0),(12,'keep',1,2,10,1,1,2,0),(13,'same-url',1,1,10,2,1,2,0);
      INSERT INTO moz_items_annos VALUES(11,'fixture'),(12,'keep');`);
    const remover = createFirefoxRemover(dir, path.join(dir, 'backup'), () => { if (!closed) throw new Error('Firefox is running'); });
    const bookmark = { guid: 'remove', url: 'https://example.test/removed' };
    assert.throws(() => remover.remove(bookmark), /backup/);
    const backupPath = await remover.backup();
    const backup = new Database(backupPath, { readonly: true });
    try { assert.equal(backup.prepare('SELECT count(*) AS n FROM moz_bookmarks').get().n, 4); }
    finally { backup.close(); }
    assert.throws(() => remover.remove({ ...bookmark, url: 'https://changed.test/' }), /changed/);
    closed = false;
    assert.throws(() => remover.remove(bookmark), /running/);
    closed = true;
    assert.equal(remover.remove(bookmark).state, 'deleted');
    assert.equal(db.prepare('SELECT count(*) AS n FROM moz_bookmarks').get().n, 3);
    assert.ok(db.prepare('SELECT 1 FROM moz_bookmarks WHERE guid=?').get('same-url'));
    assert.equal(db.prepare('SELECT position FROM moz_bookmarks WHERE guid=?').get('keep').position, 0);
    assert.equal(db.prepare('SELECT syncChangeCounter FROM moz_bookmarks WHERE id=10').get().syncChangeCounter, 1);
    assert.ok(db.prepare('SELECT dateRemoved FROM moz_bookmarks_deleted WHERE guid=?').get('remove').dateRemoved > 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM moz_places').get().n, 2);
    assert.equal(db.prepare('SELECT foreign_count FROM moz_places WHERE id=1').get().foreign_count, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM moz_items_annos').get().n, 1);
    assert.equal(remover.remove(bookmark).state, 'already_absent');
    assert.throws(() => remover.remove({ guid: 'folder', url: '' }), /changed/);
  } finally { db.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
