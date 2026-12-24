import { useState, useEffect, createContext, useContext, useCallback, useRef } from 'react'
import { db, liveRowsFor } from '../lib/db'
import { showToast } from '../lib/toast'
import { supabase } from '../lib/supabase'
import { queueWrite, initSync, stopSync, hasDownloaded, onSyncStatusChange, pendingCount, syncNow } from '../lib/sync'
import { DEFAULT_ACCOUNTS } from './defaultAccounts'
import { voucherTotals, nextVoucherNumber, nextBillNumber, nextPosSaleNumber, generateSalt, hashSecret, findInvoiceVoucher, isCollectionVoucher, invoiceEntries, salesTaxAccount, vatInside, findAccount, canonicalEntries, todayLocal, findDuplicateAccount, duplicateAccountMessage } from '../utils'

const defaultSettings = {
  company: 'My Company',
  address: '',
  tin: '',
  logo: '',
  deletePassword: '', // legacy plaintext — no longer written to; auto-migrated to hash on load, see Settings.jsx
  deletePasswordHash: '',
  pwSalt: '',
  email: '',
  approved: false,
  currency: 'PHP',
  // Tax scheme is a company-level setting, not a per-voucher choice — under
  // BIR rules a business is registered as either VAT or Non-VAT/Percentage
  // Tax, not switchable transaction by transaction.
  taxScheme: 'vat', // 'vat' | 'percentage'
  vatRate: 12,
  percentageTaxRate: 3,
  // Team Members: [{ id, name, passwordHash, isAdmin, permissions: { [pageId]: true } }]
  // Passwords are salted-SHA256-hashed (see hashSecret/verifySecret in
  // utils.js), never stored in plain text. See canEdit logic in App.jsx
  // for how this gets enforced. Empty array = the
  // feature is unused and nobody sees any change from today's behavior.
  teamMembers: [],
  // Lets the Help Assistant chatbot see real voucher/account figures
  // (balances, individual debit/credit entries) rather than just
  // explaining how the app works in the abstract. Account-wide, not
  // per Team Member — see Settings > Help Assistant.
  helpAssistantDataEnabled: true,
}

function sortByCode(list) {
  return [...list].sort((a, b) => (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }))
}


const StoreContext = createContext(null)

