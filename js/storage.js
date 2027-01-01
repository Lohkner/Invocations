/* ══════════════════════════════════════════
   STORAGE MODULE
   Versioned persistence with migration support

   Heredado de S&S Companion v58. Los datos grandes (amenazas con retrato,
   la Mesa del Director, reglas editadas y fondos de pantalla) viven en
   IndexedDB —base «ss-director», propia de esta app—, no en localStorage. localStorage
   tiene un cupo de ≈5 MB por origen y, con unos cuantos retratos y un
   fondo, se llenaba («¡Almacenamiento lleno!»). IndexedDB admite cientos de
   MB y, con navigator.storage.persist(), el navegador no lo borra por su
   cuenta.

   La API sigue siendo SÍNCRONA para el resto de la app: al arrancar,
   preparar() carga todo en memoria (y migra lo que hubiera en
   localStorage); después cada lectura sale de memoria y cada escritura se
   guarda en memoria al momento y en IndexedDB en segundo plano, en cola y
   en orden. Si IndexedDB no está disponible, todo sigue como antes, en
   localStorage. Las preferencias pequeñas (tema, letra…) siguen en
   localStorage.
══════════════════════════════════════════ */
const STORAGE = {
  SCHEMA_VERSION: 2,
  /** Bump when DEFAULT_DB rules data changes so cached rules refresh automatically. */
  RULES_DATA_VERSION: 'v1-monstruos-guia-r31',
  KEYS: {
    rules:          'ssd_rules',
    rulesVer:       'ssd_rules_ver',
    roster:         'ssd_roster',
    mesa:           'ssd_mesa',
    font:           'ssd_font_size',
    scrollPreserve: 'ssd_scroll_preserve',
    portSize:       'ssd_port_size',
    portShape:      'ssd_port_shape',
    version:        'ssd_schema_v'
  },
  /* Claves que pasan a IndexedDB (las mismas que usaba localStorage) */
  GRANDES: ['ssd_roster', 'ssd_rules', 'ssd_rules_ver', 'ssd_mesa', 'ssd_bg_home', 'ssd_bg_app'],

  _idb: null,          // conexión abierta, o null si se usa localStorage
  _mem: {},            // copia en memoria de las claves GRANDES
  _cola: Promise.resolve(),
  /* Copia de salida de la Mesa. Al cerrar la app, IndexedDB aborta lo que
     tenga a medias; localStorage escribe en el acto. Se recupera al abrir y
     se borra en cuanto IndexedDB confirma la última escritura. */
  COPIA_MESA: 'ssd_mesa_salida',
  _mesaVuelo: 0,       // escrituras de la Mesa sin confirmar
  _quitarCopiaMesa() { try { localStorage.removeItem(this.COPIA_MESA); } catch (e) { /* nada */ } },
  copiarMesaAlSalir() {
    if (!this._idb || !this._mesaVuelo) return;
    const m = this._mem[this.KEYS.mesa];
    if (m === undefined) { this._quitarCopiaMesa(); return; }
    try { localStorage.setItem(this.COPIA_MESA, JSON.stringify(m)); } catch (e) { /* sin sitio: queda la escritura normal */ }
  },
  /** Lo llama la app para avisar si una escritura en segundo plano falla. */
  alFallarEscritura: null,

  /* ── IndexedDB ─────────────────────────────────────────────── */
  _abrir() {
    return new Promise((res, rej) => {
      if (!('indexedDB' in window)) { rej(new Error('sin IndexedDB')); return; }
      const rq = indexedDB.open('ss-director', 1);
      rq.onupgradeneeded = () => { rq.result.createObjectStore('kv'); };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
      rq.onblocked = () => rej(new Error('IndexedDB bloqueado'));
    });
  },
  _tx(modo, fn) {
    return new Promise((res, rej) => {
      const tx = this._idb.transaction('kv', modo);
      const st = tx.objectStore('kv');
      const out = fn(st);
      tx.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('transacción abortada'));
    });
  },
  _leerTodo() {
    return this._tx('readonly', st => {
      const res = {};
      this.GRANDES.forEach(k => { const r = st.get(k); r.onsuccess = () => { res[k] = r.result; }; });
      return { get result() { return res; } };
    });
  },
  /** Escribe (o borra, con v === undefined) en segundo plano, en orden. */
  _persistir(k, v) {
    if (!this._idb) return;
    const esMesa = k === this.KEYS.mesa;
    if (esMesa) this._mesaVuelo++;
    this._cola = this._cola.then(() => this._tx('readwrite', st => { v === undefined ? st.delete(k) : st.put(v, k); }))
      .then(() => { if (esMesa && this._mesaVuelo === 1) this._quitarCopiaMesa(); })
      .finally(() => { if (esMesa) this._mesaVuelo--; })
      .catch(err => { try { this.alFallarEscritura && this.alFallarEscritura(err); } catch (e) { /* sin aviso */ } });
  },

  /** Arranque: abre IndexedDB, migra lo que hubiera en localStorage y lo
      deja todo en memoria. Si algo falla, se sigue con localStorage. */
  async preparar() {
    try {
      this._idb = await this._abrir();
      const guardado = await this._leerTodo();
      const aMigrar = {};
      this.GRANDES.forEach(k => {
        let ls = null;
        try { ls = localStorage.getItem(k); } catch (e) { /* sin acceso */ }
        if (guardado[k] !== undefined) {
          this._mem[k] = guardado[k];
        } else if (ls !== null) {
          // El roster y las reglas se guardan ya parseados (menos trabajo al leer)
          let v = ls;
          if (k === this.KEYS.roster || k === this.KEYS.rules || k === this.KEYS.mesa) { try { v = JSON.parse(ls); } catch (e) { v = null; } }
          if (v !== null) { this._mem[k] = v; aMigrar[k] = v; }
        }
      });
      let copia = null;
      try { copia = JSON.parse(localStorage.getItem(this.COPIA_MESA)); } catch (e) { /* ilegible: se descarta */ }
      if (copia && typeof copia === 'object' && !Array.isArray(copia)) this._mem[this.KEYS.mesa] = aMigrar[this.KEYS.mesa] = copia;
      const claves = Object.keys(aMigrar);
      if (claves.length) {
        await this._tx('readwrite', st => { claves.forEach(k => st.put(aMigrar[k], k)); });
      }
      // Si el arranque ya siguió sin esperar (boot.js, límite de tiempo), la
      // app está usando localStorage: no se mezcla ni se borra nada.
      if (this._rendido) { try { this._idb.close(); } catch (e) { /* nada */ } this._idb = null; this._mem = {}; return false; }
      // Ya a salvo en IndexedDB: se libera localStorage
      this.GRANDES.forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* nada */ } });
      this._quitarCopiaMesa();
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* opcional */ }
    } catch (err) {
      this._idb = null;   // fallback: localStorage, como antes de v58
    }
    return !!this._idb;
  },

  /* ── Acceso genérico a las claves grandes ──────────────────── */
  _get(k) {
    if (this._idb) return this._mem[k];
    try { return localStorage.getItem(k); } catch (e) { return null; }
  },
  _set(k, v) {
    if (this._idb) { this._mem[k] = v; this._persistir(k, v); return true; }
    try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); return true; }
    catch (e) { return false; }
  },
  _del(k) {
    if (this._idb) { delete this._mem[k]; this._persistir(k, undefined); return; }
    try { localStorage.removeItem(k); } catch (e) { /* nada */ }
  },
  _obj(k) {             // roster y reglas: objeto (clonado, que nadie toque la copia en memoria)
    const v = this._get(k);
    if (v == null) return null;
    if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return null; } }
    return structuredClone(v);
  },

  /** Load rules DB – falls back to DEFAULT_DB. Auto-refreshes when the
      bundled rules data is newer than what's cached, so updated formulas
      reach returning users without touching their saved characters. */
  loadRules() {
    try {
      const storedVer = this._get(this.KEYS.rulesVer);
      if (storedVer !== this.RULES_DATA_VERSION) {
        // Stale or absent cache → adopt the bundled rules and stamp the version.
        this._del(this.KEYS.rules);
        this._set(this.KEYS.rulesVer, this.RULES_DATA_VERSION);
        return structuredClone(DEFAULT_DB);
      }
      const parsed = this._obj(this.KEYS.rules);
      return (parsed && typeof parsed === 'object') ? parsed : structuredClone(DEFAULT_DB);
    } catch (err) {
      return structuredClone(DEFAULT_DB);
    }
  },

  /** Save rules DB – handles storage quota */
  saveRules(db) {
    const ok = this._set(this.KEYS.rules, this._idb ? structuredClone(db) : JSON.stringify(db));
    if (ok) this._set(this.KEYS.rulesVer, this.RULES_DATA_VERSION);
    return ok;
  },

  /** Load entire roster */
  loadRoster() {
    try {
      const parsed = this._obj(this.KEYS.roster);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (err) {
      return {};
    }
  },

  /** Save entire roster – returns false on quota error */
  saveRoster(roster) {
    return this._set(this.KEYS.roster, this._idb ? structuredClone(roster) : JSON.stringify(roster));
  },

  /** Delete a single character */
  deleteChar(name) {
    const roster = this.loadRoster();
    delete roster[String(name)];
    return this.saveRoster(roster);
  },

  /* ── Mesa del Director: encuentros, tesoro, zonas y facciones ── */
  loadMesa() {
    try {
      const parsed = this._obj(this.KEYS.mesa);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
    } catch (err) {
      return null;
    }
  },
  saveMesa(mesa) {
    return this._set(this.KEYS.mesa, this._idb ? structuredClone(mesa) : JSON.stringify(mesa));
  },

  /* ── Fondos de pantalla (data-URL) ─────────────────────────── */
  getBg(target) { return this._get(target === 'home' ? 'ssd_bg_home' : 'ssd_bg_app') || ''; },
  setBg(target, src) {
    const k = target === 'home' ? 'ssd_bg_home' : 'ssd_bg_app';
    if (!src) { this._del(k); return true; }
    this._del(k);                 // suelta primero la anterior (en localStorage, su hueco hace falta)
    return this._set(k, src);
  },

  /** Espacio usado y disponible (bytes), si el navegador lo dice. */
  async espacio() {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        const persistente = navigator.storage.persisted ? await navigator.storage.persisted() : false;
        return { usado: e.usage || 0, cupo: e.quota || 0, persistente, idb: !!this._idb };
      }
    } catch (e) { /* sin datos */ }
    return null;
  },
};
