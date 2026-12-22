import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

function unquote(value = '') {
  return value.replace(/^"|"$/g, '');
}

export function discoverProfiles() {
  const base = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Mozilla', 'Firefox');
  const iniPath = path.join(base, 'profiles.ini');
  if (!fs.existsSync(iniPath)) return [];
  const text = fs.readFileSync(iniPath, 'utf8');
  const sections = [];
  let section;
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)\]/);
    if (header) {
      section = { id: header[1], values: {} };
      sections.push(section);
    } else {
      const pair = line.match(/^\s*([^=]+)=(.*)$/);
      if (section && pair) section.values[pair[1].trim()] = unquote(pair[2].trim());
    }
  }
  const installDefaults = new Set(sections.filter((s) => s.id.startsWith('Install')).map((s) => s.values.Default));
  const profiles = sections.filter((s) => s.id.startsWith('Profile')).map((s) => {
    const relative = s.values.IsRelative !== '0';
    const profilePath = relative ? path.resolve(base, s.values.Path ?? '') : s.values.Path;
    return {
      name: s.values.Name ?? s.values.Path,
      path: profilePath,
      isDefault: s.values.Default === '1',
      isInstallDefault: installDefaults.has(s.values.Path)
    };
  }).filter((profile) => profile.path && fs.existsSync(path.join(profile.path, 'places.sqlite')));
  if (!profiles.some((profile) => profile.isDefault)) {
    const fallback = profiles.find((profile) => profile.isInstallDefault);
    if (fallback) fallback.isDefault = true;
  }
  return profiles;
}

export function readBookmarks(profilePath) {
  const dbPath = path.join(profilePath, 'places.sqlite');
  if (!fs.existsSync(dbPath)) throw new Error(`Firefox database not found: ${dbPath}`);
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare(`
      SELECT b.id, b.guid, b.parent, b.position, b.type, b.title, b.fk,
             p.url, p.title AS page_title
      FROM moz_bookmarks b
      LEFT JOIN moz_places p ON p.id = b.fk
      WHERE b.type IN (1, 2)
      ORDER BY b.parent, b.position
    `).all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    const children = new Map();
    for (const row of rows) {
      if (!children.has(row.parent)) children.set(row.parent, []);
      children.get(row.parent).push(row);
    }
    const folders = [];
    const walk = (folder, parentPath, depth) => {
      const name = folder.title || 'Untitled folder';
      const currentPath = parentPath ? `${parentPath}/${name}` : name;
      const folderChildren = children.get(folder.id) ?? [];
      const bookmarks = folderChildren.filter((child) => child.type === 1 && child.url && /^https?:\/\//i.test(child.url));
      folders.push({
        id: folder.id,
        guid: folder.guid,
        name,
        path: currentPath,
        depth,
        position: folder.position,
        bookmarkCount: bookmarks.length,
        bookmarks: bookmarks.map((item) => ({
          guid: item.guid,
          title: item.title || item.page_title || item.url,
          url: item.url,
          position: item.position
        }))
      });
      for (const child of folderChildren) if (child.type === 2 && child.id !== folder.id) walk(child, currentPath, depth + 1);
    };
    const root = rows.find((row) => row.guid === 'root________');
    if (root) {
      const topFolders = children.get(root.id) ?? [];
      for (const child of topFolders) if (child.type === 2) walk(child, '', 0);
    } else {
      for (const row of rows.filter((item) => item.parent === 0 && item.type === 2)) walk(row, '', 0);
    }
    return folders;
  } finally {
    db.close();
  }
}
