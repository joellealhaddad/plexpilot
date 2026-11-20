/*
 * express-session store backed by our JSON Store.
 *
 * Why not the default MemoryStore? It loses every login on restart and
 * express-session itself warns it is "not designed for a production environment"
 * (it never cleans up expired sessions → memory leak).
 */
const session = require('express-session');

class JsonSessionStore extends session.Store {
  constructor(store) {
    super();
    this.store = store;
    // Purge expired sessions once an hour.
    this.timer = setInterval(() => this.purge(), 60 * 60 * 1000);
    this.timer.unref();
  }

  sessions() {
    return this.store.all('sessions');
  }

  get(sid, cb) {
    const s = this.sessions()[sid];
    if (!s) return cb(null, null);
    if (s.expires && s.expires < Date.now()) {
      return this.destroy(sid, () => cb(null, null));
    }
    cb(null, s.data);
  }

  set(sid, data, cb) {
    const expires = data.cookie && data.cookie.expires ? new Date(data.cookie.expires).getTime() : Date.now() + 86400000;
    this.sessions()[sid] = { data, expires };
    this.store.save('sessions').then(() => cb && cb(null), cb);
  }

  touch(sid, data, cb) {
    this.set(sid, data, cb);
  }

  destroy(sid, cb) {
    delete this.sessions()[sid];
    this.store.save('sessions').then(() => cb && cb(null), cb);
  }

  // Used by "delete my account": log the user out everywhere.
  destroyForUser(userId) {
    const all = this.sessions();
    for (const sid of Object.keys(all)) {
      if (all[sid].data && all[sid].data.userId === userId) delete all[sid];
    }
    return this.store.save('sessions');
  }

  purge() {
    const all = this.sessions();
    const now = Date.now();
    let changed = false;
    for (const sid of Object.keys(all)) {
      if (all[sid].expires < now) {
        delete all[sid];
        changed = true;
      }
    }
    if (changed) this.store.save('sessions');
  }
}

module.exports = { JsonSessionStore };
