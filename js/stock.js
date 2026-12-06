/*
 * stock.js — what's in stock at home.
 *
 * Works like the recipes (store.js):
 *   1. data/stock.js  — the published list, the same on every device.
 *   2. This browser   — items added or used up here, saved right away (localStorage).
 * When this browser is connected to GitHub, changes are published with the recipes.
 *
 * Items are matched to grocery-list lines by their ingredient key, so "Olive oil" in stock
 * checks off "1 Tbsp. olive oil" on the grocery list.
 */
(function (root) {
  'use strict';

  var Ing = root.Ingredients;
  var K_LOCAL = 'dsbrb.stock.v1';          // { key: item } or { key: { key, deleted: true } }
  var K_PUBLISHED = 'dsbrb.stockpublished.v1';
  var memory = {};

  function read(key, fallback) {
    try { var v = root.localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return key in memory ? memory[key] : fallback; }
  }
  function write(key, value) {
    memory[key] = value;
    try { root.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function forget(key) { delete memory[key]; try { root.localStorage.removeItem(key); } catch (e) { /* ignore */ } }

  /** The key a name is matched on: "Cloves garlic" and "garlic" both give "garlic". */
  function keyOf(name) {
    var p = Ing.parse(String(name || ''));
    var k = (p.shopKey || p.key || String(name || '').toLowerCase()).trim();
    return k.replace(/^canned /, '');
  }

  function normalize(it) {
    it = it || {};
    var name = String(it.name || '').trim().replace(/\s+/g, ' ');
    return {
      key: it.key ? String(it.key) : keyOf(name),
      name: name ? name.charAt(0).toUpperCase() + name.slice(1) : '',
      note: String(it.note || '').trim().slice(0, 80),
      added: it.added || ''
    };
  }
  function same(a, b) { return a.name === b.name && a.note === b.note; }

  // The published list: data/stock.js, unless this browser just published something newer.
  var published = (function () {
    var served = Array.isArray(root.SEED_STOCK) ? root.SEED_STOCK : [];
    var cache = read(K_PUBLISHED, null);
    if (cache && Array.isArray(cache.items) && String(cache.version || '') > String(root.SEED_STOCK_VERSION || '')) return cache.items;
    if (cache) forget(K_PUBLISHED);
    return served;
  })();

  function publishedMap() {
    var m = {};
    published.forEach(function (raw) { var it = normalize(raw); if (it.key && it.name) m[it.key] = it; });
    return m;
  }

  // Drop local changes the published list already has.
  function prune() {
    var pub = publishedMap(), local = read(K_LOCAL, {}), changed = false;
    Object.keys(local).forEach(function (k) {
      var l = local[k];
      if (l.deleted ? !pub[k] : (pub[k] && same(normalize(l), pub[k]))) { delete local[k]; changed = true; }
    });
    if (changed) write(K_LOCAL, local);
  }
  prune();

  function map() {
    var m = publishedMap(), local = read(K_LOCAL, {});
    Object.keys(local).forEach(function (k) {
      if (local[k].deleted) delete m[k];
      else m[k] = normalize(local[k]);
    });
    return m;
  }

  /** Every item, as [{ key, name, note, added, category }], sorted by aisle then name. */
  function all() {
    var m = map(), order = Ing.CATEGORY_ORDER;
    return Object.keys(m).map(function (k) { return Object.assign({ category: Ing.categorize(k) }, m[k]); })
      .sort(function (a, b) { return order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name); });
  }

  /** Is this grocery-list key in stock? */
  function has(groceryKey) {
    if (!groceryKey) return false;
    return !!map()[String(groceryKey).replace(/^canned /, '')];
  }

  /** Add (or update) items. Accepts "rice" or "rice, salt, eggs". Returns the items added. */
  function add(text, note) {
    var names = String(text || '').split(/[,;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var local = read(K_LOCAL, {}), now = new Date().toISOString(), out = [];
    names.forEach(function (name) {
      var it = normalize({ name: name, note: names.length === 1 ? note : '', added: now });
      if (!it.key) return;
      local[it.key] = it;
      out.push(it);
    });
    write(K_LOCAL, local);
    prune();
    return out;
  }

  function remove(key) {
    var local = read(K_LOCAL, {});
    if (publishedMap()[key]) local[key] = { key: key, deleted: true };
    else delete local[key];
    write(K_LOCAL, local);
  }

  // ---- publishing (used by github.js) ----

  function pendingChanges() {
    var local = read(K_LOCAL, {}), upserts = [], deletes = [];
    Object.keys(local).forEach(function (k) {
      if (local[k].deleted) deletes.push(k);
      else upserts.push(normalize(local[k]));
    });
    return { upserts: upserts, deletes: deletes };
  }
  function pendingCount() { return Object.keys(read(K_LOCAL, {})).length; }

  function markPublished(list, version) {
    published = list;
    write(K_PUBLISHED, { version: version || '', items: list });
    prune();
  }

  function exportFile(list, version) {
    version = version || new Date().toISOString();
    list = (list || all()).map(function (it) { return { key: it.key, name: it.name, note: it.note, added: it.added }; });
    return '/*\n * What\'s in stock at home, published with the website.\n * Written by Bennett-McMyne Recipe Book on ' + version.slice(0, 10) + '.\n' +
      ' * Updated automatically when a browser is connected to GitHub (Backup & sync).\n */\n' +
      'window.SEED_STOCK_VERSION = ' + JSON.stringify(version) + ';\n' +
      'window.SEED_STOCK = ' + JSON.stringify(list, null, 2) + ';\n';
  }

  /** For backups: replace this browser's view with a list (published items not in it are marked used up). */
  function importList(items) {
    var local = {}, pub = publishedMap(), keep = {};
    (items || []).forEach(function (raw) { var it = normalize(raw); if (it.key && it.name) { local[it.key] = it; keep[it.key] = true; } });
    Object.keys(pub).forEach(function (k) { if (!keep[k]) local[k] = { key: k, deleted: true }; });
    write(K_LOCAL, local);
    prune();
    return Object.keys(keep).length;
  }

  root.Stock = {
    all: all, has: has, add: add, remove: remove, keyOf: keyOf, normalize: normalize, same: same,
    pendingChanges: pendingChanges, pendingCount: pendingCount, markPublished: markPublished,
    exportFile: exportFile, importList: importList
  };
})(window);
