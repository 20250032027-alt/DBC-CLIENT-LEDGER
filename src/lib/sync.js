import { supabase } from './supabase'
import { db } from './db'
import { toDb, toBillDb, fromDb } from './caseConvert'
import { showToast } from './toast'

// local Dexie table name -> { remote table name, primary key field, toDb fn }
const TABLES = {
  accounts: { remote: 'accounts', pk: 'id', toDb },
  clients: { remote: 'clients', pk: 'id', toDb },
  vouchers: { remote: 'vouchers', pk: 'id', toDb },
  bills: { remote: 'bills', pk: 'id', toDb: toBillDb },
  templates: { remote: 'voucher_templates', pk: 'id', toDb },
  settings: { remote: 'settings', pk: 'userId', toDb },
  menuItems: { remote: 'menu_items', pk: 'id', toDb },
  posSales: { remote: 'pos_sales', pk: 'id', toDb },
  rawMaterials: { remote: 'raw_materials', pk: 'id', toDb },
  rawMaterialEntries: { remote: 'raw_material_entries', pk: 'id', toDb },
  products: { remote: 'products', pk: 'id', toDb },
  assemblyItems: { remote: 'assembly_items', pk: 'id', toDb },
  productionEntries: { remote: 'production_entries', pk: 'id', toDb },
  invoices: { remote: 'invoices', pk: 'id', toDb },
  invoiceItems: { remote: 'invoice_items', pk: 'id', toDb },
  periodClosings: { remote: 'period_closings', pk: 'id', toDb },
}

// The pass running now: { uid, promise, again }, or null.
let current = null
const rescuedFor = new Set() // accounts resendStranded has run for since they were opened
// "uid:table" for every table fully downloaded since this account was opened. Lets the
// store tell "this account has no settings" from "we couldn't look".
const downloaded = new Set()
export const hasDownloaded = (table, uid) => downloaded.has(`${uid}:${table}`)
let userId = null
const listeners = new Set()
function emitStatus(status) { for (const l of listeners) l(status) }
export function onSyncStatusChange(fn) { listeners.add(fn); return () => listeners.delete(fn) }

// ---- writes (called by the store, always local-first) ----

// deferSync: write now, but don't start a sync for this one record — used by
// Restore, which writes many records and then syncs once at the end.
export async function queueWrite(table, op, record, { silent = false, deferSync = false } = {}) {
  const cfg = TABLES[table]
  const pkVal = record[cfg.pk]
  const now = new Date().toISOString()

  if (op === 'delete') {
    await db[table].update(pkVal, { _dirty: 1, _deleted: 1, updatedAt: now })
  } else {
    // _onServer: the cloud is known to have this record (see pushOutbox)
    const before = await db[table].get(pkVal)
    await db[table].put({ ...record, updatedAt: now, _dirty: 1, _deleted: 0, _onServer: before?._onServer })
  }
  await db.outbox.add({ table, recordId: pkVal, op, payload: op === 'delete' ? null : { ...record, updatedAt: now }, ts: now, userId })

  if (deferSync) return
  if (navigator.onLine) {
    syncNow()
  } else if (!silent) {
    showToast("Saved offline — this will sync automatically once you're back online.", 'offline-save')
  }
}

// ---- pull: fetch remote state, merge with last-write-wins ----

async function pullTable(table, uid) {
  const cfg = TABLES[table]
  // Scoped to the account being synced — not just "everything I'm allowed
  // to see." For a normal user those are the same thing (database security
  // only returns their own rows). But the admin account is allowed to see
  // EVERY client's rows, so without this filter, opening one client in
  // Manage Ledger downloaded all clients' records into one merged ledger.
  const { data, error } = await supabase.from(cfg.remote).select('*').eq('user_id', uid)
  if (error) throw error

  for (const row of data) {
    const remote = fromDb(row)
    const pkVal = remote[cfg.pk]
    const local = await db[table].get(pkVal)

    if (!local || !local._dirty) {
      await db[table].put({ ...remote, _dirty: 0, _deleted: 0, _onServer: 1 })
      continue
    }
    // local has a pending edit — last-write-wins on updatedAt
    if (new Date(remote.updatedAt) > new Date(local.updatedAt)) {
      await db[table].put({ ...remote, _dirty: 0, _deleted: 0, _onServer: 1 })
      await db.outbox.where({ table, recordId: pkVal }).delete()
      await db.conflicts.add({
        table, recordId: pkVal, ts: new Date().toISOString(),
        message: local._deleted
          ? `Your deletion was undone — a newer change came in from another device.`
          : `Your offline edit was overwritten by a newer change from another device.`,
      })
    }
    // else: local edit is newer, keep it dirty — push phase will send it
    else if (!local._onServer) await db[table].update(pkVal, { _onServer: 1 })
  }

  // rows deleted on the server that we still have locally (and aren't
  // ourselves trying to delete) should disappear locally too
  const remoteIds = new Set(data.map(r => r[cfg.pk === 'userId' ? 'user_id' : 'id']))
  // Only this account's cached rows are checked — other accounts' cached
  // rows on this device (e.g. a different client the admin viewed earlier)
  // were never part of this download, so their absence here means nothing.
  const localRows = await db[table].where('userId').equals(uid).toArray()
  for (const row of localRows) {
    const pkVal = row[cfg.pk]
    if (!remoteIds.has(pkVal) && !row._dirty) {
      await db[table].delete(pkVal)
    }
  }
}

