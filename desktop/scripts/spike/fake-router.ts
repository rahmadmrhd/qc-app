// biome-ignore-all lint/correctness/noVoidTypeReturn: penangan tiruan memakai `return send(...)` agar ringkas
// Router palsu untuk tes spike (BUKAN produk, tidak pernah menyambung ke perangkat nyata): REST bergaya
// RouterOS v7 (node:http) dan SSH/SFTP (ssh2 Server) di 127.0.0.1, berbagi satu keadaan berkas. Bentuk respons
// mengikuti pengetahuan umum RouterOS (nilai berupa string, `.id` seperti `*1A`, DELETE 204, galat
// `{error,message,detail}`); perilaku asli yang menentukan tetap hasil spike di perangkat nyata.

import { generateKeyPairSync } from 'node:crypto';
import {
  createServer,
  type Server as HttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import {
  type AuthContext,
  type Connection,
  Server,
  type ServerChannel,
  type SFTPWrapper,
  utils,
} from 'ssh2';

type Obj = Record<string, unknown>;

/**
 * Tulis properti milik `obj` sendiri, apa pun namanya (termasuk `__proto__`/`constructor`/`prototype`), tanpa
 * pernah memanggil setter prototipe bawaan: `obj[k] = v` biasa memanggil setter itu bila `k` kebetulan nama
 * properti warisan, sedangkan `defineProperty` selalu memakai `[[DefineOwnProperty]]`.
 */
function setOwn(obj: Obj, key: string, value: unknown): void {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

export interface FakeRouterOptions {
  user?: string;
  password?: string;
  /** Apakah /temp sudah ada (bawaan ya). */
  tempExists?: boolean;
  /** REST menamai berkas dengan awalan `flash/`. */
  flashPrefix?: boolean;
  /** SFTP rename ke nama yang ada menimpa (bawaan: ditolak, SFTP v3). */
  renameOverwrites?: boolean;
  /** SFTP menjawab FAILURE umum (bukan NO_SUCH_FILE) untuk unlink/rmdir berkas yang tak ada. */
  genericMissingErrors?: boolean;
  /** REST menolak field protocol-mode pada bridge. */
  rejectProtocolMode?: boolean;
  /** Paksa PUT pada jalur tertentu gagal dengan status ini. */
  failPut?: (path: string) => number | undefined;
  /** Exec `/export` gagal. */
  exportFails?: boolean;
  /** MAC (bentuk RouterOS) host yang terlihat di tabel host bridge. */
  hostMacs?: string[];
  /**
   * Efek permintaan REST tetap terjadi, tetapi responsnya hilang: `destroy` memutus soket, `hang` tidak pernah
   * menjawab (klien kena batas waktu). Dipanggil per permintaan.
   */
  dropResponse?: (method: string, path: string) => 'destroy' | 'hang' | undefined;
  /** MKDIR SFTP yang jalurnya memuat `match` dijawab setelah `ms` (efek baru terjadi setelah jeda itu). */
  mkdirDelay?: { match: string; ms: number };
  /** Sambungan SSH diputus setelah sekian WRITE SFTP. */
  dropSshAfterWrites?: number;
  /** Tiap WRITE SFTP dijawab setelah jeda ini (unggahan lambat). */
  writeDelayMs?: number;
  /** Dipanggil pada tiap WRITE SFTP (nomor urut dari 1). */
  onWrite?: (count: number) => void;
}

export interface FakeRouter {
  restPort: number;
  sshPort: number;
  /** Semua permintaan REST yang masuk. */
  requests: { method: string; path: string; body?: unknown }[];
  /** Tambah objek ke koleksi (mis. sisa lama); mengembalikan `.id`. */
  add(path: string, obj: Obj): string;
  /** Isi koleksi. */
  rows(path: string): Obj[];
  /** Nama berkas/folder (tanpa awalan /) di keadaan berkas. */
  fileNames(): string[];
  fileData(name: string): Buffer | undefined;
  /** Memutus sambungan SSH. */
  dropSsh(): void;
  close(): Promise<void>;
}

const WRITABLE = new Set([
  'interface/bridge',
  'ip/address',
  'ip/pool',
  'ip/firewall/nat',
  'system/script',
  'file',
]);

/** Nama field yang diterima PUT (buat) dan PATCH (ubah) per koleksi; RouterOS menolak field tak dikenal. */
const ALLOWED_FIELDS: Record<string, readonly string[]> = {
  'interface/bridge': ['name', 'comment', 'protocol-mode', 'disabled'],
  'ip/address': ['address', 'interface', 'comment', 'disabled'],
  'ip/pool': ['name', 'ranges', 'comment'],
  'ip/firewall/nat': ['chain', 'action', 'out-interface', 'disabled', 'comment'],
  'system/script': ['name', 'source', 'comment'],
  file: ['name', 'contents', 'type'],
};

function seedCollections(hostMacs: string[]): Map<string, Obj[]> {
  const m = new Map<string, Obj[]>();
  m.set('system/package', [{ '.id': '*1', name: 'routeros', version: '7.22.2' }]);
  m.set('interface', [
    { '.id': '*2', name: 'ether1', type: 'ether' },
    { '.id': '*3', name: 'BridgeAll', type: 'bridge' },
  ]);
  m.set('interface/ethernet', [
    { '.id': '*2', name: 'ether1', 'mac-address': '00:0C:42:00:00:01' },
  ]);
  m.set('interface/bridge', [{ '.id': '*3', name: 'BridgeAll', disabled: 'false' }]);
  m.set('interface/bridge/port', [{ '.id': '*4', interface: 'ether1', bridge: 'BridgeAll' }]);
  m.set(
    'interface/bridge/host',
    hostMacs.map((mac, i) => ({
      '.id': `*${10 + i}`,
      'mac-address': mac,
      'on-interface': 'ether3',
      bridge: 'BridgeAll',
    })),
  );
  m.set('ip/address', [{ '.id': '*5', address: '192.168.88.2/24', interface: 'BridgeAll' }]);
  m.set('ip/pool', [{ '.id': '*6', name: 'ALL', ranges: '192.168.88.10-192.168.88.20' }]);
  m.set('ip/dhcp-server', [{ '.id': '*7', name: 'All', interface: 'BridgeAll' }]);
  m.set('ip/dhcp-server/network', []);
  m.set('ip/dhcp-server/lease', []);
  m.set('ip/firewall/nat', []);
  m.set('ip/neighbor', [
    { '.id': '*8', address: '192.168.88.3', 'mac-address': 'AA:AA:AA:AA:AA:03', identity: 'x' },
  ]);
  m.set('ip/service', [
    { '.id': '*9', name: 'www', port: '80', disabled: 'false' },
    { '.id': '*A', name: 'ssh', port: '22', disabled: 'false' },
  ]);
  m.set(
    'ip/arp',
    hostMacs.map((mac, i) => ({
      '.id': `*${20 + i}`,
      address: `192.168.88.${100 + i}`,
      'mac-address': mac,
    })),
  );
  m.set('ip/route', []);
  m.set('system/script', []);
  m.set('user', [
    {
      '.id': '*B',
      name: 'admin',
      group: 'full',
      password: 'RAHASIA-JANGAN-BOCOR',
      'last-logged-in': 'x',
    },
  ]);
  return m;
}

const OBJECTS: Record<string, Obj> = {
  'system/resource': {
    version: '7.22.2 (stable)',
    'board-name': 'RB850Gx2',
    'architecture-name': 'powerpc',
    cpu: 'PowerPC',
    uptime: '1d',
    'free-memory': '90000000',
    'total-memory': '128000000',
    'free-hdd-space': '90000000',
    'total-hdd-space': '128000000',
  },
  'system/identity': { name: 'Country Lock - 03' },
  'system/routerboard': { model: 'RB850Gx2', 'current-firmware': '7.22' },
  'system/device-mode': { mode: 'advanced', fetch: 'true', 'ssh-exec': 'true', scheduler: 'true' },
  'system/clock': { time: '10:00:00', date: '2026-12-06' },
};

let hostKeyPem: string | undefined;
function hostKey(): string {
  hostKeyPem ??= generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  return hostKeyPem;
}

const normalizePath = (p: string): string => p.replace(/^\/+/, '').replace(/\/+$/, '');
const parentOf = (key: string): string =>
  key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '';

interface FsEntry {
  id: string;
  type: 'file' | 'directory';
  data: Buffer;
}

export function startFakeRouter(options: FakeRouterOptions = {}): Promise<FakeRouter> {
  const user = options.user ?? 'admin';
  const password = options.password ?? '';
  const collections = seedCollections(options.hostMacs ?? ['AA:BB:CC:DD:EE:FF']);
  const fs = new Map<string, FsEntry>();
  let counter = 0x100;
  const newId = (): string => `*${(counter++).toString(16).toUpperCase()}`;
  // Id berkas di RouterOS 7 berbentuk `**<alfanumerik 32>` (bukan `*HEX`); tiruan ini meniru bentuk itu.
  const newFileId = (): string =>
    `**${(counter++).toString(36).padStart(4, '0')}${'AbCdEfGhIjKlMnOpQrStUvWxYz012345'.slice(0, 28)}`;
  if (options.tempExists !== false)
    fs.set('temp', { id: newFileId(), type: 'directory', data: Buffer.alloc(0) });
  const requests: FakeRouter['requests'] = [];
  const sshConnections = new Set<Connection>();

  const restName = (key: string): string => `${options.flashPrefix ? 'flash/' : ''}${key}`;
  const fileRows = (): Obj[] =>
    [...fs.entries()].map(([key, entry]) => ({
      '.id': entry.id,
      name: restName(key),
      type: entry.type === 'directory' ? 'directory' : key.endsWith('.rsc') ? 'script' : 'file',
      size: String(entry.data.length),
      // Daftar /file nyata dapat memuat isi berkas kecil; tiruan ini sengaja ikut memuatnya (uji kebocoran).
      ...(entry.type === 'file' && entry.data.length < 4096
        ? { contents: entry.data.toString('utf8') }
        : {}),
    }));
  const fileKeyOfRestName = (name: string): string =>
    normalizePath(options.flashPrefix ? name.replace(/^flash\//, '') : name);

  // ---- REST ----
  const send = (res: ServerResponse, status: number, body?: unknown): void => {
    if (body === undefined) {
      res.writeHead(status).end();
      return;
    }
    const text = JSON.stringify(body);
    res
      .writeHead(status, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(text),
      })
      .end(text);
  };
  const bad = (res: ServerResponse, detail: string): void =>
    send(res, 400, { error: 400, message: 'Bad Request', detail });
  const notFound = (res: ServerResponse): void =>
    send(res, 404, { error: 404, message: 'Not Found' });
  const asString = (v: unknown): unknown => (typeof v === 'boolean' ? String(v) : v);

  function create(path: string, body: Obj, res: ServerResponse): void {
    for (const key of Object.keys(body)) {
      if (!ALLOWED_FIELDS[path]?.includes(key)) return bad(res, `unknown parameter ${key}`);
    }
    if (path === 'file') {
      const name = typeof body.name === 'string' ? body.name : '';
      if (name === '') return bad(res, 'missing required parameter name');
      const key = fileKeyOfRestName(name);
      if (fs.has(key)) return bad(res, 'failure: file already exists');
      const entry: FsEntry = {
        id: newFileId(),
        type: body.type === 'directory' ? 'directory' : 'file',
        data: Buffer.from(typeof body.contents === 'string' ? body.contents : '', 'utf8'),
      };
      fs.set(key, entry);
      return send(res, 200, { '.id': entry.id, name, type: entry.type });
    }
    const list = collections.get(path) as Obj[];
    if (path !== 'ip/firewall/nat' && path !== 'ip/address') {
      if (typeof body.name !== 'string' || body.name === '')
        return bad(res, 'missing required parameter name');
      if (list.some((r) => r.name === body.name))
        return bad(res, 'failure: already have such name');
    }
    if (path === 'interface/bridge' && options.rejectProtocolMode && 'protocol-mode' in body) {
      return bad(res, 'unknown parameter protocol-mode');
    }
    if (path === 'ip/address') {
      if (typeof body.address !== 'string' || typeof body.interface !== 'string')
        return bad(res, 'missing required parameter');
      const iface = collections.get('interface/bridge') as Obj[];
      if (!iface.some((r) => r.name === body.interface))
        return bad(res, `input does not match any value of interface`);
    }
    const obj: Obj = {
      '.id': newId(),
      ...Object.fromEntries(Object.entries(body).map(([k, v]) => [k, asString(v)])),
    };
    if ('disabled' in obj)
      obj.disabled = obj.disabled === 'yes' || obj.disabled === 'true' ? 'true' : 'false';
    else obj.disabled = 'false';
    list.push(obj);
    send(res, 200, obj);
  }

  function handleRest(req: IncomingMessage, res: ServerResponse, raw: string): void {
    const expected = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
    if (req.headers.authorization !== expected)
      return send(res, 401, { error: 401, message: 'Unauthorized' });
    const url = new URL(req.url ?? '/', 'http://x');
    const rest = url.pathname.replace(/^\/rest\//, '');
    let body: Obj | undefined;
    if (raw !== '') {
      try {
        body = JSON.parse(raw) as Obj;
      } catch {
        return bad(res, 'invalid json');
      }
    }
    const method = req.method ?? 'GET';
    requests.push({ method, path: url.pathname, body });
    const idMatch = /^(.*)\/(\*[0-9A-F]+|\*\*[A-Za-z0-9_+=-]{8,})$/.exec(rest);
    const path = idMatch ? (idMatch[1] as string) : rest;
    const id = idMatch?.[2];

    if (method === 'GET' && !id) {
      if (path === 'file') return send(res, 200, fileRows());
      if (OBJECTS[path]) return send(res, 200, OBJECTS[path]);
      const list = collections.get(path);
      if (!list) return notFound(res);
      return send(res, 200, list);
    }
    if (!WRITABLE.has(path) && !(method === 'GET' && id)) return notFound(res);
    if (method === 'PUT' && !id) {
      const forced = options.failPut?.(`/rest/${path}`);
      if (forced)
        return send(res, forced, {
          error: forced,
          message: 'Internal Server Error',
          detail: 'dipaksa tes',
        });
      return create(path, body ?? {}, res);
    }
    if (id) {
      if (path === 'file') {
        const key = [...fs.entries()].find(([, e]) => e.id === id)?.[0];
        if (!key) return notFound(res);
        const entry = fs.get(key) as FsEntry;
        if (method === 'GET') {
          return send(res, 200, {
            '.id': id,
            name: restName(key),
            type: entry.type,
            size: String(entry.data.length),
            ...(entry.type === 'file' && entry.data.length < 4096
              ? { contents: entry.data.toString('utf8') }
              : {}),
          });
        }
        if (method === 'DELETE') {
          if ([...fs.keys()].some((k) => parentOf(k) === key))
            return bad(res, 'failure: directory not empty');
          fs.delete(key);
          return send(res, 204);
        }
        return bad(res, 'tidak didukung');
      }
      const list = collections.get(path);
      const row = list?.find((r) => r['.id'] === id);
      if (!list || !row) return notFound(res);
      if (method === 'GET') return send(res, 200, row);
      if (method === 'PATCH') {
        for (const key of Object.keys(body ?? {})) {
          if (!ALLOWED_FIELDS[path]?.includes(key)) return bad(res, `unknown parameter ${key}`);
        }
        for (const [k, v] of Object.entries(body ?? {})) setOwn(row, k, asString(v));
        return send(res, 200, row);
      }
      if (method === 'DELETE') {
        if (path === 'interface/bridge') {
          const used = (collections.get('ip/address') as Obj[]).some(
            (a) => a.interface === row.name,
          );
          if (used) return bad(res, 'failure: bridge still has addresses');
        }
        list.splice(list.indexOf(row), 1);
        return send(res, 204);
      }
    }
    return bad(res, 'tidak didukung');
  }

  const http: HttpServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const drop = options.dropResponse?.(
        req.method ?? 'GET',
        new URL(req.url ?? '/', 'http://x').pathname,
      );
      if (!drop) return handleRest(req, res, Buffer.concat(chunks).toString('utf8'));
      const sink = {
        writeHead: () => sink,
        end: () => {
          if (drop === 'destroy') req.socket.destroy();
        },
      };
      handleRest(req, sink as unknown as ServerResponse, Buffer.concat(chunks).toString('utf8'));
    });
  });

  // ---- SSH + SFTP ----
  const STATUS = utils.sftp.STATUS_CODE;
  const OPEN_MODE = utils.sftp.OPEN_MODE;

  const missingStatus = options.genericMissingErrors ? STATUS.FAILURE : STATUS.NO_SUCH_FILE;

  let writeCount = 0;

  function serveSftp(sftp: SFTPWrapper, conn: Connection): void {
    const handles = new Map<string, { key: string; dir: boolean; listed: boolean }>();
    let hc = 0;
    const attrsOf = (entry: FsEntry) => ({
      mode: entry.type === 'directory' ? 0o040755 : 0o100644,
      uid: 0,
      gid: 0,
      size: entry.data.length,
      atime: 0,
      mtime: 0,
    });
    const keyOf = (p: string): string => normalizePath(p);

    sftp.on('REALPATH', (reqid, p) => {
      const name = p === '.' ? '/' : p;
      sftp.name(reqid, [
        {
          filename: name,
          longname: name,
          attrs: { mode: 0o040755, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 },
        },
      ]);
    });
    const stat = (reqid: number, p: string): void => {
      const key = keyOf(p);
      if (key === '')
        return sftp.attrs(reqid, { mode: 0o040755, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 });
      const entry = fs.get(key);
      if (entry) sftp.attrs(reqid, attrsOf(entry));
      else sftp.status(reqid, STATUS.NO_SUCH_FILE);
    };
    sftp.on('STAT', stat);
    sftp.on('LSTAT', stat);
    sftp.on('FSTAT', (reqid, handle) => {
      const h = handles.get(handle.toString());
      if (!h) return sftp.status(reqid, STATUS.FAILURE);
      stat(reqid, h.key);
    });
    sftp.on('MKDIR', (reqid, p) => {
      const key = keyOf(p);
      const run = (): void => {
        if (fs.has(key)) return sftp.status(reqid, STATUS.FAILURE);
        const parent = parentOf(key);
        if (parent !== '' && fs.get(parent)?.type !== 'directory')
          return sftp.status(reqid, STATUS.NO_SUCH_FILE);
        fs.set(key, { id: newFileId(), type: 'directory', data: Buffer.alloc(0) });
        sftp.status(reqid, STATUS.OK);
      };
      if (options.mkdirDelay && p.includes(options.mkdirDelay.match)) {
        setTimeout(run, options.mkdirDelay.ms);
      } else {
        run();
      }
    });
    sftp.on('RMDIR', (reqid, p) => {
      const key = keyOf(p);
      const entry = fs.get(key);
      if (entry?.type !== 'directory') return sftp.status(reqid, missingStatus);
      if ([...fs.keys()].some((k) => parentOf(k) === key))
        return sftp.status(reqid, STATUS.FAILURE);
      fs.delete(key);
      sftp.status(reqid, STATUS.OK);
    });
    sftp.on('REMOVE', (reqid, p) => {
      const key = keyOf(p);
      const entry = fs.get(key);
      if (!entry || entry.type === 'directory') return sftp.status(reqid, missingStatus);
      fs.delete(key);
      sftp.status(reqid, STATUS.OK);
    });
    sftp.on('RENAME', (reqid, from, to) => {
      const a = keyOf(from);
      const b = keyOf(to);
      const entry = fs.get(a);
      if (!entry) return sftp.status(reqid, STATUS.NO_SUCH_FILE);
      if (fs.has(b) && !options.renameOverwrites) return sftp.status(reqid, STATUS.FAILURE);
      fs.delete(a);
      fs.set(b, entry);
      sftp.status(reqid, STATUS.OK);
    });
    sftp.on('OPENDIR', (reqid, p) => {
      const key = keyOf(p);
      if (key !== '' && fs.get(key)?.type !== 'directory')
        return sftp.status(reqid, STATUS.NO_SUCH_FILE);
      hc += 1;
      handles.set(String(hc), { key, dir: true, listed: false });
      sftp.handle(reqid, Buffer.from(String(hc)));
    });
    sftp.on('READDIR', (reqid, handle) => {
      const h = handles.get(handle.toString());
      if (!h?.dir || h.listed) return sftp.status(reqid, STATUS.EOF);
      h.listed = true;
      const names = [...fs.entries()]
        .filter(([k]) => parentOf(k) === h.key)
        .map(([k, e]) => {
          const filename = k.slice(k.lastIndexOf('/') + 1);
          return { filename, longname: filename, attrs: attrsOf(e) };
        });
      if (names.length === 0) return sftp.status(reqid, STATUS.EOF);
      sftp.name(reqid, names);
    });
    sftp.on('OPEN', (reqid, p, flags) => {
      const key = keyOf(p);
      if ((flags & OPEN_MODE.WRITE) !== 0) {
        const parent = parentOf(key);
        if (parent !== '' && fs.get(parent)?.type !== 'directory')
          return sftp.status(reqid, STATUS.NO_SUCH_FILE);
        if ((flags & OPEN_MODE.TRUNC) !== 0 || !fs.has(key)) {
          fs.set(key, { id: fs.get(key)?.id ?? newFileId(), type: 'file', data: Buffer.alloc(0) });
        }
      } else if (fs.get(key)?.type !== 'file') {
        return sftp.status(reqid, STATUS.NO_SUCH_FILE);
      }
      hc += 1;
      handles.set(String(hc), { key, dir: false, listed: false });
      sftp.handle(reqid, Buffer.from(String(hc)));
    });
    sftp.on('WRITE', (reqid, handle, offset, data) => {
      writeCount += 1;
      options.onWrite?.(writeCount);
      if (options.dropSshAfterWrites !== undefined && writeCount > options.dropSshAfterWrites) {
        conn.end();
        return;
      }
      const h = handles.get(handle.toString());
      const entry = h ? fs.get(h.key) : undefined;
      if (!h || !entry) return sftp.status(reqid, STATUS.FAILURE);
      const next = Buffer.alloc(Math.max(entry.data.length, offset + data.length));
      entry.data.copy(next);
      data.copy(next, offset);
      entry.data = next;
      if (options.writeDelayMs)
        setTimeout(() => sftp.status(reqid, STATUS.OK), options.writeDelayMs);
      else sftp.status(reqid, STATUS.OK);
    });
    sftp.on('READ', (reqid, handle, offset, length) => {
      const h = handles.get(handle.toString());
      const entry = h ? fs.get(h.key) : undefined;
      if (!entry || offset >= entry.data.length) return sftp.status(reqid, STATUS.EOF);
      sftp.data(reqid, entry.data.subarray(offset, offset + length));
    });
    sftp.on('CLOSE', (reqid, handle) => {
      handles.delete(handle.toString());
      sftp.status(reqid, STATUS.OK);
    });
  }

  function execCommand(command: string, stream: ServerChannel): void {
    const exported = /^\/export file=(\S+)$/.exec(command);
    if (exported && !options.exportFails) {
      fs.set(`${exported[1]}.rsc`, {
        id: newFileId(),
        type: 'file',
        data: Buffer.from(
          '# jan/01/1970 by RouterOS 7.22.2\n/interface bridge\nadd name=BridgeAll\n',
        ),
      });
      stream.exit(0);
    } else if (exported) {
      stream.write('failure: tidak bisa ekspor\r\n');
      stream.exit(0);
    } else {
      stream.write(`bad command name ${command.split(/\s+/)[0] ?? ''} (line 1 column 1)\r\n`);
      stream.exit(0);
    }
    stream.end();
  }

  const ssh = new Server({ hostKeys: [hostKey()] }, (conn) => {
    sshConnections.add(conn);
    conn.on('error', () => {});
    conn.on('close', () => sshConnections.delete(conn));
    conn.on('authentication', (ctx: AuthContext) => {
      if (
        ctx.username === user &&
        (ctx.method === 'none'
          ? password === ''
          : ctx.method === 'password' && ctx.password === password)
      ) {
        ctx.accept();
      } else {
        ctx.reject(['password']);
      }
    });
    conn.on('ready', () => {
      conn.on('session', (accept) => {
        const session = accept();
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec();
          stream.resume();
          execCommand(info.command, stream);
        });
        session.on('sftp', (acceptSftp) => serveSftp(acceptSftp(), conn));
      });
    });
  });

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      ssh.once('error', reject);
      ssh.listen(0, '127.0.0.1', () => {
        const restAddr = http.address();
        const sshAddr = ssh.address();
        if (!restAddr || typeof restAddr === 'string' || !sshAddr || typeof sshAddr === 'string') {
          reject(new Error('router palsu tidak mendapat port'));
          return;
        }
        resolve({
          restPort: restAddr.port,
          sshPort: sshAddr.port,
          requests,
          add: (path, obj) => {
            const id = path === 'file' ? newFileId() : newId();
            if (path === 'file') {
              fs.set(fileKeyOfRestName(String(obj.name)), {
                id,
                type: obj.type === 'directory' ? 'directory' : 'file',
                data: Buffer.from(typeof obj.contents === 'string' ? obj.contents : '', 'utf8'),
              });
            } else {
              const list = collections.get(path) ?? [];
              collections.set(path, list);
              list.push({ '.id': id, ...obj });
            }
            return id;
          },
          rows: (path) => (path === 'file' ? fileRows() : (collections.get(path) ?? [])),
          fileNames: () => [...fs.keys()],
          fileData: (name) => fs.get(normalizePath(name))?.data,
          dropSsh: () => {
            for (const c of sshConnections) c.end();
          },
          close: () =>
            new Promise<void>((done) => {
              for (const c of sshConnections) c.end();
              http.closeAllConnections();
              http.close(() => ssh.close(() => done()));
            }),
        });
      });
    });
  });
}
