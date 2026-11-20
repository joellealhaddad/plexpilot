/*
 * Tiny JSON-file data store.
 *
 * - One file per collection in DATA_DIR (users.json, buildings.json, ...).
 * - Reads come from an in-memory copy loaded at startup (fast, simple).
 * - Writes are SERIALIZED (one at a time through a promise chain) and ATOMIC
 *   (write to a temp file, then rename). rename() replaces the file in one
 *   step, so a crash mid-write can never leave a half-written, corrupt JSON file.
 *
 * Limitation (documented in the README): this assumes ONE server process.
 * Two processes writing the same files would overwrite each other.
 *
 * DATA_DIR must point to a persistent disk in production (Render's normal
 * filesystem is wiped on every deploy/restart — see render.yaml).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLLECTIONS = ['users', 'buildings', 'units', 'leases', 'sessions'];

class Store {
  constructor(dir) {
    this.dir = dir;
    this.data = {};
    this.queue = Promise.resolve();
    fs.mkdirSync(dir, { recursive: true });
    for (const name of COLLECTIONS) {
      const file = this.file(name);
      if (fs.existsSync(file)) {
        try {
          this.data[name] = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch (e) {
          // Refuse to start rather than silently wiping user data.
          throw new Error(`Data file ${file} is corrupt: ${e.message}`);
        }
      } else {
        this.data[name] = name === 'sessions' ? {} : [];
      }
    }
  }

  file(name) {
    return path.join(this.dir, name + '.json');
  }

  newId() {
    // Random, unguessable IDs (not 1, 2, 3...) so URLs can't be enumerated.
    // Authorization checks are still the real protection — see api.js.
    return crypto.randomUUID();
  }

  all(name) {
    return this.data[name];
  }

  // Persist one collection. Returns a promise that resolves when it is on disk.
  save(name) {
    const snapshot = JSON.stringify(this.data[name], null, 2);
    const target = this.file(name);
    const tmp = target + '.' + process.pid + '.tmp';
    this.queue = this.queue
      .catch(() => {}) // a previous failure must not block later writes
      .then(async () => {
        await fs.promises.writeFile(tmp, snapshot, { mode: 0o600 });
        await fs.promises.rename(tmp, target);
      });
    return this.queue;
  }
}

module.exports = { Store };