// ---- rescue: records the cloud refused earlier ----
// When the database refuses a record for good (say, a missing column), it
// leaves the queue but stays on this device marked dirty. Nothing ever sent
// it again, even after the database was fixed, so it existed on one device
// only. Once each time the app opens, those records go back in the queue.
// If the database still refuses them, they simply stay as they were.
async function resendStranded(tables, uid) {
  const queued = new Set((await db.outbox.where('userId').equals(uid).toArray()).map(e => `${e.table}:${e.recordId}`))
  for (const table of tables) {
    const pk = TABLES[table].pk
    const stuck = (await db[table].where('userId').equals(uid).toArray())
      .filter(r => r._dirty && !queued.has(`${table}:${r[pk]}`))
    for (const r of stuck) {
      const op = r._deleted ? 'delete' : 'insert' // insert is an upsert, so it also covers a refused edit
      await db.outbox.add({ table, recordId: r[pk], op, payload: r._deleted ? null : r, ts: new Date().toISOString(), userId: uid })
    }
  }
}

// ---- push: replay the outbox in order ----

// Postgres error codes that mean "this will never succeed, no matter how
// many times it's retried" — a foreign key pointing at something that
// got deleted, a uniqueness clash, a NOT NULL violation, malformed data.
// These are different in kind from a network drop or an expired session,
// which genuinely can succeed on the next attempt. Without this
// distinction, a single bad record sitting at the front of the queue
// would retry-and-fail forever, permanently blocking every healthy
// record queued behind it — not just itself.
const PERMANENT_ERROR_CODES = new Set([
  '23503', // foreign_key_violation
  '23505', // unique_violation
  '23502', // not_null_violation
  '23514', // check_violation
  '22P02', // invalid_text_representation
  'PGRST205', // table doesn't exist in the database (see missingTables below)
  'PGRST204', // a column the database doesn't have — retrying can never succeed
  '42703', // undefined_column (same, reported by Postgres itself)
  '42P01', // undefined_table
])

// Tables that exist in the app's code but not in this database — e.g. the
// POS tables (menu_items, pos_sales), whose feature is switched off and
// whose migration was never run. Asking for them every pass failed every
// pass, which marked EVERY sync as an error and kept the sync badge on
// "retrying" even when everything else had synced fine. Now a missing
// table is noted once and skipped for the rest of the session; a page
// reload checks again, so creating the table later just works.
const missingTables = new Set()
function isMissingTable(error) {
  return !!error && (error.code === 'PGRST205' || error.code === '42P01' || /could not find the table/i.test(error.message || ''))
}

// Refused by the security rules (42501): final if someone is signed in, since
// the record belongs to another account. Signed out, it may work after they
// sign in again. It used to be retried forever, blocking everything behind it.
async function isPermanentError(error) {
  if (error?.code === '42501') return !!(await supabase.auth.getSession()).data?.session
  return !!(error && error.code && PERMANENT_ERROR_CODES.has(error.code))
}