// canCreateSettings: false while the admin is looking at a client's ledger,
// so opening one can never create a settings row in the admin's name.
export function StoreProvider({ children, userId, initialCompany, userEmail, canCreateSettings = true }) {
  const [clients, setClients] = useState([])
  const [vouchers, setVouchers] = useState([])
  const [bills, setBills] = useState([])
  const [accounts, setAccounts] = useState([])
  const [templates, setTemplates] = useState([])
  const [menuItems, setMenuItems] = useState([])
  const [posSales, setPosSales] = useState([])
  const [rawMaterials, setRawMaterials] = useState([])
  const [rawMaterialEntries, setRawMaterialEntries] = useState([])
  const [products, setProducts] = useState([])
  const [assemblyItems, setAssemblyItems] = useState([])
  const [productionEntries, setProductionEntries] = useState([])
  const [invoices, setInvoices] = useState([])
  const [periodClosings, setPeriodClosings] = useState([])
  const [invoiceItems, setInvoiceItems] = useState([])
  const [settings, setSettings] = useState(defaultSettings)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false) // settings couldn't be downloaded, and none are saved here
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState(null)
  const [syncStatus, setSyncStatus] = useState('idle')
  const [pending, setPending] = useState(0)
  const [conflicts, setConflicts] = useState([])

  const refreshFromLocal = useCallback(async () => {
    const [accData, cliData, vouData, billData, tplData, menuData, saleData, rmData, rmeData, prodData, asmData, peData, invData, iiData, pcData, setRow, conflictRows] = await Promise.all([
      liveRowsFor('accounts', userId), liveRowsFor('clients', userId), liveRowsFor('vouchers', userId),
      liveRowsFor('bills', userId), liveRowsFor('templates', userId),
      liveRowsFor('menuItems', userId), liveRowsFor('posSales', userId),
      liveRowsFor('rawMaterials', userId), liveRowsFor('rawMaterialEntries', userId),
      liveRowsFor('products', userId), liveRowsFor('assemblyItems', userId),
      liveRowsFor('productionEntries', userId),
      liveRowsFor('invoices', userId), liveRowsFor('invoiceItems', userId),
      liveRowsFor('periodClosings', userId),
      userId ? db.settings.get(userId) : null,
      db.conflicts.orderBy('ts').reverse().limit(20).toArray(),
    ])
    setAccounts(sortByCode(accData))
    setClients(cliData)
    setVouchers(vouData)
    setBills(billData)
    setTemplates(tplData)
    setMenuItems(menuData)
    setPosSales(saleData)
    setRawMaterials(rmData)
    setRawMaterialEntries(rmeData)
    setProducts(prodData)
    setAssemblyItems(asmData)
    setProductionEntries(peData)
    setInvoices(invData)
    setInvoiceItems(iiData)
    setPeriodClosings(pcData)
    if (setRow) setSettings({ ...defaultSettings, ...setRow })
    setConflicts(conflictRows)
    setPending(await pendingCount())
  }, [userId])

  // One-time fix for records saved before voucher/bill auto-numbering
  // existed: `number` is NOT NULL in the database, so any record saved with
  // no number was silently failing to sync (and retrying forever). This
  // assigns one so those old records can finally reach the cloud.
  async function backfillMissingNumbers() {
    // Billing used to post an invoice's voucher with no number and nothing
    // tying it to the invoice, so reports counted both. Link any still here.
    const own = t => db[t].where('userId').equals(userId).filter(r => !r._deleted).toArray()
    const vs = await own('vouchers')
    for (const b of await own('bills')) {
      const v = b.number && findInvoiceVoucher(b, vs)
      if (!v || v.reference) continue
      v.reference = b.number
      await queueWrite('vouchers', 'update', { ...v }, { silent: true })
    }

    const allV = await db.vouchers.where('userId').equals(userId).toArray()
    const missingV = allV.filter(v => !v.number && !v._deleted)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
    let pool = allV.filter(v => v.number)
    for (const v of missingV) {
      const number = nextVoucherNumber(v.type, v.date || v.createdAt, pool)
      pool = [...pool, { ...v, number }]
      await queueWrite('vouchers', 'update', { ...v, number }, { silent: true })
    }

    const allB = await db.bills.where('userId').equals(userId).toArray()
    const missingB = allB.filter(b => !b.number && !b._deleted)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
    let poolB = allB.filter(b => b.number)
    for (const b of missingB) {
      const number = nextBillNumber(b.date || b.createdAt, poolB)
      poolB = [...poolB, { ...b, number }]
      await queueWrite('bills', 'update', { ...b, number }, { silent: true })
    }
  }

  useEffect(() => {
    if (!userId) return
    let cancelled = false

    async function boot() {
      setLoading(true)
      setLoadFailed(false)
      setError(null)
      await refreshFromLocal()
      if (cancelled) return

      initSync(userId)
      if (navigator.onLine) await syncNow()
      if (cancelled) return
      await backfillMissingNumbers()

      // Only bootstrap default settings if there's genuinely no row for this
      // user anywhere — checked AFTER pulling from the server, not before.
      // Checking only the local cache would treat every brand-new device as
      // a brand-new user, even for an account with years of real settings
      // already on the server, and queue a phantom insert that permanently
      // collides with the real row.
      const existingSettings = await db.settings.get(userId)
      if (cancelled) return
      if (!existingSettings && !hasDownloaded('settings', userId)) {
        // Offline, or the download failed. The account may well have real
        // settings, and saving blank ones now would replace them (company,
        // TIN, passwords, Team Members, approval). Ask to try again instead.
        setLoadFailed(true)
        setLoading(false)
        return
      }
      if (!existingSettings && canCreateSettings) {
        const seedSettings = {
          ...defaultSettings,
          ...(initialCompany ? { company: initialCompany } : {}),
          ...(userEmail ? { email: userEmail } : {}),
        }
        await queueWrite('settings', 'insert', { userId, ...seedSettings }, { silent: true })
      } else if (existingSettings) {
        // One-time, automatic migration: hash any legacy plaintext
        // deletePassword or team-member `password` field left over from
        // before hashing was added, then remove the plaintext. Runs here
        // (before any UI, including the team-member identification
        // screen, ever reads a password) rather than only when someone
        // happens to visit Settings — otherwise a not-yet-migrated
        // password could get checked against the wrong thing. No-ops
        // instantly once everything's already hashed.
        const needsDeleteMigration = existingSettings.deletePassword && !existingSettings.deletePasswordHash
        const membersNeedingMigration = (existingSettings.teamMembers || []).filter(m => m.password && !m.passwordHash)
        if (needsDeleteMigration || membersNeedingMigration.length > 0) {
          const salt = existingSettings.pwSalt || generateSalt()
          const patch = { pwSalt: salt }
          if (needsDeleteMigration) {
            patch.deletePasswordHash = await hashSecret(existingSettings.deletePassword, salt)
            patch.deletePassword = ''
          }
          if (membersNeedingMigration.length > 0) {
            patch.teamMembers = await Promise.all((existingSettings.teamMembers || []).map(async m => {
              if (m.password && !m.passwordHash) {
                const passwordHash = await hashSecret(m.password, salt)
                const { password, ...rest } = m
                return { ...rest, passwordHash }
              }
              return m
            }))
          }
          await queueWrite('settings', 'update', { ...existingSettings, ...patch }, { silent: true })
        }
      }

      await refreshFromLocal()
      if (!cancelled) setLoading(false)
    }
    boot()

    const unsub = onSyncStatusChange(async (status) => {
      setSyncStatus(status)
      await refreshFromLocal()
    })

    return () => { cancelled = true; unsub(); stopSync() }
  }, [userId, refreshFromLocal, attempt])

  function refresh() { refreshFromLocal() }
  function fail(e, fallbackMsg) { setError(e?.message || fallbackMsg) }
  function clearConflicts() { db.conflicts.clear(); setConflicts([]) }

  // ---- Clients ----
  async function addClient(client) {
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), ...client }
    await queueWrite('clients', 'insert', rec)
    await refreshFromLocal()
    return id
  }
  async function updateClient(id, patch) {
    const existing = await db.clients.get(id)
    if (!existing) { fail(null, 'Could not update client'); return }
    await queueWrite('clients', 'update', { ...existing, ...patch, id })
    await refreshFromLocal()
  }
  async function deleteClient(id) {
    await queueWrite('clients', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Vouchers ----
  async function insertVoucherRecord(voucher, opts) {
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), number: null, ...voucher }
    // "cash" / "CASH" typed on a line is saved as the Chart of Accounts
    // spelling ("Cash"), so one account never splits into several.
    if (rec.entries) rec.entries = canonicalEntries(rec.entries, accounts)
    if (blockedByClosing(voucherPeriodDate(rec))) return null
    await queueWrite('vouchers', 'insert', rec, opts)
    return id
  }
  async function addVoucher(voucher) {
    const id = await insertVoucherRecord(voucher)
    await refreshFromLocal()
    return id
  }
  async function updateVoucher(id, patch) {
    const existing = await db.vouchers.get(id)
    if (!existing) { fail(null, 'Could not update voucher'); return false }
    // Both dates checked — can't edit a voucher sitting in a closed
    // period, and can't move an open voucher into one either.
    if (blockedByClosing(voucherPeriodDate(existing)) || blockedByClosing(voucherPeriodDate({ ...existing, ...patch }))) return false
    if (patch.entries) patch = { ...patch, entries: canonicalEntries(patch.entries, accounts) }
    await queueWrite('vouchers', 'update', { ...existing, ...patch, id })
    await refreshFromLocal()
    return true // callers can tell a saved change from a refused one
  }
  async function deleteVoucher(id) {
    const existing = await db.vouchers.get(id)
    if (existing && blockedByClosing(voucherPeriodDate(existing))) return
    await queueWrite('vouchers', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Voucher attachments (receipts, etc.) ----
  // Unlike everything else in this store, these talk to Supabase Storage
  // directly rather than going through the offline queue — a file upload
  // isn't a small JSON write that can wait quietly in IndexedDB until
  // reconnection, it needs a real connection right now. If the user is
  // offline, these will simply fail with a clear error rather than
  // pretending to queue something that can't actually be queued this way.
  const ATTACHMENTS_BUCKET = 'voucher-attachments'

  async function uploadVoucherAttachment(voucherId, file) {
    const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '_')
    const path = `${userId}/${voucherId}/${Date.now()}-${safeName}`
    const { error } = await supabase.storage.from(ATTACHMENTS_BUCKET).upload(path, file)
    if (error) throw error

    const attachment = {
      id: crypto.randomUUID(),
      name: file.name,
      path,
      size: file.size,
      uploadedAt: new Date().toISOString(),
    }
    const existing = await db.vouchers.get(voucherId)
    const attachments = [...(existing?.attachments || []), attachment]
    await updateVoucher(voucherId, { attachments })
    return attachment
  }

  async function getVoucherAttachmentUrl(path) {
    // Signed URL, not a public one — the bucket is private, matching every
    // other table's owner-only access. Expires in an hour; if someone
    // holds the tab open longer than that and clicks again, a fresh one
    // gets generated, no different from any other "view" action.
    const { data, error } = await supabase.storage.from(ATTACHMENTS_BUCKET).createSignedUrl(path, 3600)
    if (error) throw error
    return data.signedUrl
  }

  async function deleteVoucherAttachment(voucherId, attachmentId) {
    const existing = await db.vouchers.get(voucherId)
    if (!existing) return
    const target = (existing.attachments || []).find(a => a.id === attachmentId)
    if (!target) return
    const { error } = await supabase.storage.from(ATTACHMENTS_BUCKET).remove([target.path])
    if (error) throw error
    const attachments = (existing.attachments || []).filter(a => a.id !== attachmentId)
    await updateVoucher(voucherId, { attachments })
  }

  // ---- Bills ----
  function coaName(preferred, fallback, accountList) {
    const match = accountList.find(a => a.name.trim().toLowerCase() === preferred.toLowerCase())
    return match ? match.name : (fallback || preferred)
  }

  const liveVouchers = () => liveRowsFor('vouchers', userId)
  // What an invoice's own voucher should say. The invoice number is its
  // reference, or reports would count the invoice twice.
  function invoiceVoucherFields(bill) {
    return {
      date: bill.date || todayLocal(),
      memo: `Invoice ${bill.number || ''} — ${bill.clientName || ''}`,
      reference: bill.number || null,
      clientId: bill.clientId || '',
      // The customer is recorded on the receivable line itself, so the
      // Subsidiary Ledger knows exactly who owes this amount.
      entries: invoiceEntries(bill, {
        receivable: bill.receivableAccount || coaName('Accounts Receivable', null, accounts),
        revenue: bill.revenueAccount || coaName('Service Revenue', 'Sales Revenue', accounts),
        taxAccount: coaName(salesTaxAccount(settings.taxScheme), null, accounts),
      }),
    }
  }
  // Needs a number, or the database refuses it. Returns null if refused.
  async function postInvoiceVoucher(bill) {
    const fields = invoiceVoucherFields(bill)
    return insertVoucherRecord({ type: 'general', number: nextVoucherNumber('general', fields.date, await liveVouchers()), ...fields }, { silent: true })
  }

  async function addBill(bill) {
    if (blockedByClosing(bill.date || todayLocal())) return null
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), number: null, status: 'unpaid', ...bill }
    await queueWrite('bills', 'insert', rec)

    await postInvoiceVoucher(rec)

    await refreshFromLocal()
    return id
  }

  async function updateBill(id, patch) {
    const existing = await db.bills.get(id)
    if (!existing) { fail(null, 'Could not update invoice'); return }
    const updated = { ...existing, ...patch, id }
    const paying = patch.status === 'paid' && existing.status !== 'paid'
    if (paying && blockedByClosing(patch.paidDate || todayLocal())) return

    // The books follow the invoice: changing what it says changes its voucher
    // too. Refused as a whole if that voucher is in a closed period.
    const all = await liveVouchers()
    const own = findInvoiceVoucher(existing, all)
    const collection = all.find(v => isCollectionVoucher(v, existing))
    const differs = k => (['total', 'tax'].includes(k) ? Math.abs((parseFloat(updated[k]) || 0) - (parseFloat(existing[k]) || 0)) > 0.004 : (updated[k] || '') !== (existing[k] || ''))
    const invoiceChanged = ['date', 'dueDate', 'clientId', 'clientName', 'total', 'tax', 'receivableAccount', 'revenueAccount'].some(differs)
    const paymentChanged = ['clientId', 'clientName', 'total', 'receivableAccount'].some(differs)
    if (invoiceChanged && own && (blockedByClosing(voucherPeriodDate(own)) || blockedByClosing(updated.date))) return
    if (paymentChanged && collection && blockedByClosing(voucherPeriodDate(collection))) return

    await queueWrite('bills', 'update', updated)
    if (invoiceChanged && own) await queueWrite('vouchers', 'update', { ...own, ...invoiceVoucherFields(updated) }, { silent: true })

    const receivable = updated.receivableAccount || coaName('Accounts Receivable', null, accounts)
    const collectionFields = cashAccount => ({
      memo: `Collection for ${updated.number || 'invoice'} — ${updated.clientName || ''}`,
      reference: updated.number || null,
      clientId: updated.clientId || '',
      entries: [
        { account: cashAccount, description: `Cash received from ${updated.clientName || ''}`, debit: updated.total, credit: 0 },
        { account: receivable, description: `Clear receivable`, debit: 0, credit: updated.total, clientId: updated.clientId || '' },
      ],
    })
    if (paymentChanged && collection) {
      const cash = (collection.entries || []).find(e => parseFloat(e.debit) > 0)?.account || 'Cash'
      await queueWrite('vouchers', 'update', { ...collection, ...collectionFields(cash) }, { silent: true })
    }

    // An invoice whose own entry was lost gets it back before the payment; a
    // payment alone would leave the receivable negative. If that can't be
    // posted (closed period), leave both out: reports then count the invoice
    // from Billing itself, as they already did.
    if (paying && !collection && (own || await postInvoiceVoucher(updated))) {
      const date = patch.paidDate || todayLocal()
      await insertVoucherRecord({
        type: 'general', number: nextVoucherNumber('general', date, await liveVouchers()), date,
        ...collectionFields(coaName(patch.cashAccount || 'Cash', null, accounts)),
      }, { silent: true })
    }
    await refreshFromLocal()
  }
  // Takes the invoice's vouchers with it, or its amount would stay in the books.
  async function deleteBill(id) {
    const bill = await db.bills.get(id)
    if (!bill) return
    const all = await liveVouchers()
    const linked = [findInvoiceVoucher(bill, all), ...all.filter(v => isCollectionVoucher(v, bill))].filter(Boolean)
    if (linked.some(v => blockedByClosing(voucherPeriodDate(v)))) return
    for (const v of linked) await queueWrite('vouchers', 'delete', { id: v.id }, { silent: true })
    await queueWrite('bills', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Point of Sale ----
  async function addMenuItem(item) {
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), active: true, ...item }
    await queueWrite('menuItems', 'insert', rec)
    await refreshFromLocal()
    return id
  }
  async function updateMenuItem(id, patch) {
    const existing = await db.menuItems.get(id)
    if (!existing) { fail(null, 'Could not update menu item'); return }
    await queueWrite('menuItems', 'update', { ...existing, ...patch, id })
    await refreshFromLocal()
  }
  async function deleteMenuItem(id) {
    await queueWrite('menuItems', 'delete', { id })
    await refreshFromLocal()
  }

  // Rings up a sale: saves the POS-specific record (what was ordered, how
  // it was paid) AND auto-posts the matching accounting voucher in the
  // same call — same reasoning as addBill above, just immediate-payment
  // instead of invoice-then-collect. Dr Cash for the full total; Cr Sales
  // Revenue for the subtotal; Cr VAT Payable for the tax portion, only if
  // there's actually tax to record (a Percentage-Tax business or a
  // non-taxed sale wouldn't have this line).
  async function addPosSale(sale) {
    const id = crypto.randomUUID()
    const date = sale.date || todayLocal()
    if (blockedByClosing(date)) return null
    const number = nextPosSaleNumber(date, posSales)

    // The sale record is written BEFORE the voucher, deliberately — if
    // something interrupts this function partway through (the tab
    // closing, a crash), the worse of the two possible half-finished
    // states is an accounting voucher sitting in the books with no sale
    // record to explain it. A sale record that simply hasn't posted to
    // the books yet is the safer, more recoverable failure to land on.
    const rec = {
      id, userId, createdAt: new Date().toISOString(), number, date,
      items: sale.items, subtotal: sale.subtotal, tax: sale.tax, total: sale.total,
      paymentMethod: sale.paymentMethod || 'cash',
      reference: number, // set below once the voucher actually exists — see reference note
    }
    await queueWrite('posSales', 'insert', rec)

    // Card payments post to the same Cash account as cash payments for
    // now — a reasonable simplification for a small business, but if a
    // separate bank/card clearing account is ever wanted, this is the
    // one line to change.
    const cashAccount = coaName('Cash', null, accounts)
    const revAccount = coaName('Sales Revenue', 'Service Revenue', accounts)
    const vatAccount = coaName('VAT Payable', null, accounts)

    const entries = [
      { account: cashAccount, description: `POS sale ${number}`, debit: sale.total, credit: 0 },
      { account: revAccount, description: `POS sale ${number}`, debit: 0, credit: sale.subtotal },
    ]
    if (sale.tax > 0 && vatAccount) {
      entries.push({ account: vatAccount, description: `VAT on POS sale ${number}`, debit: 0, credit: sale.tax })
    }

    await insertVoucherRecord({
      type: 'sales',
      number: nextVoucherNumber('sales', date, vouchers),
      date,
      memo: `POS sale ${number}`,
      reference: number,
      entries,
    }, { silent: true })

    await refreshFromLocal()
    return id
  }

  // ---- Raw Materials ----
  // Current stock isn't stored as a running total anywhere — it's always
  // computed fresh as opening_stock + the sum of every entry, the same
  // way the original app did it. That avoids a stored total ever quietly
  // drifting out of sync with the entries that are supposed to explain it.
  async function addRawMaterial(material) {
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), unit: 'kg', openingStock: 0, ...material }
    await queueWrite('rawMaterials', 'insert', rec)
    await refreshFromLocal()
    return id
  }
  async function updateRawMaterial(id, patch) {
    const existing = await db.rawMaterials.get(id)
    if (!existing) { fail(null, 'Could not update raw material'); return }
    await queueWrite('rawMaterials', 'update', { ...existing, ...patch, id })
    await refreshFromLocal()
  }
  async function deleteRawMaterial(id) {
    // Mirrors the original app's warning: this also orphans any entries
    // and assembly recipe lines pointing at this material. The app
    // doesn't cascade-delete those automatically (same as before) — they
    // just stop resolving to a real material.
    await queueWrite('rawMaterials', 'delete', { id })
    await refreshFromLocal()
  }

  async function addRawMaterialEntry(entry) {
    const id = crypto.randomUUID()
    const rec = {
      id, userId, createdAt: new Date().toISOString(),
      entryType: 'intake', date: todayLocal(),
      ...entry,
    }
    await queueWrite('rawMaterialEntries', 'insert', rec)
    await refreshFromLocal()
    return id
  }
  async function updateRawMaterialEntry(id, patch) {
    const existing = await db.rawMaterialEntries.get(id)
    if (!existing) { fail(null, 'Could not update entry'); return }
    await queueWrite('rawMaterialEntries', 'update', { ...existing, ...patch, id })
    await refreshFromLocal()
  }
  async function deleteRawMaterialEntry(id) {
    await queueWrite('rawMaterialEntries', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Products ----
  async function addProduct(product) {
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), unit: 'pc', openingStock: 0, ...product }
    await queueWrite('products', 'insert', rec)
    await refreshFromLocal()
    return id
  }
  async function updateProduct(id, patch) {
    const existing = await db.products.get(id)
    if (!existing) { fail(null, 'Could not update product'); return }
    await queueWrite('products', 'update', { ...existing, ...patch, id })
    await refreshFromLocal()
  }
  async function deleteProduct(id) {
    // Same as the original app: doesn't cascade-clean assembly recipe
    // rows pointing at this product — they just stop resolving to a real
    // product, same tradeoff as deleting a raw material.
    await queueWrite('products', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Assembly (bill of materials) ----
  // Saving a recipe REPLACES the full set of ingredient rows for that
  // product — delete everything currently on file for it, then insert
  // the new set in one go. Matches the original app's approach: simpler
  // and less error-prone than trying to diff and patch individual rows.
  async function saveAssemblyRecipe(productId, rows) {
    const existing = assemblyItems.filter(a => a.productId === productId)
    for (const row of existing) {
      await queueWrite('assemblyItems', 'delete', { id: row.id })
    }
    for (const row of rows) {
      const id = crypto.randomUUID()
      await queueWrite('assemblyItems', 'insert', {
        id, userId, createdAt: new Date().toISOString(),
        productId, rawMaterialId: row.rawMaterialId, quantityPerUnit: row.quantityPerUnit,
      })
    }
    await refreshFromLocal()
  }

  // ---- Production ----
  // Logging a production batch auto-consumes the product's recipe by
  // inserting negative raw_material_entries rows (entry_type =
  // 'consumption'), tagged with productionEntryId so they can be found
  // again for edits/deletes. Adjustment entries (is_adjustment: true)
  // skip this entirely — a manual finished-goods correction doesn't
  // consume any raw material.
  async function consumeRawMaterialsForProduction(productionEntryId, productId, quantity, date) {
    const recipe = assemblyItems.filter(a => a.productId === productId)
    for (const r of recipe) {
      await queueWrite('rawMaterialEntries', 'insert', {
        id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(),
        rawMaterialId: r.rawMaterialId,
        quantity: -(Number(r.quantityPerUnit) * Number(quantity)),
        date, batchNotes: 'Auto-consumed for production batch',
        entryType: 'consumption', productionEntryId,
      })
    }
  }

  async function removeConsumptionEntriesFor(productionEntryId) {
    const toRemove = rawMaterialEntries.filter(e => e.productionEntryId === productionEntryId && e.entryType === 'consumption')
    for (const e of toRemove) {
      await queueWrite('rawMaterialEntries', 'delete', { id: e.id })
    }
  }

  async function addProductionEntry(entry) {
    const id = crypto.randomUUID()
    const rec = {
      id, userId, createdAt: new Date().toISOString(),
      isAdjustment: false, batchNotes: null,
      ...entry,
    }
    await queueWrite('productionEntries', 'insert', rec)
    if (!rec.isAdjustment) {
      await consumeRawMaterialsForProduction(id, rec.productId, rec.quantity, rec.date)
    }
    await refreshFromLocal()
    return id
  }
  async function updateProductionEntry(id, patch) {
    const existing = await db.productionEntries.get(id)
    if (!existing) { fail(null, 'Could not update production entry'); return }
    const updated = { ...existing, ...patch, id }
    await queueWrite('productionEntries', 'update', updated)
    if (!updated.isAdjustment) {
      // Recipe or quantity may have changed — clear the old consumption
      // entries this run created and recompute from scratch, same as the
      // original app.
      await removeConsumptionEntriesFor(id)
      await consumeRawMaterialsForProduction(id, updated.productId, updated.quantity, updated.date)
    }
    await refreshFromLocal()
  }
  async function deleteProductionEntry(id) {
    // Fixed from the original app: also clean up the raw material this
    // batch consumed, not just the production_entries row — otherwise
    // stock stays permanently reduced for a batch that no longer exists.
    await removeConsumptionEntriesFor(id)
    await queueWrite('productionEntries', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Sales (invoices) ----
  // Only Cash and Credit exist as payment types here — the original
  // app's third type, 'Consign', drives a whole separate FIFO settlement
  // system (Countering) that isn't ported. DBC-specific addition: unlike
  // the original app (which never touched accounting at all), creating an
  // invoice here auto-posts a matching voucher — Dr Cash for Cash, Dr
  // Accounts Receivable for Credit; Cr Sales Revenue for the total —
  // and editing or deleting the invoice keeps that voucher in step.
  // A line left without an amount sells at the product's price. Worked out
  // once, on saving, so the books get it and a later price change doesn't
  // rewrite old sales.
  function priced(items) {
    return items.map(it => {
      const price = Number(products.find(p => p.id === it.productId)?.unitPrice) || 0
      return { ...it, amount: it.amount ?? Math.round(Number(it.quantity) * price * 100) / 100 }
    })
  }
  const saleTotal = items => Math.round(items.reduce((s, it) => s + Number(it.amount || 0), 0) * 100) / 100
  const findSalesVoucher = (inv, all) => (inv.reference ? all.find(v => v.type === 'sales' && v.number === inv.reference && v.reference === inv.reference) : undefined)
  function salesVoucherFields(inv, total) {
    const cashAccount = coaName('Cash', null, accounts)
    const vat = vatInside(total, settings)
    const debitAccount = inv.paymentType === 'Credit' ? (coaName('Accounts Receivable', null, accounts) || cashAccount) : cashAccount
    return {
      date: inv.date,
      memo: `Sales invoice${inv.referenceNo ? ` ${inv.referenceNo}` : ''}${inv.client ? ` — ${inv.client}` : ''}`,
      entries: [
        { account: debitAccount, description: 'Sales invoice', debit: total, credit: 0 },
        { account: coaName('Sales Revenue', 'Service Revenue', accounts), description: 'Sales invoice', debit: 0, credit: Math.round((total - vat) * 100) / 100 },
        ...(vat ? [{ account: coaName(salesTaxAccount('vat'), null, accounts), description: 'VAT included in the price', debit: 0, credit: vat }] : []),
      ],
    }
  }
  // Posts a sale's voucher and links the two. Written after the sale itself:
  // if this is interrupted, a sale not yet in the books is a safer thing to be
  // left with than a voucher with no sale behind it.
  async function postSalesVoucher(inv, total) {
    const number = nextVoucherNumber('sales', inv.date, await liveVouchers())
    if (await insertVoucherRecord({ type: 'sales', number, reference: number, ...salesVoucherFields(inv, total) }, { silent: true })) {
      await queueWrite('invoices', 'update', { ...inv, reference: number })
    }
  }
  async function insertInvoiceItems(invoiceId, items) {
    for (const item of items) {
      await queueWrite('invoiceItems', 'insert', {
        id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(),
        invoiceId, productId: item.productId, quantity: item.quantity, amount: item.amount,
      })
    }
  }

  async function addSalesInvoice(invoice, rawItems) {
    const id = crypto.randomUUID()
    const date = invoice.date || todayLocal()
    if (blockedByClosing(date)) return null
    const items = priced(rawItems)
    const inv = { id, userId, createdAt: new Date().toISOString(), reference: null, ...invoice, date }
    await queueWrite('invoices', 'insert', inv)
    await insertInvoiceItems(id, items)
    const total = saleTotal(items)
    if (total > 0) await postSalesVoucher(inv, total)
    await refreshFromLocal()
    return id
  }

  // The books follow the sale: its voucher is updated, added or removed to
  // match. Refused as a whole if that voucher is in a closed period.
  async function updateSalesInvoice(id, patch, rawItems) {
    const existing = await db.invoices.get(id)
    if (!existing) { fail(null, 'Could not update invoice'); return }
    const inv = { ...existing, ...patch, id }
    const voucher = findSalesVoucher(existing, await liveVouchers())
    if (blockedByClosing(inv.date) || (voucher && blockedByClosing(voucherPeriodDate(voucher)))) return

    const oldItems = (await liveRowsFor('invoiceItems', userId)).filter(it => it.invoiceId === id)
    const items = priced(rawItems || oldItems)
    await queueWrite('invoices', 'update', inv)
    if (rawItems) {
      for (const it of oldItems) await queueWrite('invoiceItems', 'delete', { id: it.id })
      await insertInvoiceItems(id, items)
    }
    const total = saleTotal(items)
    if (voucher && total > 0) {
      const fields = salesVoucherFields(inv, total)
      // Fixing a note or date shouldn't recompute an old sale's tax at today's rate.
      if (inv.paymentType === existing.paymentType && Math.abs(voucherTotals(voucher.entries).debit - total) < 0.005) fields.entries = voucher.entries
      await queueWrite('vouchers', 'update', { ...voucher, ...fields }, { silent: true })
    }
    else if (voucher) await queueWrite('vouchers', 'delete', { id: voucher.id }, { silent: true })
    else if (total > 0) await postSalesVoucher(inv, total)
    await refreshFromLocal()
  }

  async function deleteSalesInvoice(id) {
    const inv = await db.invoices.get(id)
    if (!inv) return
    const voucher = findSalesVoucher(inv, await liveVouchers())
    if (voucher && blockedByClosing(voucherPeriodDate(voucher))) return
    if (voucher) await queueWrite('vouchers', 'delete', { id: voucher.id }, { silent: true })
    for (const it of (await liveRowsFor('invoiceItems', userId)).filter(it => it.invoiceId === id)) await queueWrite('invoiceItems', 'delete', { id: it.id })
    await queueWrite('invoices', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Closing Books ----
  // Done entirely client-side against the already-synced vouchers and
  // accounts, same as every other report in this app (Trial Balance,
  // Financial Reports, Cash Flow) — there's no server-side aggregation
  // step to keep in sync with those.
  // Which date a voucher "belongs to" for closing purposes — its own date,
  // or its creation date if it was never given one. The database lock
  // trigger (migration 021) uses this exact same rule, so what the app
  // counts in a closing and what the database locks always agree.
  function voucherPeriodDate(v) {
    return v.date || (v.createdAt || '').slice(0, 10)
  }

  function computePeriodNetActivity(periodStart, closedThrough) {
    const balances = {}
    for (const v of vouchers) {
      // Same rule as every report (postedOnly): only explicit drafts are
      // skipped. Older vouchers with no posted flag count as posted.
      if (v.posted === false) continue
      const vDate = voucherPeriodDate(v)
      if (!vDate || vDate > closedThrough) continue
      if (periodStart && vDate < periodStart) continue
      for (const e of (v.entries || [])) {
        // Matched ignoring capitalization ("sales revenue" = "Sales Revenue"),
        // and totaled under the chart's spelling — an exact match here used
        // to leave differently-typed lines OUT of the closing entry.
        const acct = findAccount(accounts, e.account)
        if (!acct || (acct.type !== 'revenue' && acct.type !== 'expense')) continue
        const debit = Number(e.debit) || 0
        const credit = Number(e.credit) || 0
        const delta = acct.type === 'revenue' ? (credit - debit) : (debit - credit)
        balances[acct.name] = (balances[acct.name] || 0) + delta
      }
    }
    return balances
  }

  // A new closing always starts the day after the latest open (not
  // reopened) closing left off — so closings chain together instead of
  // needing a fiscal-year setting this app doesn't otherwise have. The
  // very first closing has no lower bound at all.
  function nextPeriodStart() {
    const open = periodClosings.filter(p => !p.reopened)
    if (open.length === 0) return null
    const latest = open.reduce((a, b) => (a.closedThrough > b.closedThrough ? a : b))
    // Date math done in UTC on purpose. Doing it in local time and then
    // calling toISOString() (which is UTC) shifts the result back a day
    // in the Philippines (UTC+8) — the next period would start ON the
    // previous period's last day, re-counting that day and its closing
    // entries a second time.
    const d = new Date(latest.closedThrough + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + 1)
    return d.toISOString().slice(0, 10)
  }

  async function closeBooks({ closedThrough, retainedEarningsAccount }) {
    const openClosings = periodClosings.filter(p => !p.reopened)
    if (openClosings.some(p => p.closedThrough >= closedThrough)) {
      throw new Error('This date is before or equal to an existing closing. Pick a later date, or reopen that closing first.')
    }
    const periodStart = nextPeriodStart()
    const balances = computePeriodNetActivity(periodStart, closedThrough)

    // Every balance is rounded to the cent FIRST, and net income is built
    // from those rounded figures — summing raw floats across hundreds of
    // vouchers drifts (e.g. 1309.9599999999998), and a closing voucher
    // has to balance to the exact centavo.
    const cents = x => Math.round(x * 100) / 100
    const entries = []
    let netIncome = 0
    for (const [accountName, rawBalance] of Object.entries(balances)) {
      const balance = cents(rawBalance)
      if (Math.abs(balance) < 0.01) continue
      const acct = findAccount(accounts, accountName)
      if (acct.type === 'revenue') {
        entries.push({ account: accountName, description: 'Closing entry', debit: String(balance), credit: '' })
        netIncome += balance
      } else {
        entries.push({ account: accountName, description: 'Closing entry', debit: '', credit: String(balance) })
        netIncome -= balance
      }
    }
    if (entries.length === 0) {
      throw new Error('Nothing to close — no posted revenue or expense activity in this period.')
    }
    netIncome = cents(netIncome)
    if (Math.abs(netIncome) >= 0.01) {
      if (netIncome > 0) {
        entries.push({ account: retainedEarningsAccount, description: 'Net income for period', debit: '', credit: String(netIncome) })
      } else {
        entries.push({ account: retainedEarningsAccount, description: 'Net loss for period', debit: String(-netIncome), credit: '' })
      }
    }

    const voucherId = await insertVoucherRecord({
      type: 'general',
      number: nextVoucherNumber('general', closedThrough, await liveVouchers()),
      date: closedThrough,
      posted: true,
      reference: '', memo: `Closing entry through ${closedThrough}`, payee: '', payeeTin: '', payeeAddress: '', clientId: '',
      entries,
    }, { silent: true })
    if (!voucherId) throw new Error('Could not post the closing voucher.')

    const closingId = crypto.randomUUID()
    await queueWrite('periodClosings', 'insert', {
      id: closingId, userId, createdAt: new Date().toISOString(),
      periodStart, closedThrough, retainedEarningsAccount, netIncome,
      closingVoucherId: voucherId, reopened: false,
    })
    await refreshFromLocal()
    return { netIncome, voucherId }
  }

  // Only the most recent open closing can be reopened — standard practice,
  // and it keeps periods chained end-to-end instead of leaving a reopened
  // hole in the middle with closed periods on either side of it.
  function latestOpenClosingId() {
    const open = periodClosings.filter(p => !p.reopened)
    if (open.length === 0) return null
    return open.reduce((a, b) => (a.closedThrough > b.closedThrough ? a : b)).id
  }

  async function reopenPeriod(closingId) {
    const closing = periodClosings.find(p => p.id === closingId)
    if (!closing) return
    if (closingId !== latestOpenClosingId()) {
      throw new Error('Only the most recent closing can be reopened. Reopen the later ones first.')
    }
    // Reopened is written FIRST — that's what lifts the database-level
    // lock (migration 021's trigger), which then lets the very next step
    // delete the closing voucher. Writes replay through the offline queue
    // in the order they were made, so this ordering holds even if both
    // are queued while offline.
    await queueWrite('periodClosings', 'update', { ...closing, reopened: true, reopenedAt: new Date().toISOString() })
    // The closing voucher is deleted outright rather than just unposted —
    // a leftover draft "closing entry" is an accident waiting to happen:
    // posting it later would close the same period twice. Closing the
    // period again simply creates a fresh, correct one.
    if (closing.closingVoucherId && vouchers.some(v => v.id === closing.closingVoucherId)) {
      await queueWrite('vouchers', 'delete', { id: closing.closingVoucherId })
    }
    await refreshFromLocal()
  }

  function isDateLocked(date) {
    if (!date) return false
    return periodClosings.some(p => !p.reopened && date <= p.closedThrough && (!p.periodStart || date >= p.periodStart))
  }

  const LOCKED_MSG = 'That date is in a closed accounting period. Reopen the period in Closing Books first if it needs correcting.'
  // Backstop for every code path that writes a voucher (the Vouchers page,
  // plus Billing, POS, and Sales, which auto-post their own). Shows the
  // app-wide error banner and tells the caller to skip the write, rather
  // than throwing — a thrown error in a page that doesn't catch it just
  // silently vanishes. Without this, a blocked write would still be
  // rejected by the database lock, but only later, at sync time, as a
  // confusing after-the-fact conflict.
  function blockedByClosing(date) {
    if (!isDateLocked(date)) return false
    fail(null, LOCKED_MSG)
    return true
  }

  // ---- Report a Problem ----
  // Goes straight to Supabase, not through the offline queue — same
  // reasoning as voucher attachments: uploading a screenshot needs a
  // real connection anyway, and a report the admin can't see yet because
  // it's still waiting to sync offline isn't very useful as a report.
  const [myReports, setMyReports] = useState([])

  async function loadMyReports() {
    if (!userId) return
    const { data, error: err } = await supabase
      .from('reports')
      .select('id, category, description, page, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20)
    if (!err && data) setMyReports(data)
  }

  async function submitReport({ description, category, selectedText, page, screenshotFile }) {
    let screenshotPath = null
    if (screenshotFile) {
      const path = `${userId}/${crypto.randomUUID()}.jpg`
      const { error: upErr } = await supabase.storage.from('report-screenshots').upload(path, screenshotFile)
      if (upErr) throw upErr
      screenshotPath = path
    }

    const screenInfo = `${window.innerWidth}x${window.innerHeight} · ${navigator.userAgent}`

    const { error: err } = await supabase.from('reports').insert({
      user_id: userId,
      company: settings?.company || null,
      email: userEmail || null,
      page: page || null,
      category: category || 'bug',
      description,
      selected_text: selectedText || null,
      screenshot_path: screenshotPath,
      screen_info: screenInfo,
      status: 'new',
    })
    if (err) throw err
    await loadMyReports()
  }

  // ---- Accounts (Chart of Accounts) ----
  // No two accounts may share a name (any capitalization) or a code. Checked
  // here so EVERY way of adding or renaming an account is covered, against
  // what's actually saved on this device right now (not a possibly stale
  // copy), and one write at a time so a double-click can't slip two through.
  const accountWrites = useRef(Promise.resolve())
  const oneAtATime = fn => (accountWrites.current = accountWrites.current.then(fn, fn))
  const clean = a => ({ ...a, name: (a.name || '').trim(), code: String(a.code ?? '').trim() })

  function addAccount(account) {
    return oneAtATime(async () => {
      const rec0 = clean(account)
      const dup = findDuplicateAccount(await liveRowsFor('accounts', userId), rec0)
      if (dup) { showToast(duplicateAccountMessage(dup), 'error', 6000); return null }
      const id = crypto.randomUUID()
      await queueWrite('accounts', 'insert', { id, userId, createdAt: new Date().toISOString(), ...rec0 })
      await refreshFromLocal()
      return id
    })
  }
  function updateAccount(id, patch) {
    return oneAtATime(async () => {
      const existing = await db.accounts.get(id)
      if (!existing) { fail(null, 'Could not update account'); return false }
      const next = clean({ ...existing, ...patch, id })
      const dup = findDuplicateAccount(await liveRowsFor('accounts', userId), next, id)
      if (dup) { showToast(duplicateAccountMessage(dup), 'error', 6000); return false }
      await queueWrite('accounts', 'update', next)
      await refreshFromLocal()
      return true
    })
  }
  async function deleteAccount(id) {
    await queueWrite('accounts', 'delete', { id })
    await refreshFromLocal()
  }
  // Adds only the starter accounts that aren't there yet, so clicking the
  // button twice (or after adding some by hand) never makes duplicates.
  function seedDefaultAccounts() {
    return oneAtATime(async () => {
      const have = await liveRowsFor('accounts', userId)
      for (const acc of DEFAULT_ACCOUNTS) {
        if (findDuplicateAccount(have, acc)) continue
        const rec = { id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(), ...acc }
        await queueWrite('accounts', 'insert', rec)
        have.push(rec)
      }
      await refreshFromLocal()
    })
  }

  // "Use Starter Chart of Accounts" above only ever shows up when someone
  // has zero accounts — so if the starter pack itself later gets a new
  // account added to it (like Withholding Tax Receivable was), anyone who
  // already ran the starter pack before that has no way to pick up the
  // addition except adding it by hand. This adds just whatever starter
  // accounts aren't already present by name, leaving everything else
  // (including any accounts the user renamed, edited, or added
  // themselves) completely untouched.
  function missingStarterAccounts() {
    // Same rule as adding them: skipped if the name OR the code is already used.
    return DEFAULT_ACCOUNTS.filter(acc => !findDuplicateAccount(accounts, acc))
  }

  function addMissingStarterAccounts() {
    return oneAtATime(async () => {
      const have = await liveRowsFor('accounts', userId)
      let added = 0
      for (const acc of DEFAULT_ACCOUNTS) {
        if (findDuplicateAccount(have, acc)) continue // same name, or its code already taken
        const rec = { id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(), ...acc }
        await queueWrite('accounts', 'insert', rec)
        have.push(rec); added++
      }
      await refreshFromLocal()
      return added
    })
  }

  // ---- Voucher Templates ----
  async function addTemplate(template) {
    const id = crypto.randomUUID()
    const rec = { id, userId, createdAt: new Date().toISOString(), ...template }
    await queueWrite('templates', 'insert', rec)
    await refreshFromLocal()
    return id
  }
  async function deleteTemplate(id) {
    await queueWrite('templates', 'delete', { id })
    await refreshFromLocal()
  }

  // ---- Settings ----
  async function updateSettings(patch) {
    const next = { ...settings, ...patch, userId }
    await queueWrite('settings', 'update', next)
    await refreshFromLocal()
  }

  // ---- Backup & restore ----
  // plan comes from planRestore() in lib/backup.js and was shown to the
  // person before they confirmed. 'replace' removes everything first —
  // closed periods first, so their locks don't block the rest, then the
  // other tables in reverse dependency order. Records are written in the
  // plan's order (closed periods last) and synced once at the end.
  async function restoreBackup(plan, tableOrder) {
    const current = { accounts, clients, vouchers, bills, templates, menuItems, posSales, rawMaterials, rawMaterialEntries,
      products, assemblyItems, productionEntries, invoices, invoiceItems, periodClosings }
    const opts = { silent: true, deferSync: true }
    if (plan.mode === 'replace') {
      for (const key of [...tableOrder].reverse()) for (const r of current[key] || []) await queueWrite(key, 'delete', { id: r.id }, opts)
    }
    let written = 0
    for (const [key, records] of plan.steps) {
      for (const rec of records) { await queueWrite(key, 'insert', { ...rec, userId }, opts); written++ }
    }
    if (plan.settings) {
      // Company details come back from the backup; passwords and Team
      // Members stay exactly as they are now (they're never in the file).
      const keep = { deletePasswordHash: settings.deletePasswordHash, pwSalt: settings.pwSalt, teamMembers: settings.teamMembers, voucherPasswords: settings.voucherPasswords,
        // Who this account belongs to and whether it's approved aren't the backup's to change.
        email: settings.email, approved: settings.approved }
      await queueWrite('settings', 'update', { ...settings, ...plan.settings, ...keep, userId }, opts)
    }
    // A restored voucher whose number was already taken came in without
    // one; give it the next free number now rather than on the next reload.
    if (plan.renumbered) await backfillMissingNumbers()
    await refreshFromLocal()
    syncNow()
    return written
  }

  // ---- Danger zone ----
  async function deleteAllData() {
    // Closings go first — otherwise every voucher inside a closed period
    // would be refused by the database lock, and "delete all" would quietly
    // leave the locked ones behind.
    const receipts = vouchers.flatMap(v => (v.attachments || []).map(a => a.path)).filter(Boolean)
    const opts = { silent: true, deferSync: true }
    for (const table of ['periodClosings', 'vouchers', 'bills', 'invoiceItems', 'invoices', 'posSales', 'menuItems', 'rawMaterialEntries',
      'productionEntries', 'assemblyItems', 'products', 'rawMaterials', 'templates', 'accounts', 'clients']) {
      for (const r of await liveRowsFor(table, userId)) await queueWrite(table, 'delete', { id: r.id }, opts)
    }
    syncNow()
    // Receipt files live outside the ledger; if this fails (offline), they're only unused files.
    if (receipts.length) await supabase.storage.from(ATTACHMENTS_BUCKET).remove(receipts).catch(() => {})
    await refreshFromLocal()
  }

  return (
    <StoreContext.Provider value={{
      userId,
      clients, vouchers, bills, accounts, templates, settings, loading, loadFailed, retryLoad: () => setAttempt(n => n + 1), error,
      menuItems, posSales,
      rawMaterials, rawMaterialEntries,
      products, assemblyItems,
      productionEntries,
      invoices, invoiceItems,
      myReports,
      periodClosings,
      syncStatus, pending, conflicts, clearConflicts,
      clearError: () => setError(null),
      refresh,
      addClient, updateClient, deleteClient,
      addVoucher, updateVoucher, deleteVoucher,
      uploadVoucherAttachment, getVoucherAttachmentUrl, deleteVoucherAttachment,
      addBill, updateBill, deleteBill,
      addAccount, updateAccount, deleteAccount, seedDefaultAccounts,
      missingStarterAccounts, addMissingStarterAccounts,
      addTemplate, deleteTemplate,
      addMenuItem, updateMenuItem, deleteMenuItem, addPosSale,
      addRawMaterial, updateRawMaterial, deleteRawMaterial,
      addRawMaterialEntry, updateRawMaterialEntry, deleteRawMaterialEntry,
      addProduct, updateProduct, deleteProduct, saveAssemblyRecipe,
      addProductionEntry, updateProductionEntry, deleteProductionEntry,
      addSalesInvoice, updateSalesInvoice, deleteSalesInvoice,
      submitReport, loadMyReports,
      closeBooks, reopenPeriod, isDateLocked, computePeriodNetActivity, nextPeriodStart, latestOpenClosingId,
      updateSettings, deleteAllData, restoreBackup,
    }}>
      {children}
    </StoreContext.Provider>
  )
}

export function useStore() {
  return useContext(StoreContext)
}
