import {
  mkdirSync,
  symlinkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
  existsSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { createHash } from 'crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FsWatcher } from '../../src/main/fs-watcher.js';
import { logger } from '../../src/main/logger.js';
import { SyncDB } from '../../src/main/sync-db.js';
import { SyncEngine, type RemoteEntry, type RemoteStorage } from '../../src/main/sync-engine.js';

/** In-memory Yandex.Disk stand-in. */
class FakeRemote implements RemoteStorage {
  files = new Map<string, { data: Buffer; modified: string }>();
  dirs = new Set<string>(['/']);
  clock = 0;
  failList = false;
  /** Number of stat() calls that respond with 404 (Disk still processing an upload). */
  statMisses = 0;
  /** list()/stat() omit md5, as for files the Disk has not finished hashing. */
  hideMd5 = false;
  removed: string[] = [];
  /** What the engine told download() to verify against, per remote path. */
  expectations = new Map<string, { size?: number; md5?: string } | undefined>();
  /** Remote paths whose download fails verification, as the real transfer layer would. */
  corrupt = new Set<string>();
  /** Every download() call, and the error (if any) the Disk responds with. */
  downloads = 0;
  downloadError: Error | null = null;
  /** Folders passed to list(), folders passed to mkdir(), and flat-list requests. */
  listCalls: string[] = [];
  mkdirCalls: string[] = [];
  flatCalls = 0;
  /** The flat list fails with this. */
  failFlat: Error | null = null;
  /** Files that exist but are missing from the flat list (as after a paging race). */
  hiddenFromFlat = new Set<string>();

  private stamp(): string {
    return new Date(Date.UTC(2026, 0, 1, 0, 0, this.clock++)).toISOString();
  }
  put(path: string, text: string): void {
    this.mkdirs(dirname(path));
    this.files.set(path, { data: Buffer.from(text), modified: this.stamp() });
  }
  private mkdirs(dir: string): void {
    for (let d = dir; d !== '/' && !this.dirs.has(d); d = dirname(d)) this.dirs.add(d);
  }
  private entry(path: string): RemoteEntry {
    const f = this.files.get(path);
    const name = path.split('/').pop() as string;
    if (!f) return { path, name, isDir: true, size: 0, modified: '' };
    return {
      path,
      name,
      isDir: false,
      size: f.data.length,
      modified: f.modified,
      md5: this.hideMd5 ? undefined : createHash('md5').update(f.data).digest('hex'),
    };
  }
  async list(dir: string, _signal?: AbortSignal): Promise<RemoteEntry[]> {
    this.listCalls.push(dir);
    if (this.failList) throw new Error('503: down');
    if (!this.dirs.has(dir)) throw new Error('404: not found');
    const under = (p: string): boolean => dirname(p) === dir && p !== '/';
    return [...this.dirs, ...this.files.keys()].filter(under).map(p => this.entry(p));
  }
  /** The Disk's revision; undefined = the Disk reports none. `afterList` runs after each flat list. */
  revisionValue: number | undefined = undefined;
  failRevision = false;
  revisionCalls = 0;
  afterList: (() => void) | undefined;
  async revision(_signal?: AbortSignal): Promise<number | undefined> {
    this.revisionCalls++;
    if (this.failRevision) throw new Error('503: down');
    return this.revisionValue;
  }
  async listAllFiles(_signal?: AbortSignal): Promise<RemoteEntry[]> {
    this.flatCalls++;
    const out = this.flatList();
    this.afterList?.();
    return out;
  }
  private flatList(): RemoteEntry[] {
    if (this.failFlat) throw this.failFlat;
    return [...this.files.keys()].filter(p => !this.hiddenFromFlat.has(p)).map(p => this.entry(p));
  }
  async stat(path: string, _signal?: AbortSignal): Promise<RemoteEntry> {
    if (this.statMisses-- > 0) throw new Error('404: not found yet');
    if (!this.files.has(path) && !this.dirs.has(path)) throw new Error('404: not found');
    return this.entry(path);
  }
  async mkdir(path: string, _signal?: AbortSignal): Promise<void> {
    this.mkdirCalls.push(path);
    this.mkdirs(path);
  }
  async upload(
    local: string,
    remote: string,
    _o: boolean,
    onProgress: (d: number, t: number) => void,
    _signal?: AbortSignal
  ): Promise<void> {
    const data = readFileSync(local);
    this.put(remote, data.toString());
    onProgress(data.length, data.length);
  }
  async download(
    remote: string,
    local: string,
    onProgress: (d: number, t: number) => void,
    mtime: Date,
    expected?: { size?: number; md5?: string },
    _signal?: AbortSignal
  ): Promise<void> {
    const f = this.files.get(remote);
    if (!f) throw new Error('404');
    this.downloads++;
    if (this.downloadError) throw this.downloadError;
    this.expectations.set(remote, expected);
    if (this.corrupt.has(remote)) throw new Error(`Download of ${remote} failed the md5 check`);
    mkdirSync(dirname(local), { recursive: true });
    writeFileSync(local, f.data);
    utimesSync(local, mtime, mtime);
    onProgress(f.data.length, f.data.length);
  }
  async remove(path: string, _signal?: AbortSignal): Promise<void> {
    if (this.dirs.has(path)) {
      for (const f of [...this.files.keys()]) if (f.startsWith(`${path}/`)) this.files.delete(f);
      for (const d of [...this.dirs])
        if (d === path || d.startsWith(`${path}/`)) this.dirs.delete(d);
    }
    this.files.delete(path);
    this.removed.push(path);
  }
}

describe('SyncEngine', () => {
  let tmp: string;
  let localDir: string;
  let db: SyncDB;
  let remote: FakeRemote;
  let engine: SyncEngine;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'syncengine-'));
    localDir = join(tmp, 'local');
    mkdirSync(localDir);
    db = new SyncDB(join(tmp, 'sync.db'));
    remote = new FakeRemote();
    remote.dirs.add('/Sync');
    const id = db.addSyncPair(localDir, '/Sync');
    engine = new SyncEngine(remote, db, {
      watch: false,
      settleMs: 0,
      minGapMs: 0,
      now: () => new Date(2026, 5, 7, 8, 9),
    });
    engine.configure({ id, localPath: localDir, remotePath: '/Sync' });
  });
  afterEach(() => {
    engine.stop();
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  const local = (rel: string): string => join(localDir, rel);
  const write = (rel: string, text: string, mtimeSec?: number): void => {
    mkdirSync(dirname(local(rel)), { recursive: true });
    writeFileSync(local(rel), text);
    if (mtimeSec) utimesSync(local(rel), mtimeSec, mtimeSec);
  };

  it('uploads new local files and downloads new remote files, then settles', async () => {
    write('up.txt', 'local');
    remote.put('/Sync/down.txt', 'remote');
    await engine.syncNow();
    expect(remote.files.get('/Sync/up.txt')?.data.toString()).toBe('local');
    expect(readFileSync(local('down.txt'), 'utf8')).toBe('remote');
    const p = engine.getProgress();
    expect(p).toMatchObject({ phase: 'paused', totalFiles: 2, doneFiles: 2, error: null });
    expect(p.lastSync).not.toBeNull();

    remote.removed.length = 0;
    await engine.syncNow();
    expect(engine.getProgress().totalFiles).toBe(0);
  });

  it('bounds parallel listings and downloads and counts concurrent progress once', async () => {
    for (let i = 0; i < 9; i++) remote.put(`/Sync/d${i}/a`, 'ab');
    let listing = 0,
      downloading = 0,
      maxLists = 0,
      maxDownloads = 0;
    const list = remote.list.bind(remote);
    const download = remote.download.bind(remote);
    const gates: Array<() => void> = [];
    let released = false;
    remote.list = async (...args) => {
      maxLists = Math.max(maxLists, ++listing);
      await new Promise<void>(resolve => setImmediate(resolve));
      listing--;
      return list(...args);
    };
    remote.download = async (...args) => {
      maxDownloads = Math.max(maxDownloads, ++downloading);
      args[2](1, 2);
      if (!released) await new Promise<void>(resolve => gates.push(resolve));
      downloading--;
      return download(...args);
    };
    const totals: number[] = [];
    engine.onProgress(p => totals.push(p.doneBytes));
    const syncRun = engine.syncNow();
    await new Promise<void>(resolve => {
      const wait = () => (downloading >= 3 ? resolve() : setTimeout(wait, 5));
      wait();
    });
    released = true;
    gates.splice(0).forEach(release => release());
    await syncRun;
    expect(remote.listCalls.filter(d => d === '/Sync')).toHaveLength(1);
    expect(maxLists).toBe(4);
    expect(maxDownloads).toBeGreaterThan(1);
    expect(maxDownloads).toBeLessThanOrEqual(3);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    expect(engine.getProgress()).toMatchObject({ doneFiles: 9, doneBytes: 18, failures: [] });
  });

  it('does not execute a partial plan when a concurrent listing fails', async () => {
    remote.put('/Sync/a/file', 'a');
    remote.put('/Sync/b/file', 'b');
    const list = remote.list.bind(remote);
    let finished = false;
    remote.list = async d => {
      if (d === '/Sync/a') throw new Error('offline');
      if (d === '/Sync/b') {
        await new Promise<void>(resolve => setImmediate(resolve));
        finished = true;
      }
      return list(d);
    };
    await engine.syncNow();
    expect(finished).toBe(true);
    expect(engine.getProgress().error).toContain('offline');
    expect(remote.downloads).toBe(0);
  });

  it('syncs nested folders in both directions, including empty ones', async () => {
    write('a/b/c.txt', 'deep');
    mkdirSync(local('emptyLocal'));
    remote.dirs.add('/Sync/emptyRemote');
    await engine.syncNow();
    expect(remote.files.has('/Sync/a/b/c.txt')).toBe(true);
    expect(remote.dirs.has('/Sync/emptyLocal')).toBe(true);
    expect(existsSync(local('emptyRemote'))).toBe(true);
  });

  it('propagates a local edit as an upload and a remote edit as a download', async () => {
    write('x.txt', 'v1', 1000);
    write('y.txt', 'v1', 1000);
    await engine.syncNow();

    write('x.txt', 'v2-local', 2000);
    remote.put('/Sync/y.txt', 'v2-remote');
    await engine.syncNow();
    expect(remote.files.get('/Sync/x.txt')?.data.toString()).toBe('v2-local');
    expect(readFileSync(local('y.txt'), 'utf8')).toBe('v2-remote');
  });

  it('keeps both versions when both sides changed', async () => {
    write('c.txt', 'base', 1000);
    await engine.syncNow();

    write('c.txt', 'LOCAL', 2000);
    remote.put('/Sync/c.txt', 'REMOTE');
    await engine.syncNow();

    expect(readFileSync(local('c.txt'), 'utf8')).toBe('REMOTE');
    const copy = readdirSync(localDir).find(n => n.includes('conflict copy'));
    expect(copy).toBe('c (conflict copy 2026-06-07 08-09).txt');
    expect(readFileSync(local(copy as string), 'utf8')).toBe('LOCAL');
    expect(engine.getProgress().conflicts).toBe(1);

    await engine.syncNow(); // the copy is then uploaded as a normal new file
    expect(remote.files.get(`/Sync/${copy}`)?.data.toString()).toBe('LOCAL');
  });

  it('propagates deletions both ways', async () => {
    write('gone-local.txt', 'a', 1000);
    write('gone-remote.txt', 'b', 1000);
    await engine.syncNow();

    rmSync(local('gone-local.txt'));
    remote.files.delete('/Sync/gone-remote.txt');
    await engine.syncNow();

    expect(remote.removed).toContain('/Sync/gone-local.txt');
    expect(existsSync(local('gone-remote.txt'))).toBe(false);
  });

  it('a file deleted on one side but edited on the other is restored, not deleted', async () => {
    write('keep.txt', 'v1', 1000);
    await engine.syncNow();
    rmSync(local('keep.txt'));
    remote.put('/Sync/keep.txt', 'edited remotely');
    await engine.syncNow();
    expect(readFileSync(local('keep.txt'), 'utf8')).toBe('edited remotely');
  });

  describe('downloads are verified against the Disk listing', () => {
    it('asks for the size and md5 the Disk reported', async () => {
      remote.put('/Sync/a.txt', 'hello');
      await engine.syncNow();
      expect(remote.expectations.get('/Sync/a.txt')).toEqual({
        size: 5,
        md5: createHash('md5').update('hello').digest('hex'),
      });
    });

    it('a download that fails verification is a failure: no file, nothing recorded, retried later', async () => {
      remote.put('/Sync/bad.txt', 'hello');
      remote.corrupt.add('/Sync/bad.txt');
      await engine.syncNow();
      expect(existsSync(local('bad.txt'))).toBe(false);
      expect(engine.getProgress().failures.join()).toContain('md5');
      remote.corrupt.clear();
      await engine.syncNow();
      expect(readFileSync(local('bad.txt'), 'utf8')).toBe('hello');
    });
  });

  describe('symbolic links are never followed', () => {
    it('does not treat a replacement link at the sync root as an empty folder', async () => {
      write('a.txt', 'a', 1000);
      await engine.syncNow();
      rmSync(localDir, { recursive: true });
      mkdirSync(join(tmp, 'outside'));
      symlinkSync(join(tmp, 'outside'), localDir, 'junction');
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
    });

    it('a synced file replaced by a link is left alone on the Disk, not deleted', async () => {
      write('doc.txt', 'v1', 1000);
      await engine.syncNow();
      rmSync(local('doc.txt'));
      write('../elsewhere.txt', 'outside', 1000);
      symlinkSync(join(tmp, 'elsewhere.txt'), local('doc.txt'));
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect(remote.files.has('/Sync/doc.txt')).toBe(true);
    });

    it('a synced folder replaced by a link keeps its files on the Disk', async () => {
      write('Photos/a.jpg', 'a', 1000);
      write('Photos/b.jpg', 'b', 1000);
      await engine.syncNow();
      rmSync(local('Photos'), { recursive: true });
      mkdirSync(join(tmp, 'outside'));
      symlinkSync(join(tmp, 'outside'), local('Photos'));
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect([...remote.files.keys()]).toContain('/Sync/Photos/a.jpg');
    });

    it('a link is never uploaded and never followed into', async () => {
      mkdirSync(join(tmp, 'outside'));
      writeFileSync(join(tmp, 'outside', 'secret.txt'), 'private');
      symlinkSync(join(tmp, 'outside'), local('escape'));
      symlinkSync(localDir, local('loop'));
      write('ok.txt', 'ok', 1000);
      await engine.syncNow();
      expect([...remote.files.keys()]).toEqual(['/Sync/ok.txt']);
    });
  });

  it('first sync into two already-identical folders transfers nothing', async () => {
    write('same.txt', 'identical');
    remote.put('/Sync/same.txt', 'identical');
    await engine.syncNow();
    expect(engine.getProgress().totalFiles).toBe(0);
    expect(readdirSync(localDir)).toEqual(['same.txt']);
  });

  it('first sync with different content on both sides is a conflict, nothing is lost', async () => {
    write('diff.txt', 'mine');
    remote.put('/Sync/diff.txt', 'theirs');
    await engine.syncNow();
    expect(readFileSync(local('diff.txt'), 'utf8')).toBe('theirs');
    expect(readdirSync(localDir).some(n => n.includes('conflict'))).toBe(true);
  });

  it('aborts without touching local files when the remote listing fails', async () => {
    write('safe.txt', 's', 1000);
    await engine.syncNow();
    remote.failList = true;
    await engine.syncNow();
    expect(engine.getProgress()).toMatchObject({ phase: 'error' });
    expect(engine.getProgress().error).toContain('503');
    expect(existsSync(local('safe.txt'))).toBe(true);
  });

  it('refuses a mass deletion', async () => {
    for (let i = 0; i < 12; i++) write(`f${i}.txt`, 'x', 1000);
    await engine.syncNow();
    for (const p of [...remote.files.keys()]) remote.files.delete(p); // remote suddenly "empty"
    await engine.syncNow();
    expect(engine.getProgress().error).toContain('Refusing to delete');
    expect(readdirSync(localDir)).toHaveLength(12);
  });

  describe('deleting everything locally (user report: "Refusing to delete 15 of 15")', () => {
    const seed = async (n = 15): Promise<void> => {
      for (let i = 0; i < n; i++) write(`f${i}.txt`, 'x', 1000);
      await engine.syncNow();
      expect(remote.files.size).toBe(n);
    };

    it('a deliberate bulk delete in Finder is carried to the Disk (trash), not refused', async () => {
      await seed();
      for (const n of readdirSync(localDir)) rmSync(local(n));
      await engine.syncNow();
      expect(engine.getProgress().error).toBeNull();
      expect(remote.files.size).toBe(0);
      expect(remote.removed).toHaveLength(15);
      expect(engine.getProgress().failures).toEqual([]);
    });

    it('but a vanished sync folder (unmounted / renamed) is still refused', async () => {
      await seed();
      rmSync(localDir, { recursive: true });
      await engine.syncNow();
      expect(engine.getProgress().error).toContain('Refusing to delete');
      await engine.syncNow();
      expect(existsSync(localDir)).toBe(false);
      expect(remote.removed).toEqual([]);
      expect(remote.files.size).toBe(15);
    });

    it('and the Disk listing suddenly empty is still refused', async () => {
      await seed();
      remote.files.clear();
      await engine.syncNow();
      expect(engine.getProgress().error).toContain('Refusing to delete');
      expect(readdirSync(localDir)).toHaveLength(15);
    });
  });

  it('reports per-file failures without stopping the rest', async () => {
    write('ok.txt', 'ok');
    write('bad.txt', 'bad');
    const realUpload = remote.upload.bind(remote);
    remote.upload = async (l, r, o, cb) => {
      if (r.endsWith('bad.txt')) throw new Error('507: no space');
      return realUpload(l, r, o, cb);
    };
    await engine.syncNow();
    expect(remote.files.has('/Sync/ok.txt')).toBe(true);
    const p = engine.getProgress();
    expect(p.failures).toEqual(['bad.txt: 507: no space']);
    expect(p.doneFiles).toBe(2);
  });

  it('ignores dotfiles and .part files', async () => {
    write('.hidden', 'h');
    write('half.part', 'p');
    write('real.txt', 'r');
    await engine.syncNow();
    expect([...remote.files.keys()]).toEqual(['/Sync/real.txt']);
  });

  it('emits progress with byte totals while running', async () => {
    write('a.bin', '12345');
    write('b.bin', '1234567890');
    const seen: number[] = [];
    engine.onProgress(p => {
      if (p.phase === 'syncing') seen.push(p.totalBytes);
    });
    await engine.syncNow();
    expect(seen.every(t => t === 15)).toBe(true);
    expect(engine.getProgress().doneBytes).toBe(15);
  });

  it('creates the remote root when it does not exist yet', async () => {
    remote.dirs.delete('/Sync');
    write('a.txt', 'a');
    await engine.syncNow();
    expect(remote.files.has('/Sync/a.txt')).toBe(true);
  });

  it('an upload the Disk does not show yet is not a failure; the real timestamp is adopted later', async () => {
    write('slow.txt', 'x');
    remote.statMisses = 1;
    await engine.syncNow();
    expect(engine.getProgress().failures).toEqual([]);
    expect(remote.files.has('/Sync/slow.txt')).toBe(true);
    await engine.syncNow(); // lists it now: adopted, nothing to transfer
    expect(engine.getProgress().totalFiles).toBe(0);
    await engine.syncNow();
    expect(engine.getProgress().totalFiles).toBe(0);
  });

  describe('regression: duplicate conflict copies (big file uploaded with dd)', () => {
    const copies = (): string[] => readdirSync(localDir).filter(n => n.includes('conflict'));

    it('a file whose upload is not yet visible/hashed on the Disk never turns into a conflict', async () => {
      write('asdf.bin', 'x'.repeat(5000));
      remote.statMisses = 100; // the Disk keeps answering 404 right after the upload
      remote.hideMd5 = true; // and has no md5 for it yet
      for (let i = 0; i < 4; i++) await engine.syncNow();
      expect(copies()).toEqual([]);
      expect(readdirSync(localDir)).toEqual(['asdf.bin']);
      expect([...remote.files.keys()]).toEqual(['/Sync/asdf.bin']);
      expect(engine.getProgress().failures).toEqual([]);
    });

    it('same size on both sides but the Disk has no md5 yet: wait, do not conflict', async () => {
      write('big.bin', 'same-size');
      remote.put('/Sync/big.bin', 'same-size');
      remote.hideMd5 = true;
      await engine.syncNow();
      expect(copies()).toEqual([]);
      expect(engine.getProgress().failures).toEqual([]);
      remote.hideMd5 = false; // hashing finished
      await engine.syncNow();
      expect(copies()).toEqual([]);
      expect(engine.getProgress().totalFiles).toBe(0);
    });

    it('a conflict on an existing conflict copy keeps one marker and a bounded name', async () => {
      const name = 'asdf (conflict copy 2026-11-03 13-36).bin';
      write(name, 'base', 1000);
      await engine.syncNow();
      write(name, 'LOCAL', 2000);
      remote.put(`/Sync/${name}`, 'REMOTE');
      await engine.syncNow();
      for (const n of copies()) {
        expect(n.match(/conflict copy/g)).toHaveLength(1);
        expect(n.length).toBeLessThan(80);
      }
    });

    it('the label follows the interface language, and a copy made in another language is not extended', async () => {
      const ruName = 'doc (конфликтная копия 2026-11-03 13-36).txt';
      write(ruName, 'base', 1000);
      await engine.syncNow();
      write(ruName, 'LOCAL', 2000);
      remote.put(`/Sync/${ruName}`, 'REMOTE');
      await engine.syncNow();
      for (const n of copies()) {
        expect(n.match(/conflict copy|конфликтная копия/g)).toHaveLength(1);
      }
      expect(copies().length).toBeGreaterThan(0);
    });

    it('uses the label it is given for new conflict copies', async () => {
      engine.stop();
      const ru = new SyncEngine(remote, db, {
        watch: false,
        settleMs: 0,
        minGapMs: 0,
        now: () => new Date(2026, 5, 7, 8, 9),
        conflictLabel: () => 'конфликтная копия',
      });
      ru.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      write('r.txt', 'base', 1000);
      await ru.syncNow();
      write('r.txt', 'LOCAL', 2000);
      remote.put('/Sync/r.txt', 'REMOTE');
      await ru.syncNow();
      expect(readdirSync(localDir)).toContain('r (конфликтная копия 2026-06-07 08-09).txt');
      ru.stop();
    });

    it('never recurses: repeated conflicts on the same file do not grow the name', async () => {
      write('c.txt', 'base', 1000);
      await engine.syncNow();
      for (let i = 0; i < 5; i++) {
        write('c.txt', `L${i}`, 2000 + i);
        remote.put('/Sync/c.txt', `R${i}`);
        await engine.syncNow();
        await engine.syncNow();
      }
      for (const n of readdirSync(localDir)) expect(n.length).toBeLessThan(80);
    });

    it('a file still being written is left alone until it settles', async () => {
      const slow = new SyncEngine(remote, db, { watch: false, settleMs: 60_000, minGapMs: 0 });
      slow.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      write('growing.bin', 'partial');
      await slow.syncNow();
      expect(remote.files.size).toBe(0);
      expect(slow.getProgress().failures).toEqual([]);
    });

    it('a file edited while it is being uploaded is re-uploaded, not conflicted', async () => {
      write('live.txt', 'v1', 1000);
      const realUpload = remote.upload.bind(remote);
      let first = true;
      remote.upload = async (l, r, o, cb) => {
        await realUpload(l, r, o, cb);
        if (first) {
          first = false;
          write('live.txt', 'v2-longer', 3000); // user keeps writing during the transfer
        }
      };
      await engine.syncNow();
      await engine.syncNow();
      await engine.syncNow();
      expect(copies()).toEqual([]);
      expect(remote.files.get('/Sync/live.txt')?.data.toString()).toBe('v2-longer');
    });
  });

  describe('console-created file, then app restart (user report)', () => {
    const copies = (): string[] => readdirSync(localDir).filter(n => n.includes('conflict'));
    const restart = (): SyncEngine => {
      engine.stop();
      const e = new SyncEngine(remote, db, {
        watch: false,
        settleMs: 0,
        minGapMs: 0,
        now: () => new Date(2026, 5, 7, 8, 9),
      });
      e.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      return e;
    };

    it('touch (empty) -> write -> restart -> many runs: no copies', async () => {
      write('asdf.txt', '', 1000); // `touch asdf.txt`
      await engine.syncNow();
      write('asdf.txt', 'a\n', 2000); // `echo a > asdf.txt`
      await engine.syncNow();
      const e2 = restart();
      for (let i = 0; i < 4; i++) await e2.syncNow();
      expect(copies()).toEqual([]);
      expect(remote.files.get('/Sync/asdf.txt')?.data.toString()).toBe('a\n');
    });

    it('same, but the Disk gives no md5 for empty files and lags on stat', async () => {
      remote.hideMd5 = true;
      remote.statMisses = 2;
      write('asdf.txt', '', 1000);
      await engine.syncNow();
      write('asdf.txt', 'a\n', 2000);
      await engine.syncNow();
      const e2 = restart();
      for (let i = 0; i < 4; i++) await e2.syncNow();
      expect(copies()).toEqual([]);
    });

    it('an empty file created in the console is uploaded once and then left alone', async () => {
      write('empty.txt', '', 1000);
      await engine.syncNow();
      const e2 = restart();
      await e2.syncNow();
      await e2.syncNow();
      expect(copies()).toEqual([]);
      expect(e2.getProgress().totalFiles).toBe(0);
      expect(remote.files.has('/Sync/empty.txt')).toBe(true);
    });
  });

  describe('damaged transfer must not start a conflict chain', () => {
    const copies = (): string[] => readdirSync(localDir).filter(n => n.includes('conflict'));

    it('a damaged upload is reported even if removing the bad copy fails as well', async () => {
      write('bad.txt', 'a\n', 1000);
      remote.upload = async (_l, r, _o, cb) => {
        remote.put(r, '');
        cb(0, 2);
      };
      remote.remove = async () => {
        throw new Error('503: busy');
      };
      await engine.syncNow();
      expect(engine.getProgress().failures[0]).toContain('Upload verification failed');
    });

    it('an upload that arrives truncated is rejected, removed, and retried — never turned into copies', async () => {
      write('asdf.txt', 'a\n', 1000);
      const realUpload = remote.upload.bind(remote);
      let broken = true;
      remote.upload = async (l, r, o, cb) => {
        if (broken) {
          remote.put(r, ''); // the Disk got an empty body
          cb(0, 2);
          return;
        }
        return realUpload(l, r, o, cb);
      };
      await engine.syncNow();
      expect(engine.getProgress().failures[0]).toContain('Upload verification failed');
      expect(remote.removed).toContain('/Sync/asdf.txt');
      await engine.syncNow();
      await engine.syncNow();
      expect(copies()).toEqual([]);
      expect(readFileSync(local('asdf.txt'), 'utf8')).toBe('a\n');

      broken = false; // the transport recovers
      await engine.syncNow();
      expect(copies()).toEqual([]);
      expect(remote.files.get('/Sync/asdf.txt')?.data.toString()).toBe('a\n');
      expect(engine.getProgress().failures).toEqual([]);
    });
  });

  describe('control and schedule', () => {
    const make = (opts: Partial<ConstructorParameters<typeof SyncEngine>[2]> = {}) => {
      const e = new SyncEngine(remote, db, { watch: false, settleMs: 0, minGapMs: 0, ...opts });
      e.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      return e;
    };

    it('start runs at once and stop pauses; start twice is a no-op', async () => {
      write('a.txt', 'a', 1000);
      expect(engine.isEnabled()).toBe(false);
      engine.start();
      engine.start();
      expect(engine.isEnabled()).toBe(true);
      await vi.waitFor(() => expect(remote.files.has('/Sync/a.txt')).toBe(true));
      engine.stop();
      expect(engine.isEnabled()).toBe(false);
      expect(engine.getProgress().phase).toBe('paused');
    });

    it('start without a configured pair does nothing; syncNow without a pair returns', async () => {
      const e = new SyncEngine(remote, db, { watch: false, minGapMs: 0 });
      e.start();
      expect(e.isEnabled()).toBe(false);
      await expect(e.syncNow()).resolves.toBeUndefined();
    });

    it('the timer repeats runs and picks up Disk changes', async () => {
      const e = make({ intervalMs: 30 });
      e.start();
      await vi.waitFor(() => expect(e.getProgress().lastSync).not.toBeNull());
      remote.put('/Sync/later.txt', 'later');
      await vi.waitFor(() => expect(existsSync(local('later.txt'))).toBe(true));
      e.stop();
    });

    it('a local change is noticed by the file watcher and synced', async () => {
      const e = make({ watch: true });
      e.start();
      await vi.waitFor(() => expect(e.getProgress().lastSync).not.toBeNull());
      await new Promise(r => setTimeout(r, 300)); // let chokidar finish its initial scan
      write('watched.txt', 'w');
      await vi.waitFor(() => expect(remote.files.has('/Sync/watched.txt')).toBe(true), {
        timeout: 8000,
      });
      e.stop();
    });

    it('a watcher that cannot start does not stop the engine', async () => {
      const spy = vi.spyOn(FsWatcher.prototype, 'start').mockImplementation(() => {
        throw new Error('no inotify');
      });
      const e = make({ watch: true });
      write('x.txt', 'x', 1000);
      e.start();
      await vi.waitFor(() => expect(remote.files.has('/Sync/x.txt')).toBe(true));
      e.stop();
      expect(logger.getEntries().some(l => l.msg.includes('file watcher failed'))).toBe(true);
      spy.mockRestore();
    });

    it('progress listeners can unsubscribe; getProgress returns a copy', async () => {
      const seen: string[] = [];
      const off = engine.onProgress(p => seen.push(p.phase));
      await engine.syncNow();
      expect(seen).toContain('scanning');
      off();
      const count = seen.length;
      await engine.syncNow();
      expect(seen).toHaveLength(count);
      const p = engine.getProgress();
      p.failures.push('x');
      expect(engine.getProgress().failures).toEqual([]);
    });

    it('configure(null) clears the pair and the last-sync time', async () => {
      await engine.syncNow();
      engine.configure(null);
      expect(engine.getProgress().lastSync).toBeNull();
      await expect(engine.syncNow()).resolves.toBeUndefined();
    });

    it('a run requested during a run is repeated once, not run in parallel', async () => {
      let active = 0;
      let maxActive = 0;
      const realList = remote.list.bind(remote);
      remote.list = async d => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise(r => setTimeout(r, 20));
        active--;
        return realList(d);
      };
      await Promise.all([engine.syncNow(), engine.syncNow(), engine.syncNow()]);
      expect(maxActive).toBe(1);
    });

    it('stopping while a retry of an unsettled file is waiting cancels that retry', async () => {
      const e = make({ settleMs: 60_000 });
      write('fresh.txt', 'fresh');
      e.start();
      await e.syncNow();
      e.stop();
      await new Promise(r => setTimeout(r, 50));
      expect(remote.files.has('/Sync/fresh.txt')).toBe(false);
    });

    it('says once that a run is queued behind the one in progress, however often it is asked', async () => {
      const e = make();
      let release!: () => void;
      const list = remote.list.bind(remote);
      let held = false;
      remote.list = (...args) => {
        if (held) return list(...args); // the repeated run goes through
        held = true;
        return new Promise(r => (release = () => void list(...args).then(r)));
      };
      logger.clear();
      const first = e.syncNow();
      await vi.waitFor(() => expect(release).toBeDefined());
      await e.syncNow();
      await e.syncNow();
      await e.syncNow();
      release();
      await first;
      const said = logger.getEntries().filter(l => l.msg.includes('will repeat once it ends'));
      expect(said).toHaveLength(1);
    });

    it('a failed file is reported with the cause that undici hides behind "fetch failed"', async () => {
      remote.put('/Sync/a.txt', 'a');
      const e = make();
      remote.download = async () => {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }),
        });
      };
      await e.syncNow();
      expect(e.getProgress().failures[0]).toBe('a.txt: fetch failed (ECONNRESET)');
    });

    it('files still being written are retried by themselves after the settle time', async () => {
      const e = make({ settleMs: 150 });
      write('fresh.txt', 'fresh'); // mtime = now
      e.start();
      await vi.waitFor(() => expect(remote.files.has('/Sync/fresh.txt')).toBe(true), {
        timeout: 5000,
      });
      e.stop();
    });
  });

  describe('first sight and bookkeeping', () => {
    it('a fresh file present on both sides is left alone (no conflict, no transfer)', async () => {
      const e = new SyncEngine(remote, db, { watch: false, settleMs: 60_000, minGapMs: 0 });
      e.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      write('both.txt', 'same');
      remote.put('/Sync/both.txt', 'same');
      await e.syncNow();
      expect(readdirSync(localDir)).toEqual(['both.txt']);
      expect(e.getProgress().totalFiles).toBe(0);
    });

    it('same size and same md5: adopted without a transfer', async () => {
      write('same.txt', 'abcd', 1000);
      remote.put('/Sync/same.txt', 'abcd');
      await engine.syncNow();
      expect(readdirSync(localDir)).toEqual(['same.txt']);
      expect(db.getSyncStates(db.getPairs()[0]!.id).has('same.txt')).toBe(true);
    });

    it('same size but different content is a conflict (both versions kept)', async () => {
      write('diff.txt', 'aaaa', 1000);
      remote.put('/Sync/diff.txt', 'bbbb');
      await engine.syncNow();
      expect(readdirSync(localDir).filter(n => n.includes('conflict'))).toHaveLength(1);
      expect(readFileSync(local('diff.txt'), 'utf8')).toBe('bbbb');
    });

    it('a file gone from both sides is forgotten', async () => {
      write('gone.txt', 'g', 1000);
      await engine.syncNow();
      const id = db.getPairs()[0]!.id;
      expect(db.getSyncStates(id).has('gone.txt')).toBe(true);
      rmSync(local('gone.txt'));
      remote.files.delete('/Sync/gone.txt');
      await engine.syncNow();
      expect(db.getSyncStates(id).has('gone.txt')).toBe(false);
    });

    it('a local file that disappears during the post-upload check does not fail the upload', async () => {
      write('vanish.txt', 'vv', 1000);
      remote.upload = async (l, r) => {
        remote.put(r, ''); // damaged on the Disk …
        rmSync(l); // … but the local file is gone too, so the size check cannot be trusted
      };
      await engine.syncNow();
      expect(engine.getProgress().failures).toEqual([]);
    });
  });

  describe('folders follow deletions, like files do', () => {
    /** A synced folder `d` holding `a.txt`, present on both sides, with its state recorded. */
    const synced = async (): Promise<void> => {
      remote.put('/Sync/d/a.txt', 'a');
      await engine.syncNow();
      expect(existsSync(local('d/a.txt'))).toBe(true);
    };

    it('a folder deleted on the Disk goes away locally with its synced files', async () => {
      await synced();
      await remote.remove('/Sync/d');
      await engine.syncNow();
      expect(existsSync(local('d'))).toBe(false);
      expect(engine.getProgress()).toMatchObject({ error: null, failures: [] });
    });

    it('never recreates a missing sync root even below the mass deletion threshold', async () => {
      await synced();
      rmSync(localDir, { recursive: true });
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect(existsSync(localDir)).toBe(false);
    });

    it('detects an addition to the parent while checking a child without a revision', async () => {
      remote.put('/Sync/d/sub/b', 'v');
      await synced();
      rmSync(local('d'), { recursive: true });
      const list = remote.list.bind(remote);
      let calls = 0;
      remote.list = async p => {
        if (p === '/Sync/d/sub' && ++calls === 2) remote.put('/Sync/d/new', 'new');
        return list(p);
      };
      await engine.syncNow();
      expect(remote.files.has('/Sync/d/new')).toBe(true);
      expect(remote.removed).toEqual([]);
    });

    it('cancels a delete when the local folder returns during verification', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      remote.revision = async () => {
        mkdirSync(local('d'), { recursive: true });
        return 10;
      };
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect(engine.getProgress().failures.join()).toContain('Local deletion not confirmed');
    });

    it('refuses a subtree if a planned file is missing from the final listing', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      remote.revision = async () => {
        remote.files.delete('/Sync/d/a.txt');
        return 10;
      };
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect(engine.getProgress().failures.join()).toContain('Folder contents changed');
    });

    it('keeps a file replaced by a remote folder after the scan', async () => {
      await synced();
      rmSync(local('d/a.txt'));
      const list = remote.list.bind(remote);
      remote.list = async p => {
        const page = await list(p);
        if (p === '/Sync/d') {
          remote.files.delete('/Sync/d/a.txt');
          remote.put('/Sync/d/a.txt/new', 'new');
        }
        return page;
      };
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
    });

    it('cancels the deletion if the Disk revision changes during verification', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      remote.revision = async () => ++remote.revisionCalls;
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect(engine.getProgress().failures).toHaveLength(1);
      remote.revision = async () => 10;
      await engine.syncNow();
      expect(remote.removed).toEqual(['/Sync/d']);
    });

    it('rolls back all sync state and sends no DELETE on a SQLite failure', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      const id = db.getPairs()[0]!.id;
      const before = db.getSyncStates(id);
      const remove = db.removeSyncState.bind(db);
      vi.spyOn(db, 'removeSyncState').mockImplementation((pair, rel) => {
        if (rel === 'd/a.txt') throw new Error('disk full');
        remove(pair, rel);
      });
      await engine.syncNow();
      expect(engine.getProgress().failures).toHaveLength(1);
      expect(db.getSyncStates(id)).toEqual(before);
      expect(remote.removed).toEqual([]);
    });

    it('downloads a surviving file instead of repeating an uncertain deletion', async () => {
      await synced();
      rmSync(local('d/a.txt'));
      const remove = vi.spyOn(remote, 'remove').mockRejectedValueOnce(new Error('timeout'));
      await engine.syncNow();
      await engine.syncNow();
      expect(remove).toHaveBeenCalledTimes(1);
      expect(readFileSync(local('d/a.txt'), 'utf8')).toBe('a');
    });

    it('does not delete a restored folder after losing the response and restarting', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      const snapshot = new Map(remote.files);
      const remove = remote.remove.bind(remote);
      remote.remove = async p => {
        await remove(p);
        throw new Error('response lost');
      };
      await engine.syncNow();
      expect(engine.getProgress().failures).toHaveLength(1);
      remote.remove = remove;
      remote.dirs.add('/Sync/d');
      remote.files = snapshot;
      engine.stop();
      db.close();
      db = new SyncDB(join(tmp, 'sync.db'));
      engine = new SyncEngine(remote, db, { watch: false, minGapMs: 0 });
      engine.configure(db.getPairs()[0]!);
      await engine.syncNow();
      expect(remote.removed).toEqual(['/Sync/d']);
      expect(readFileSync(local('d/a.txt'), 'utf8')).toBe('a');
    });

    it('trashes a synced subtree in one request and forgets all descendants', async () => {
      remote.put('/Sync/d/sub/b.txt', 'b');
      await synced();
      remote.removed.length = 0;
      rmSync(local('d'), { recursive: true });
      await engine.syncNow();
      expect(remote.dirs.has('/Sync/d')).toBe(false);
      expect(remote.files.has('/Sync/d/a.txt')).toBe(false);
      expect(remote.removed).toEqual(['/Sync/d']);
      expect(db.getSyncStates(db.getPairs()[0]!.id).size).toBe(0);
      remote.put('/Sync/d/sub/b.txt', 'b');
      await engine.syncNow();
      expect(readFileSync(local('d/sub/b.txt'), 'utf8')).toBe('b');
    });

    it('keeps the whole subtree if the final listing finds an ignored file', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      remote.put('/Sync/d/.hidden', 'keep');
      await engine.syncNow();
      expect(remote.removed).toEqual([]);
      expect(engine.getProgress().failures).toHaveLength(1);
    });

    it('nested folders go deepest first', async () => {
      remote.put('/Sync/p/q/f.txt', 'f');
      await engine.syncNow();
      await remote.remove('/Sync/p');
      await engine.syncNow();
      expect(existsSync(local('p'))).toBe(false);
    });

    it('a folder deleted on both sides is simply forgotten, never created again', async () => {
      remote.dirs.add('/Sync/e');
      await engine.syncNow();
      expect(existsSync(local('e'))).toBe(true);
      remote.dirs.delete('/Sync/e');
      rmSync(local('e'), { recursive: true });
      remote.mkdirCalls.length = 0;
      await engine.syncNow();
      await engine.syncNow();
      expect(existsSync(local('e'))).toBe(false);
      expect(remote.mkdirCalls).toEqual([]);
      expect(remote.dirs.has('/Sync/e')).toBe(false);
    });

    it('a file added on the Disk to a folder deleted locally keeps the folder (nothing is lost)', async () => {
      await synced();
      rmSync(local('d'), { recursive: true });
      remote.put('/Sync/d/new.txt', 'n');
      await engine.syncNow();
      expect(readFileSync(local('d/new.txt'), 'utf8')).toBe('n');
      expect(remote.files.has('/Sync/d/new.txt')).toBe(true);
      expect(remote.dirs.has('/Sync/d')).toBe(true);
    });

    it('a file added locally to a folder deleted on the Disk keeps it, and the folder is made again on the Disk', async () => {
      await synced();
      await remote.remove('/Sync/d');
      write('d/mine.txt', 'm');
      remote.mkdirCalls.length = 0;
      await engine.syncNow();
      expect(remote.mkdirCalls).toContain('/Sync/d');
      expect(remote.files.get('/Sync/d/mine.txt')?.data.toString()).toBe('m');
      expect(existsSync(local('d/mine.txt'))).toBe(true);
      expect(existsSync(local('d/a.txt'))).toBe(false); // that one was deleted on the Disk
    });

    it('a folder that still holds a hidden file of the user is kept, and not recreated on the Disk', async () => {
      await synced();
      write('d/.env', 'secret');
      await remote.remove('/Sync/d');
      await engine.syncNow();
      await engine.syncNow();
      expect(readFileSync(local('d/.env'), 'utf8')).toBe('secret');
      expect(remote.dirs.has('/Sync/d')).toBe(false);
      expect(engine.getProgress().failures).toEqual([]);
    });

    it('a folder that was never synced before is created, not deleted', async () => {
      mkdirSync(local('fresh'));
      remote.dirs.add('/Sync/other');
      await engine.syncNow();
      expect(remote.dirs.has('/Sync/fresh')).toBe(true);
      expect(existsSync(local('other'))).toBe(true);
    });
  });

  describe('flat file list and the schedule of full scans', () => {
    let rootDir: string;
    const makeRoot = (opts: Partial<ConstructorParameters<typeof SyncEngine>[2]> = {}) => {
      rootDir = join(tmp, 'disk-root');
      mkdirSync(rootDir, { recursive: true });
      const id = db.addSyncPair(rootDir, '/');
      const e = new SyncEngine(remote, db, { watch: false, settleMs: 0, minGapMs: 0, ...opts });
      e.configure({ id, localPath: rootDir, remotePath: '/' });
      return e;
    };
    const inRoot = (rel: string): string => join(rootDir, rel);
    const resetCalls = (): void => {
      remote.listCalls = [];
      remote.mkdirCalls = [];
      remote.flatCalls = 0;
    };

    it('the first run walks the folders, the next ones read the flat list only', async () => {
      remote.put('/a/x.txt', 'x');
      remote.put('/b/y.txt', 'y');
      const e = makeRoot();
      await e.syncNow();
      expect(remote.flatCalls).toBe(0);
      expect(remote.listCalls).toEqual(expect.arrayContaining(['/', '/a', '/b']));
      resetCalls();
      await e.syncNow();
      expect(remote.listCalls).toEqual([]);
      expect(remote.flatCalls).toBe(1);
      expect(e.getProgress()).toMatchObject({ error: null, totalFiles: 0 });
    });

    it('new and changed files on the Disk are found without listing a single folder', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      resetCalls();
      remote.put('/a/new.txt', 'n');
      remote.put('/a/x.txt', 'x2');
      await e.syncNow();
      expect(readFileSync(inRoot('a/new.txt'), 'utf8')).toBe('n');
      expect(readFileSync(inRoot('a/x.txt'), 'utf8')).toBe('x2');
      expect(remote.listCalls).toEqual([]);
    });

    it('an empty folder seen by the full scan is not asked for again', async () => {
      remote.dirs.add('/empty');
      const e = makeRoot();
      await e.syncNow();
      expect(existsSync(inRoot('empty'))).toBe(true);
      resetCalls();
      await e.syncNow();
      expect(remote.mkdirCalls).toEqual([]);
      expect(e.getProgress().failures).toEqual([]);
    });

    it('an empty local folder is created on the Disk once, not on every run', async () => {
      const e = makeRoot();
      mkdirSync(inRoot('fresh'));
      await e.syncNow();
      expect(remote.mkdirCalls).toContain('/fresh');
      resetCalls();
      await e.syncNow();
      expect(remote.mkdirCalls).toEqual([]);
      expect(e.getProgress().failures).toEqual([]);
    });

    describe('the revision of the Disk: nothing changed there, nothing is asked', () => {
      /** An engine that has done its walk and one flat run, with the Disk at revision 10. */
      const settled = async (opts: Parameters<typeof makeRoot>[0] = {}) => {
        remote.put('/a.txt', 'a');
        remote.revisionValue = 10;
        const e = makeRoot(opts);
        await e.syncNow(); // the first run walks the folders
        await e.syncNow(); // the first flat run reads the list and remembers it
        return e;
      };

      it('the same revision: the list is not read again, and the run still works', async () => {
        const e = await settled();
        resetCalls();
        await e.syncNow();
        await e.syncNow();
        expect(remote.flatCalls).toBe(0);
        expect(remote.listCalls).toEqual([]);
        expect(existsSync(inRoot('a.txt'))).toBe(true);
        expect(e.getProgress()).toMatchObject({ error: null, failures: [] });
      });

      it('local changes are still carried over while the Disk stands still', async () => {
        const e = await settled();
        resetCalls();
        writeFileSync(inRoot('mine.txt'), 'mine');
        await e.syncNow();
        expect(remote.files.has('/mine.txt')).toBe(true);
      });

      it('another client changed something: the revision moved, the list is read, the change arrives', async () => {
        const e = await settled();
        resetCalls();
        remote.put('/theirs.txt', 'theirs');
        remote.revisionValue = 11;
        await e.syncNow();
        expect(remote.flatCalls).toBe(1);
        expect(existsSync(inRoot('theirs.txt'))).toBe(true);
        await e.syncNow(); // and then it stands again
        expect(remote.flatCalls).toBe(1);
      });

      it('a deletion by another client is seen as well', async () => {
        const e = await settled();
        remote.files.delete('/a.txt');
        remote.revisionValue = 11;
        await e.syncNow();
        expect(existsSync(inRoot('a.txt'))).toBe(false);
      });

      it('our own upload never hides a change of another client made at the same time', async () => {
        const e = await settled();
        writeFileSync(inRoot('mine.txt'), 'mine');
        await e.syncNow(); // we write to the Disk: what we remembered of it is dropped
        remote.put('/theirs.txt', 'theirs'); // another client; the counter stays at a value we know
        resetCalls();
        await e.syncNow(); // after our own write the list is read once more, whatever the revision
        expect(remote.flatCalls).toBe(1);
        expect(existsSync(inRoot('theirs.txt'))).toBe(true);
        await e.syncNow();
        expect(remote.flatCalls).toBe(1); // and now it stands
      });

      it('our own deletion and new folder also make the next run read the list', async () => {
        const e = await settled();
        rmSync(inRoot('a.txt'));
        mkdirSync(inRoot('d'));
        await e.syncNow();
        expect(remote.files.has('/a.txt')).toBe(false);
        remote.put('/theirs.txt', 'theirs');
        resetCalls();
        await e.syncNow();
        expect(remote.flatCalls).toBe(1);
        expect(existsSync(inRoot('theirs.txt'))).toBe(true);
      });

      it('a change made while the list was being read is not lost: the revision read before it is kept', async () => {
        remote.put('/a.txt', 'a');
        remote.revisionValue = 10;
        const e = makeRoot();
        await e.syncNow();
        remote.afterList = () => {
          remote.put('/late.txt', 'late'); // another client, after our list was cut
          remote.revisionValue = 11;
          remote.afterList = undefined;
        };
        await e.syncNow(); // lists at revision 10; the late change is not in that list
        expect(existsSync(inRoot('late.txt'))).toBe(false);
        await e.syncNow(); // revision 11 ≠ 10: read again
        expect(existsSync(inRoot('late.txt'))).toBe(true);
      });

      it('a list with a file whose md5 is not ready yet is not trusted', async () => {
        remote.put('/a.txt', 'a');
        remote.revisionValue = 10;
        remote.hideMd5 = true;
        const e = makeRoot();
        await e.syncNow();
        await e.syncNow();
        resetCalls();
        await e.syncNow();
        expect(remote.flatCalls).toBe(1); // read again although the revision stands
      });

      it('"Sync now" and the changes made in the file manager still read the whole tree', async () => {
        const e = await settled();
        resetCalls();
        await e.syncNow({ immediate: true });
        expect(remote.listCalls.length).toBeGreaterThan(0);
        resetCalls();
        e.invalidateRemote();
        await e.syncNow();
        expect(remote.listCalls.length).toBeGreaterThan(0);
      });

      it('the walk by the timer is kept: the same revision does not postpone it', async () => {
        const e = await settled({ fullScanMs: 5 });
        await new Promise(r => setTimeout(r, 20));
        resetCalls();
        await e.syncNow();
        expect(remote.listCalls.length).toBeGreaterThan(0);
      });

      it('an empty folder made on the Disk is found by the walk, as before', async () => {
        const e = await settled();
        remote.dirs.add('/empty-new'); // the revision does not move for this
        resetCalls();
        await e.syncNow();
        expect(existsSync(inRoot('empty-new'))).toBe(false);
        await e.syncNow({ immediate: true });
        expect(existsSync(inRoot('empty-new'))).toBe(true);
      });

      it.each([
        ['reports no revision', (r: typeof remote) => (r.revisionValue = undefined)],
        ['fails to report it', (r: typeof remote) => (r.failRevision = true)],
      ])('behaves as before when the Disk %s', async (_why, breakIt) => {
        const e = await settled();
        breakIt(remote);
        resetCalls();
        remote.put('/theirs.txt', 'theirs');
        await e.syncNow();
        expect(remote.flatCalls).toBe(1);
        expect(existsSync(inRoot('theirs.txt'))).toBe(true);
        expect(e.getProgress()).toMatchObject({ error: null, failures: [] });
      });

      it('a Disk without the revision call at all is read every time, as before', async () => {
        const plain = remote as unknown as { revision?: unknown };
        const saved = plain.revision;
        plain.revision = undefined;
        remote.put('/a.txt', 'a');
        const e = makeRoot();
        await e.syncNow();
        await e.syncNow();
        resetCalls();
        await e.syncNow();
        expect(remote.flatCalls).toBe(1);
        plain.revision = saved;
      });
    });

    describe('empty folders, which the flat list cannot show', () => {
      it('does not trash a subtree changed after the flat scan', async () => {
        remote.put('/d/a.txt', 'original');
        const e = makeRoot();
        await e.syncNow();
        rmSync(inRoot('d'), { recursive: true });
        remote.afterList = () => remote.put('/d/a.txt', 'modified');
        await e.syncNow();
        expect(remote.removed).toEqual([]);
        expect(e.getProgress().failures).toHaveLength(1);
        remote.afterList = undefined;
        await e.syncNow();
        expect(readFileSync(inRoot('d/a.txt'), 'utf8')).toBe('modified');
      });

      it('an empty folder deleted locally is deleted on the Disk by the very next flat run', async () => {
        remote.dirs.add('/empty');
        const e = makeRoot();
        await e.syncNow();
        resetCalls();
        rmSync(inRoot('empty'), { recursive: true });
        await e.syncNow();
        expect(remote.dirs.has('/empty')).toBe(false);
        expect(remote.listCalls).toEqual(['/empty']); // verify only the deletion candidate
        expect(e.getProgress()).toMatchObject({ error: null, failures: [] });
      });

      it('an empty folder deleted on the Disk is deleted locally by the very next flat run', async () => {
        remote.dirs.add('/empty');
        const e = makeRoot();
        await e.syncNow();
        resetCalls();
        remote.dirs.delete('/empty');
        await e.syncNow();
        expect(existsSync(inRoot('empty'))).toBe(false);
        expect(remote.listCalls).toEqual([]);
        expect(remote.mkdirCalls).toEqual([]);
      });

      it('one that is still there on both sides is left alone, whatever the check says', async () => {
        remote.dirs.add('/empty');
        const e = makeRoot();
        await e.syncNow();
        await e.syncNow();
        expect(existsSync(inRoot('empty'))).toBe(true);
        remote.stat = async () => {
          throw new Error('503: down');
        };
        rmSync(inRoot('empty'), { recursive: true });
        await e.syncNow();
        expect(remote.dirs.has('/empty')).toBe(true); // not an answer: nothing deleted
        expect(existsSync(inRoot('empty'))).toBe(false); // and not made again either
        expect(e.getProgress().failures).toEqual([]);
      });

      it('a local folder that holds a file is not deleted because the Disk copy is gone', async () => {
        remote.dirs.add('/empty');
        const e = makeRoot();
        await e.syncNow();
        remote.dirs.delete('/empty');
        writeFileSync(inRoot('empty/mine.txt'), 'm');
        await e.syncNow();
        expect(readFileSync(inRoot('empty/mine.txt'), 'utf8')).toBe('m');
        expect(remote.files.get('/empty/mine.txt')?.data.toString()).toBe('m');
      });

      it('at most 25 empty folders are checked per run; the rest wait for the full scan', async () => {
        for (let i = 0; i < 30; i++) remote.dirs.add(`/e${i}`);
        const e = makeRoot();
        await e.syncNow();
        let stats = 0;
        const real = remote.stat.bind(remote);
        remote.stat = async (p: string, sig?: AbortSignal) => {
          stats++;
          return real(p, sig);
        };
        await e.syncNow();
        expect(stats).toBe(25);
      });
    });

    it('a folder found on both sides without a record is adopted, and left alone when its files vanish', async () => {
      const e = makeRoot();
      await e.syncNow(); // the first run walks the tree (empty)
      remote.put('/d/x.txt', 'same');
      mkdirSync(inRoot('d'));
      writeFileSync(inRoot('d/x.txt'), 'same');
      await e.syncNow();
      expect(db.getSyncStates(db.getPairs().at(-1)!.id).get('d')?.isDir).toBe(true);
      await remote.remove('/d');
      await e.syncNow();
      expect(existsSync(inRoot('d'))).toBe(true); // the folder waits for the next full scan
      await e.syncNow({ immediate: true }); // a full scan decides
      expect(existsSync(inRoot('d'))).toBe(false);
    });

    it('a file missing from the flat list is deleted locally only after the Disk confirms it is gone', async () => {
      remote.put('/a/x.txt', 'x');
      remote.put('/a/y.txt', 'y');
      const e = makeRoot();
      await e.syncNow();
      remote.hiddenFromFlat.add('/a/x.txt'); // still on the Disk, only missing from the list
      await e.syncNow();
      expect(existsSync(inRoot('a/x.txt'))).toBe(true);
      remote.files.delete('/a/y.txt'); // really gone
      await e.syncNow();
      expect(existsSync(inRoot('a/y.txt'))).toBe(false);
      expect(existsSync(inRoot('a/x.txt'))).toBe(true);
    });

    it('a failed confirmation keeps the file and reports the failure', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      remote.hiddenFromFlat.add('/a/x.txt');
      remote.stat = async () => {
        throw new Error('503: down');
      };
      await e.syncNow();
      expect(existsSync(inRoot('a/x.txt'))).toBe(true);
      expect(e.getProgress().failures.join()).toContain('503');
    });

    it('the whole tree is read again after fullScanMs', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot({ fullScanMs: 100 });
      await e.syncNow();
      resetCalls();
      await new Promise(r => setTimeout(r, 150));
      await e.syncNow();
      expect(remote.listCalls.length).toBeGreaterThan(0);
      expect(remote.flatCalls).toBe(0);
    });

    it('"Sync now" reads the whole tree', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      resetCalls();
      await e.syncNow({ immediate: true });
      expect(remote.listCalls.length).toBeGreaterThan(0);
      expect(remote.flatCalls).toBe(0);
    });

    it('configuring again starts with a full scan', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      e.configure({ id: db.getPairs().at(-1)!.id, localPath: rootDir, remotePath: '/' });
      resetCalls();
      await e.syncNow();
      expect(remote.listCalls.length).toBeGreaterThan(0);
    });

    it('goes back to walking the folders when the Disk refuses the flat list (400), and stays there', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      resetCalls();
      remote.failFlat = new Error('400: limit too large');
      remote.put('/a/n.txt', 'n');
      await e.syncNow();
      expect(remote.flatCalls).toBe(1);
      expect(remote.listCalls.length).toBeGreaterThan(0);
      expect(readFileSync(inRoot('a/n.txt'), 'utf8')).toBe('n');
      expect(e.getProgress().error).toBeNull();
      resetCalls();
      await e.syncNow();
      expect(remote.flatCalls).toBe(0);
      expect(remote.listCalls.length).toBeGreaterThan(0);
    });

    it('any other failure of the flat list ends the run: nothing is deleted on a guess', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      remote.failFlat = new Error('503: down');
      await e.syncNow();
      expect(e.getProgress()).toMatchObject({ phase: 'error' });
      expect(e.getProgress().error).toContain('503');
      expect(existsSync(inRoot('a/x.txt'))).toBe(true);
    });

    it('a sync folder that is not the whole Disk always walks its folders', async () => {
      remote.put('/Sync/a.txt', 'a');
      await engine.syncNow();
      await engine.syncNow();
      expect(remote.flatCalls).toBe(0);
    });

    it('a folder deleted on the Disk and locally is not brought back by the cached folder list', async () => {
      remote.dirs.add('/gone');
      const e = makeRoot();
      await e.syncNow();
      expect(existsSync(inRoot('gone'))).toBe(true);
      remote.dirs.delete('/gone');
      rmSync(inRoot('gone'), { recursive: true });
      resetCalls();
      await e.syncNow(); // a flat run
      await e.syncNow();
      expect(remote.flatCalls).toBe(2);
      expect(existsSync(inRoot('gone'))).toBe(false);
      expect(remote.mkdirCalls).toEqual([]);
    });

    it('a folder known only from the cache is never created again by a flat run', async () => {
      remote.dirs.add('/cached');
      const e = makeRoot();
      await e.syncNow();
      rmSync(inRoot('cached'), { recursive: true });
      remote.dirs.delete('/cached'); // gone on both sides
      resetCalls();
      await e.syncNow();
      await e.syncNow();
      expect(existsSync(inRoot('cached'))).toBe(false);
      expect(remote.mkdirCalls).toEqual([]);
    });

    it('starts a full scan after restore but respects pause', async () => {
      const e = makeRoot();
      e.start();
      try {
        await vi.waitFor(() => expect(e.getProgress().lastSync).not.toBeNull());
        remote.dirs.add('/restored');
        e.invalidateRemote(true);
        await vi.waitFor(() => expect(existsSync(inRoot('restored'))).toBe(true));
      } finally {
        e.stop();
      }
      const sync = vi.spyOn(e, 'syncNow');
      e.invalidateRemote(true);
      expect(sync).not.toHaveBeenCalled();
    });

    it('invalidateRemote makes the next run read the whole tree', async () => {
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      remote.dirs.add('/fresh');
      e.invalidateRemote();
      resetCalls();
      await e.syncNow();
      expect(remote.listCalls.length).toBeGreaterThan(0);
      expect(existsSync(inRoot('fresh'))).toBe(true);
    });

    it('files in hidden folders stay out, as in the folder walk', async () => {
      remote.put('/.cache/a.txt', 'h');
      remote.put('/a/x.txt', 'x');
      const e = makeRoot();
      await e.syncNow();
      await e.syncNow();
      expect(existsSync(inRoot('.cache'))).toBe(false);
      expect(existsSync(inRoot('a/x.txt'))).toBe(true);
    });
  });

  describe('pausing cancels requests and transfers in flight', () => {
    const make = (opts: Partial<ConstructorParameters<typeof SyncEngine>[2]> = {}) => {
      const e = new SyncEngine(remote, db, { watch: false, settleMs: 0, minGapMs: 0, ...opts });
      e.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      return e;
    };
    /** Never responds; fails with the signal's reason once it fires. */
    const hang = (seen: { signal?: AbortSignal }) => (signal?: AbortSignal) =>
      new Promise<never>((_resolve, reject) => {
        seen.signal = signal;
        signal?.addEventListener('abort', () => reject(signal.reason));
      });

    it('a listing in flight is cancelled and the run ends as paused, not as an error', async () => {
      const e = make();
      const seen: { signal?: AbortSignal } = {};
      remote.list = (_dir, signal) => hang(seen)(signal);
      const run = e.syncNow();
      await vi.waitFor(() => expect(seen.signal).toBeDefined());
      e.stop();
      await run;
      expect(seen.signal!.aborted).toBe(true);
      expect(e.getProgress()).toMatchObject({ phase: 'paused', error: null, failures: [] });
    });

    it('a download in flight is cancelled and is not reported as a failed file', async () => {
      remote.put('/Sync/a.txt', 'a');
      const e = make();
      const seen: { signal?: AbortSignal } = {};
      remote.download = (_r, _l, _p, _m, _e, signal) => hang(seen)(signal);
      const run = e.syncNow();
      await vi.waitFor(() => expect(seen.signal).toBeDefined());
      e.stop();
      await run;
      expect(e.getProgress()).toMatchObject({ phase: 'paused', error: null, failures: [] });
      expect(e.getProgress().lastSync).toBeNull();
      expect(existsSync(local('a.txt'))).toBe(false);
    });

    it('every request of a run carries the same cancellation signal', async () => {
      remote.put('/Sync/gone.txt', 'g');
      const e = make();
      await e.syncNow();
      rmSync(local('gone.txt'));
      write('up.txt', 'u');
      mkdirSync(local('newdir'));
      remote.put('/Sync/down.txt', 'd');
      const signals: Record<string, unknown> = {};
      const realList = remote.list.bind(remote);
      const realStat = remote.stat.bind(remote);
      const realMkdir = remote.mkdir.bind(remote);
      const realUpload = remote.upload.bind(remote);
      const realDownload = remote.download.bind(remote);
      const realRemove = remote.remove.bind(remote);
      remote.list = (d, s) => ((signals.list = s), realList(d, s));
      remote.stat = (p, s) => ((signals.stat = s), realStat(p, s));
      remote.mkdir = (p, s) => ((signals.mkdir = s), realMkdir(p, s));
      remote.upload = (l, r, o, cb, s) => ((signals.upload = s), realUpload(l, r, o, cb, s));
      remote.download = (r, l, cb, m, x, s) => (
        (signals.download = s),
        realDownload(r, l, cb, m, x, s)
      );
      remote.remove = (p, s) => ((signals.remove = s), realRemove(p, s));
      await e.syncNow();
      for (const name of ['list', 'stat', 'mkdir', 'upload', 'download', 'remove']) {
        expect(signals[name], name).toBeInstanceOf(AbortSignal);
      }
      expect(new Set(Object.values(signals)).size).toBe(1);
    });

    it('a run waiting out the pause between runs does not start after the pause button', async () => {
      const e = make({ minGapMs: 300 });
      await e.syncNow();
      let scans = 0;
      e.onProgress(p => {
        if (p.phase === 'scanning') scans++;
      });
      const second = e.syncNow();
      await new Promise(r => setTimeout(r, 50));
      e.stop();
      await second;
      expect(scans).toBe(0);
    });

    it('a full Disk (507) is not held back: the next run tries again at once', async () => {
      write('big.bin', 'x');
      const e = make({ retryBaseMs: 60_000 });
      let tries = 0;
      remote.upload = async () => {
        tries++;
        throw new Error('507: there is not enough free space on the Disk');
      };
      await e.syncNow();
      await e.syncNow();
      expect(tries).toBe(2);
      expect(e.getProgress().failures.join()).not.toContain('next try in');
    });
  });

  describe('pauses between runs and backoff after server errors', () => {
    const make = (opts: Partial<ConstructorParameters<typeof SyncEngine>[2]> = {}) => {
      const e = new SyncEngine(remote, db, { watch: false, settleMs: 0, minGapMs: 0, ...opts });
      e.configure({ id: db.getPairs()[0]!.id, localPath: localDir, remotePath: '/Sync' });
      return e;
    };
    const serverError = (status: number): Error => new Error(`${status}: server trouble`);

    it('a run requested during a run starts only after the minimum pause', async () => {
      const e = make({ minGapMs: 200, intervalMs: 60_000 });
      const idleAt: number[] = [];
      const scanAt: number[] = [];
      e.onProgress(p => {
        if (p.phase === 'idle') idleAt.push(Date.now());
        if (p.phase === 'scanning') scanAt.push(Date.now());
      });
      e.start();
      await e.syncNow(); // lands while the first run is in progress: one repeat, after the pause
      await vi.waitFor(() => expect(scanAt.length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
      await vi.waitFor(() => expect(e.getProgress().phase).toBe('idle')); // the repeat has ended
      e.stop();
      expect(scanAt[1]! - idleAt[0]!).toBeGreaterThanOrEqual(190);
    });

    it('a manual run starts at once, not after the pause', async () => {
      const e = make({ minGapMs: 5000 });
      await e.syncNow();
      const began = Date.now();
      await e.syncNow({ immediate: true });
      expect(Date.now() - began).toBeLessThan(1000);
    });

    it('a manual run cuts a pause that is already running short', async () => {
      const e = make({ minGapMs: 5000, intervalMs: 60_000 });
      let scans = 0;
      e.onProgress(p => {
        if (p.phase === 'scanning') scans++;
      });
      e.start();
      await e.syncNow(); // joins the first run: one repeat, held for the pause
      await vi.waitFor(() => expect(e.getProgress().phase).toBe('idle'));
      await new Promise(r => setTimeout(r, 100)); // the repeat is now waiting
      expect(scans).toBe(1);
      await e.syncNow({ immediate: true }); // wakes it
      await vi.waitFor(() => expect(scans).toBe(2), { timeout: 1000 });
      await vi.waitFor(() => expect(e.getProgress().phase).toBe('idle')); // the run has ended
      e.stop();
    });

    it('the poll timer firing during a long run does not queue another run at once', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>(resolve => (release = resolve));
      const realList = remote.list.bind(remote);
      remote.list = async d => {
        await gate;
        return realList(d);
      };
      const e = make({ intervalMs: 300 });
      let scans = 0;
      e.onProgress(p => {
        if (p.phase === 'scanning') scans++;
      });
      e.start();
      await new Promise(r => setTimeout(r, 350)); // a tick falls inside the blocked run
      release();
      await new Promise(r => setTimeout(r, 100)); // the run ends; the next tick is not due yet
      expect(scans).toBe(1);
      e.stop();
    });

    it('a file the Disk responds with 5xx for is not requested again before its delay, which doubles', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const e = make({ retryBaseMs: 1000, retryMaxMs: 3000 });
        remote.put('/Sync/a.txt', 'a');
        remote.downloadError = serverError(500);
        await e.syncNow();
        expect(remote.downloads).toBe(1);
        expect(e.getProgress().failures).toHaveLength(1);

        await e.syncNow(); // at once: no request, still reported as failed
        expect(remote.downloads).toBe(1);
        expect(e.getProgress().failures).toHaveLength(1);

        vi.advanceTimersByTime(1001);
        await e.syncNow(); // first delay (1 s) is over
        expect(remote.downloads).toBe(2);
        vi.advanceTimersByTime(1500);
        await e.syncNow(); // the second delay is 2 s
        expect(remote.downloads).toBe(2);
        vi.advanceTimersByTime(600);
        await e.syncNow();
        expect(remote.downloads).toBe(3);
        vi.advanceTimersByTime(2500);
        await e.syncNow(); // the third would be 4 s, capped at 3 s: not yet
        expect(remote.downloads).toBe(3);
        vi.advanceTimersByTime(600);
        await e.syncNow();
        expect(remote.downloads).toBe(4);
      } finally {
        vi.useRealTimers();
      }
    });

    it('pausing stops a run in flight before the next folder is listed', async () => {
      remote.put('/Sync/a/x.txt', 'x');
      remote.put('/Sync/b/y.txt', 'y');
      const e = make();
      const listed: string[] = [];
      const realList = remote.list.bind(remote);
      remote.list = async d => {
        listed.push(d);
        const out = await realList(d);
        if (d === '/Sync') e.stop(); // the user unticks sync right after the first listing
        return out;
      };
      await e.syncNow();
      expect(listed).not.toContain('/Sync/a');
      expect(listed).not.toContain('/Sync/b');
      expect(remote.downloads).toBe(0);
      expect(e.getProgress().phase).toBe('paused');
      expect(e.getProgress().error).toBeNull(); // a pause is not an error
      expect(existsSync(local('a/x.txt'))).toBe(false); // nothing is planned from a half-read tree
    });

    it('pausing stops a run in flight after the current file', async () => {
      for (const n of ['a', 'b', 'c']) remote.put(`/Sync/${n}.txt`, n);
      const e = make();
      const realDownload = remote.download.bind(remote);
      remote.download = async (...args) => {
        await realDownload(...args);
        e.stop();
      };
      await e.syncNow();
      expect(remote.downloads).toBe(1);
      expect(e.getProgress().phase).toBe('paused');
      expect(e.getProgress().lastSync).toBeNull(); // an interrupted run is not a finished sync
    });

    it('a manual run after a pause is not cancelled by it', async () => {
      for (const n of ['a', 'b']) remote.put(`/Sync/${n}.txt`, n);
      const e = make();
      const realDownload = remote.download.bind(remote);
      let first = true;
      remote.download = async (...args) => {
        await realDownload(...args);
        if (first) e.stop();
        first = false;
      };
      await e.syncNow();
      expect(remote.downloads).toBe(1);
      await e.syncNow({ immediate: true });
      expect(remote.downloads).toBe(2);
    });

    it('"Sync now" during a run does not queue a second full scan behind it', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>(resolve => (release = resolve));
      const realList = remote.list.bind(remote);
      remote.list = async d => {
        await gate;
        return realList(d);
      };
      const e = make();
      let scans = 0;
      e.onProgress(p => {
        if (p.phase === 'scanning') scans++;
      });
      e.start();
      await new Promise(r => setTimeout(r, 50));
      await e.syncNow({ immediate: true });
      await e.syncNow({ immediate: true });
      release();
      await vi.waitFor(() => expect(e.getProgress().phase).toBe('idle'));
      await new Promise(r => setTimeout(r, 100)); // a queued repeat would have begun by now
      e.stop();
      expect(scans).toBe(1);
    });

    it('429 is backed off too, and a success clears the delay', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const e = make({ retryBaseMs: 1000 });
        remote.put('/Sync/a.txt', 'a');
        remote.downloadError = serverError(429);
        await e.syncNow();
        await e.syncNow();
        expect(remote.downloads).toBe(1);

        remote.downloadError = null;
        vi.advanceTimersByTime(1001);
        await e.syncNow();
        expect(readFileSync(local('a.txt'), 'utf8')).toBe('a');
        expect(e.getProgress().failures).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('other failures (404, a failed checksum) are retried on every run, without a delay', async () => {
      const e = make({ retryBaseMs: 60_000 });
      remote.put('/Sync/a.txt', 'a');
      remote.downloadError = new Error('404: gone');
      await e.syncNow();
      await e.syncNow();
      expect(remote.downloads).toBe(2);
    });
  });
});