async function pushOutbox(uid) {
  const entries = await db.outbox.where('userId').equals(uid).sortBy('seq')
  for (const entry of entries) {
    const cfg = TABLES[entry.table]
    try {
      if (entry.op === 'insert') {
        const { error, data } = await supabase.from(cfg.remote)
          .upsert(cfg.toDb(entry.payload, 'insert')).select()
        if (error) throw error
        if (data && data[0]) {
          await db[entry.table].put({ ...fromDb(data[0]), _dirty: 1, _deleted: 0, _onServer: 1 })
        }
      } else if (entry.op === 'update') {
        const filterCol = cfg.pk === 'userId' ? 'user_id' : 'id'
        const { error, data } = await supabase.from(cfg.remote)
          .update(cfg.toDb(entry.payload, 'update')).eq(filterCol, entry.recordId).select()
        if (error) throw error
        const local = data?.length ? null : await db[entry.table].get(entry.recordId)
        if (local && !local._onServer) {
          // The cloud never had this record: its first save was refused. This
          // used to be mistaken for "deleted elsewhere", which erased the only
          // copy. Send the whole record instead.
          const { error: e2 } = await supabase.from(cfg.remote).upsert(cfg.toDb(entry.payload, 'insert')).select()
          if (e2) throw e2
          await db[entry.table].update(entry.recordId, { _onServer: 1 })
        } else if (!data || data.length === 0) {
          // record no longer exists remotely (deleted elsewhere) — drop it locally
          await db[entry.table].delete(entry.recordId)
          await db.conflicts.add({
            table: entry.table, recordId: entry.recordId, ts: new Date().toISOString(),
            message: `Your offline edit was discarded — this record was deleted on another device.`,
          })
        }
      } else if (entry.op === 'delete') {
        const filterCol = cfg.pk === 'userId' ? 'user_id' : 'id'
        const { error } = await supabase.from(cfg.remote).delete().eq(filterCol, entry.recordId)
        if (error) throw error
      }
    } catch (err) {
      if (!(await isPermanentError(err))) {
        // Network drop, expired session, or anything else that might
        // genuinely succeed later — stop here exactly as before.
        // Remaining entries (including this one) stay queued in order
        // and retry on the next sync pass.
        throw err
      }
      // A permanent failure — retrying this exact entry forever would
      // only block every healthy write queued behind it. Surface it so
      // it's visible (not silently dropped) and remove it from the
      // outbox so the rest of the queue can keep moving. The local
      // record stays marked dirty rather than being deleted outright —
      // nothing disappears, it just stops trying to auto-sync this one
      // change until someone looks at it.
      console.error(`Sync: permanent error on ${entry.table} (${entry.op}), skipping this entry:`, err.message)
      // One notice per record, not another each time it's retried.
      if (!(await db.conflicts.where({ table: entry.table, recordId: entry.recordId }).count())) await db.conflicts.add({
        table: entry.table, recordId: entry.recordId, ts: new Date().toISOString(),
        message: `A change to this record couldn't be saved (${err.message || 'data conflict'}) — it's still saved on this device, but needs another look before it'll sync.`,
      })
      await db.outbox.delete(entry.seq)
      continue
    }

    await db.outbox.delete(entry.seq)
    const remaining = await db.outbox.where({ table: entry.table, recordId: entry.recordId }).count()
    if (remaining === 0) {
      const row = await db[entry.table].get(entry.recordId)
      if (row) {
        if (row._deleted) await db[entry.table].delete(entry.recordId)
        else await db[entry.table].update(entry.recordId, { _dirty: 0 })
      }
    }
  }
}

// Resolves once a full pass for the account now open has finished. The admin
// can switch clients while the previous one is still syncing; this used to
// return at once in that case, and the store took "nothing downloaded" to
// mean "new account" and saved blank settings over the client's real ones.
export async function syncNow() {
  if (!userId || !navigator.onLine) return
  if (current && current.uid !== userId) {
    await current.promise
    return syncNow()
  }
  if (current) { current.again = true; return current.promise }
  const run = { uid: userId, again: false }
  current = run
  run.promise = (async () => {
    try {
      // Anything saved while a pass was running goes out in one more pass.
      do { run.again = false; await syncPass(run.uid) } while (run.again && run.uid === userId && navigator.onLine)
    } finally { current = null }
  })()
  return run.promise
}

async function syncPass(uid) {
  emitStatus('syncing')
  let hadError = false
  // Each table pulled independently — a hiccup on one table (a
  // permissions issue, a transient error specific to that table)
  // shouldn't prevent every OTHER table from pulling, and shouldn't
  // prevent push from running at all this cycle. Before this, a single
  // failing table silently stalled the entire sync pass, pull and push
  // alike, every 30 seconds, until that one table recovered.
  const pulled = []
  for (const table of Object.keys(TABLES)) {
    if (uid !== userId) return // another account was opened: stop here, it's next
    if (missingTables.has(table)) continue
    try {
      await pullTable(table, uid)
      pulled.push(table)
      downloaded.add(`${uid}:${table}`)
    } catch (e) {
      if (isMissingTable(e)) {
        missingTables.add(table)
        console.info(`Sync: skipping ${table} — its table isn't set up in the database (an optional feature that isn't in use).`)
        continue
      }
      hadError = true
      console.error(`Sync: pull failed for ${table}, will retry next pass:`, e.message)
    }
  }
  try {
    // Only after a clean download, so a newer copy from another device wins.
    if (!rescuedFor.has(uid) && !hadError) { rescuedFor.add(uid); await resendStranded(pulled, uid) }
    await pushOutbox(uid)
  } catch (e) {
    hadError = true
    console.error('Sync: push failed, will retry:', e.message)
  }
  emitStatus(hadError ? 'error' : 'idle')
}

let intervalHandle = null
export function initSync(uid) {
  downloaded.clear() // must be seen again for the account being opened
  rescuedFor.clear()
  userId = uid
  window.addEventListener('online', syncNow)
  if (!intervalHandle) intervalHandle = setInterval(syncNow, 30000)
}
export function stopSync() {
  userId = null
  window.removeEventListener('online', syncNow)
  if (intervalHandle) { clearInterval(intervalHandle); intervalHandle = null }
}

export async function pendingCount() {
  if (!userId) return 0
  return db.outbox.where('userId').equals(userId).count()
}
