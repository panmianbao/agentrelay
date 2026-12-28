import path from 'node:path';
import { realpathSync, statSync } from 'node:fs';

function localPath(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 ||
      /[\0-\x1f]/.test(value) || /^[\\/]{2}/.test(value) || /^[a-z]:(?![\\/])/i.test(value)) {
    throw Error('请填写本地文件路径。项目目录请使用完整路径，暂不支持网络共享路径。');
  }
  return value.replaceAll('\\', '/');
}

export function projectRoot(workdir, explicit) {
  const root = explicit ?? (typeof workdir === 'string' && path.isAbsolute(workdir) &&
    !/^[\\/]{2}/.test(workdir) ? workdir : '');
  if (!root && explicit == null) return '';
  const dir = localPath(root);
  if (!path.isAbsolute(dir) || (process.platform === 'win32' && !/^[a-z]:\//i.test(dir))) {
    throw Error('项目目录请使用本机的完整路径。');
  }
  return path.normalize(dir);
}

// Resolve existing names without reading any file contents. On Windows the native
// real path preserves the actual casing even for case-sensitive directories.
// A future file inherits the nearest existing directory's case rules.
function caseInsensitive(dir) {
  const other = dir.replace(/[a-z]/ig, c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());
  if (other !== dir) {
    try {
      const a = statSync(dir, {bigint:true}), b = statSync(other, {bigint:true});
      return a.dev === b.dev && a.ino === b.ino;
    } catch (e) { if (e.code === 'ENOENT') return false; }
  }
  return process.platform === 'win32';
}

export function fileKey(value, root) {
  const input = localPath(value);
  const fold = s => s.toLowerCase();
  if (!root && !path.isAbsolute(input)) {
    const relative = path.posix.normalize(input).replace(/\/$/, '');
    return 'workspace:' + (process.platform === 'win32' ? fold(relative) : relative);
  }
  if (process.platform === 'win32' && input.startsWith('/') && !root) {
    throw Error('请带上盘符或使用项目相对路径。');
  }
  let base = path.resolve(root || '.', input);
  const tail = [];
  for (;;) {
    let actual;
    try { actual = realpathSync.native(base); } catch {}
    if (actual) {
      const rest = tail.join('/');
      return 'local:' + path.join(actual, rest && caseInsensitive(base) ? fold(rest) : rest);
    }
    const parent = path.dirname(base);
    if (parent === base) {
      const full = path.resolve(root || '.', input);
      return 'local:' + (process.platform === 'win32' ? fold(full) : full);
    }
    tail.unshift(path.basename(base));
    base = parent;
  }
}

export class Claims {
  constructor(db) {
    this.db = db;
    // Preserve pending legacy claims, even if two agents had acquired aliases
    // of the same file. Each owner can release their own row independently.
    const upgrade = !db.prepare("PRAGMA table_info(claims)").all().some(x => x.name === 'file_key');
    if (upgrade) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(`CREATE TABLE claims_upgrade (
          path TEXT NOT NULL, agent_id TEXT NOT NULL, task_id TEXT, claimed_at TEXT NOT NULL,
          file_key TEXT NOT NULL, project_root TEXT NOT NULL
        )`);
        const set = db.prepare('INSERT INTO claims_upgrade VALUES (?,?,?,?,?,?)');
        for (const c of db.prepare('SELECT c.*,a.workdir FROM claims c LEFT JOIN agents a ON c.agent_id=a.id').all()) {
          let key, root;
          try { root = projectRoot(c.workdir); key = fileKey(c.path, root); }
          catch { root = ''; key = 'legacy:' + c.path; }
          set.run(c.path,c.agent_id,c.task_id,c.claimed_at,key,root);
        }
        db.exec('DROP TABLE claims; ALTER TABLE claims_upgrade RENAME TO claims; COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    db.exec('CREATE INDEX IF NOT EXISTS claims_file ON claims(file_key)');
  }
  rows() {
    return this.db.prepare('SELECT rowid AS row_id,* FROM claims ORDER BY claimed_at,rowid').all();
  }
  match(key, rows) {
    // A file may have been created, renamed or removed since acquisition.
    return rows.filter(r => r.file_key === key || (!r.file_key.startsWith('legacy:') && fileKey(r.path, r.project_root) === key));
  }
  acquire(agent, paths, task, root, now) {
    const claimed = [], conflicts = [], seen = new Set(), rows = this.rows();
    for (const p of paths) {
      const key = fileKey(p, root);
      if (seen.has(key)) continue;
      seen.add(key);
      const matches = this.match(key, rows);
      const other = matches.find(r => r.agent_id !== agent);
      if (other) {
        conflicts.push({path:p, held_by:other.agent_id, task_id:other.task_id, since:other.claimed_at});
        continue;
      }
      if (matches.length) {
        this.db.prepare('UPDATE claims SET task_id=?, claimed_at=?,file_key=? WHERE rowid=?')
          .run(task,now,key,matches[0].row_id);
      } else {
        this.db.prepare('INSERT INTO claims (path,agent_id,task_id,claimed_at,file_key,project_root) VALUES (?,?,?,?,?,?)')
          .run(p,agent,task,now,key,root);
      }
      claimed.push(p);
    }
    return {claimed,conflicts};
  }
  owned(agent, paths, root, scoped) {
    const rows = this.rows().filter(r => r.agent_id === agent);
    if (!paths) return scoped ? rows.filter(r => r.project_root && fileKey('.',r.project_root) === fileKey('.',root)) : rows;
    const selected = new Map();
    for (const p of paths) {
      let key;
      try { key = fileKey(p,root); }
      catch (e) {
        if (!rows.some(r => r.file_key.startsWith('legacy:') && r.path === p)) throw e;
        key = 'legacy:' + p;
      }
      for (const row of this.match(key,rows)) selected.set(row.row_id,row);
    }
    return [...selected.values()];
  }
}
