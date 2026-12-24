// Tests for the accounting math in src/utils.js. Run with: npm test
// Every expected figure below was worked out by hand, not copied from output.
process.env.TZ = 'Asia/Manila' // the bugs these guard against only show in UTC+8

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  voucherTotals, postedOnly, buildLedger, buildFinancialSections, foldBillingIntoSections,
  excludeClosingEntries, canonicalEntries, findAccount, coaTypeToSection, subsidiaryKind,
  buildSubsidiaryLedger, buildAging, isoDate, todayLocal, nextVoucherNumber, nextBillNumber,
  importRowAmounts, isInputVatAccount, isImportVatAccount, vatInside, htmlSafe, deletionLock, salesTaxSummary, isTaxSettlement, withholdingBase, isCashAccount, incomeFor, invoiceEntries,
  findInvoiceVoucher, findDuplicateAccount, duplicateAccountGroups, voucherContentKey, voucherLock, checkVoucherPassword,
  hashSecret, formatTin, normalizeTin, buildDataSummary,
} from '../src/utils.js'
import { adoptBackup } from '../src/lib/backup.js'

const accounts = [
  { id: 'cash', code: '1000', name: 'Cash', type: 'asset' },
  { id: 'ar', code: '1100', name: 'Accounts Receivable', type: 'asset' },
  { id: 'equip', code: '1400', name: 'Equipment', type: 'asset' },
  { id: 'ap', code: '2000', name: 'Accounts Payable', type: 'liability' },
  { id: 'vat', code: '2200', name: 'VAT Payable', type: 'liability' },
  { id: 'cap', code: '3000', name: 'Capital', type: 'equity' },
  { id: 're', code: '3100', name: 'Retained Earnings', type: 'equity' },
  { id: 'sales', code: '4000', name: 'Sales Revenue', type: 'revenue' },
  { id: 'rent', code: '5200', name: 'Rent Expense', type: 'expense' },
]
const dr = (account, amount, more) => ({ account, debit: String(amount), credit: '', ...more })
const cr = (account, amount, more) => ({ account, debit: '', credit: String(amount), ...more })
let n = 0
const voucher = (date, entries, more) => ({ id: `v${++n}`, number: `GJ 2026-${n}`, type: 'general', date, entries, ...more })
const sum = rows => Math.round(rows.reduce((t, r) => t + r.amount, 0) * 100) / 100
const amountOf = (rows, name) => rows.find(r => r.name === name)?.amount

// One small business: 50,000 capital, a 11,200 sale (12% VAT inside),
// 3,000 rent, 8,000 equipment.
const books = [
  voucher('2026-01-02', [dr('Cash', 50000), cr('Capital', 50000)]),
  voucher('2026-01-10', [dr('Cash', 11200), cr('Sales Revenue', 10000), cr('VAT Payable', 1200)]),
  voucher('2026-01-15', [dr('Rent Expense', 3000), cr('Cash', 3000)]),
  voucher('2026-01-20', [dr('Equipment', 8000), cr('Cash', 8000)]),
]
const sectionsOf = vouchers => buildFinancialSections(buildLedger(vouchers), accounts, vouchers)
function assertBalances(s) {
  const assets = sum(s.currentAssets) + sum(s.fixedAssets)
  const other = sum(s.currentLiabilities) + sum(s.equity) + sum(s.revenue) - sum(s.expenses)
  assert.ok(Math.abs(assets - other) < 0.005, `assets ${assets} but liabilities + equity + income ${other}`)
}

describe('voucher totals', () => {
  test('adds text and number amounts, and treats blanks as zero', () => {
    const t = voucherTotals([{ debit: '100.50', credit: '' }, { debit: 50, credit: null }, { credit: '150.50' }])
    assert.equal(t.debit, 150.5)
    assert.equal(t.credit, 150.5)
    assert.equal(t.balanced, true)
  })
  test('0.1 + 0.2 against 0.3 counts as balanced', () => {
    assert.equal(voucherTotals([dr('Cash', 0.1), dr('Cash', 0.2), cr('Capital', 0.3)]).balanced, true)
  })
  test('one centavo off is unbalanced', () => {
    assert.equal(voucherTotals([dr('Cash', 100), cr('Capital', 99.98)]).balanced, false)
  })
})

describe('drafts', () => {
  test('only posted: false is a draft; older vouchers with no flag count', () => {
    const kept = postedOnly([{ id: 1, posted: true }, { id: 2, posted: false }, { id: 3 }, { id: 4, posted: null }])
    assert.deepEqual(kept.map(v => v.id), [1, 3, 4])
  })
})

describe('ledger and trial balance', () => {
  test('total debits equal total credits', () => {
    const rows = Object.values(buildLedger(books))
    assert.equal(rows.reduce((t, r) => t + r.debit, 0), 72200)
    assert.equal(rows.reduce((t, r) => t + r.credit, 0), 72200)
  })
  test('"Cash", "cash" and " CASH " are one account', () => {
    const ledger = buildLedger([voucher('2026-01-01', [dr('Cash', 1), dr('cash', 2), dr(' CASH ', 4), cr('Capital', 7)])])
    assert.deepEqual(Object.keys(ledger).sort(), ['capital', 'cash'])
    assert.equal(ledger.cash.debit, 7)
  })
  test('saved lines take the Chart of Accounts spelling; unknown names stay as typed', () => {
    const out = canonicalEntries([dr(' cASH', 1), cr('Mystery', 1)], accounts)
    assert.deepEqual(out.map(e => e.account), ['Cash', 'Mystery'])
  })
  test('a blank name matches no account', () => assert.equal(findAccount(accounts, '  '), undefined))
})

describe('financial statements', () => {
  test('each account lands in the right section with the right amount', () => {
    const s = sectionsOf(books)
    assert.equal(amountOf(s.currentAssets, 'Cash'), 50200) // 50,000 + 11,200 - 3,000 - 8,000
    assert.equal(amountOf(s.fixedAssets, 'Equipment'), 8000)
    assert.equal(amountOf(s.currentLiabilities, 'VAT Payable'), 1200)
    assert.equal(amountOf(s.equity, 'Capital'), 50000)
    assert.equal(amountOf(s.revenue, 'Sales Revenue'), 10000)
    assert.equal(amountOf(s.expenses, 'Rent Expense'), 3000)
    assertBalances(s)
  })
  test('an account missing from the chart is still counted, and marked', () => {
    const s = sectionsOf([...books, voucher('2026-01-21', [dr('Fuel Expense', 500), cr('Cash', 500)])])
    assert.equal(amountOf(s.expenses, 'Fuel Expense ⚠'), 500)
    assertBalances(s)
  })
  test('asset codes 1500 to 1999 are fixed assets', () => {
    assert.equal(coaTypeToSection({ type: 'asset', name: 'Machinery', code: '1500' }), 'fixed-asset')
    assert.equal(coaTypeToSection({ type: 'asset', name: 'Inventory', code: '1200' }), 'current-asset')
  })
})

describe('closing entries', () => {
  const closing = voucher('2026-01-31', [dr('Sales Revenue', 10000), cr('Rent Expense', 3000), cr('Retained Earnings', 7000)])
  const closed = [...books, closing]
  const record = { closingVoucherId: closing.id, reopened: false }

  test('balance sheet keeps them: profit moves into Retained Earnings', () => {
    const s = sectionsOf(closed)
    assert.equal(amountOf(s.equity, 'Retained Earnings'), 7000)
    assert.equal(sum(s.revenue), 0)
    assertBalances(s)
  })
  test('income statement leaves them out, so a closed period still shows its income', () => {
    const s = sectionsOf(excludeClosingEntries(closed, [record]))
    assert.equal(sum(s.revenue) - sum(s.expenses), 7000)
  })
  test('a reopened closing is no longer treated as one', () => {
    assert.equal(excludeClosingEntries(closed, [{ ...record, reopened: true }]).length, closed.length)
  })
})

describe('invoices in the reports', () => {
  const empty = () => ({ currentAssets: [], revenue: [] })
  test('an old invoice with no voucher counts once: receivable if unpaid, cash if paid', () => {
    const s = foldBillingIntoSections(empty(), [
      { number: 'INV 1', total: '1000', status: 'unpaid' }, { number: 'INV 2', total: 500, status: 'paid' }], [])
    assert.equal(amountOf(s.currentAssets, 'Accounts Receivable (Invoices)'), 1000)
    assert.equal(amountOf(s.currentAssets, 'Cash from Collections'), 500)
    assert.equal(sum(s.revenue), 1500)
  })
  test('an invoice whose voucher carries its number is not counted again', () => {
    const s = foldBillingIntoSections(empty(), [{ number: 'INV 1', total: 1000, status: 'unpaid' }], [{ reference: 'INV 1' }])
    assert.deepEqual(s, empty())
  })
})

describe('sales tax for a period', () => {
  const chart = [...accounts,
    { id: 'iv', name: 'Input VAT', type: 'asset' }, { id: 'svc', name: 'Service Revenue', type: 'revenue' },
    { id: 'ex', name: 'Sales Revenue - Exempt', type: 'revenue' }, { id: 'pt', name: 'Percentage Tax Payable', type: 'liability' },
    { id: 'pte', name: 'Percentage Tax Expense', type: 'expense' }, { id: 'pen', name: 'Penalties', type: 'expense' }]
  const sale = voucher('2026-04-05', [dr('Cash', 11200), cr('Sales Revenue', 10000), cr('VAT Payable', 1200)])
  const service = voucher('2026-04-06', [dr('Cash', 5600), cr('Service Revenue', 5000), cr('VAT Payable', 600)])
  const exempt = voucher('2026-04-07', [dr('Cash', 700), cr('Sales Revenue - Exempt', 700)])
  const purchase = voucher('2026-04-08', [dr('Rent Expense', 1000), dr('Input VAT', 120), cr('Cash', 1120)])
  const run = (vouchers, scheme = 'vat') => salesTaxSummary({ vouchers, accounts: chart, scheme })

  test('counts service income as sales, and keeps exempt sales apart', () => {
    const r = run([sale, service, exempt, purchase])
    assert.equal(r.grossSales, 15000)
    assert.equal(r.special.exempt, 700)
    assert.deepEqual([r.taxDue, r.inputTax, r.netTaxDue], [1800, 120, 1680])
  })
  test("paying last quarter's VAT doesn't lower this quarter's", () => {
    const paid = voucher('2026-04-25', [dr('VAT Payable', 900), cr('Cash', 900)])
    const withPenalty = voucher('2026-04-25', [dr('VAT Payable', 300), dr('Penalties', 50), cr('Cash', 350)])
    const offset = voucher('2026-04-25', [dr('VAT Payable', 120), cr('Input VAT', 120)])
    assert.deepEqual({ ...run([sale, purchase, paid, withPenalty, offset]), counted: 0 }, { ...run([sale, purchase]), counted: 0 })
  })
  test('a sales return does lower it', () => {
    const r = run([sale, voucher('2026-04-09', [dr('Sales Revenue', 1000), dr('VAT Payable', 120), cr('Cash', 1120)])])
    assert.deepEqual([r.grossSales, r.taxDue], [9000, 1080])
  })
  test('percentage tax: the accrual counts, the payment does not, a correction does', () => {
    const accrual = voucher('2026-04-05', [dr('Cash', 10000), dr('Percentage Tax Expense', 300), cr('Sales Revenue', 10000), cr('Percentage Tax Payable', 300)])
    const payment = voucher('2026-04-20', [dr('Percentage Tax Payable', 250), cr('Cash', 250)])
    const fix = voucher('2026-04-21', [dr('Percentage Tax Payable', 30), cr('Percentage Tax Expense', 30)])
    assert.equal(run([accrual, payment], 'percentage').netTaxDue, 300)
    assert.equal(run([accrual, payment, fix], 'percentage').netTaxDue, 270)
    assert.equal(isTaxSettlement(payment, 'Percentage Tax Payable', chart), true)
  })
})

describe('withholding tax base', () => {
  const chart = [...accounts, { id: 'w', name: 'Withholding Tax Payable', type: 'liability' }, { id: 'iv', name: 'Input VAT', type: 'asset' }]
  const base = (entries, side = 'payable') => withholdingBase({ entries }, side, chart)
  test('is the expense, without its VAT', () => {
    assert.equal(base([dr('Rent Expense', 20000), dr('Input VAT', 2400), cr('Cash', 21400), cr('Withholding Tax Payable', 1000)]), 20000)
  })
  test('is the amount paid off or bought when there is no expense line', () => {
    assert.equal(base([dr('Accounts Payable', 20000), cr('Cash', 19000), cr('Withholding Tax Payable', 1000)]), 20000)
    assert.equal(base([dr('Equipment', 50000), cr('Cash', 49500), cr('Withholding Tax Payable', 500)]), 50000)
  })
  test('is the income when a client withheld from us', () => {
    assert.equal(base([dr('Cash', 9500), dr('Withholding Tax Receivable', 500), cr('Sales Revenue', 10000)], 'receivable'), 10000)
  })
})

describe('cash accounts', () => {
  test('go by the account type, not just the word "bank"', () => {
    const chart = [...accounts, { name: 'Bank Charges', type: 'expense' }, { name: 'Bank Loan', type: 'liability' }, { name: 'Bank - BDO', type: 'asset' }]
    assert.deepEqual(['Cash', 'bank - bdo', 'Bank Charges', 'Bank Loan', 'Equipment'].map(x => isCashAccount(x, chart)), [true, true, false, false, false])
  })
})

describe('income for a period', () => {
  test('matches the Income Statement, and buying equipment is not an expense', () => {
    assert.deepEqual(incomeFor({ vouchers: books, accounts }), { revenue: 10000, expenses: 3000, net: 7000 })
    assert.deepEqual(incomeFor({ vouchers: books, accounts, from: '2026-01-11', to: '2026-01-31' }), { revenue: 0, expenses: 3000, net: -3000 })
  })
})

describe("a Billing invoice's entry", () => {
  const names = { receivable: 'Accounts Receivable', revenue: 'Sales Revenue', taxAccount: 'VAT Payable' }
  test('puts the tax in VAT Payable, not in revenue, and balances', () => {
    const e = invoiceEntries({ total: 1120, tax: 120, clientName: 'ABC' }, names)
    assert.deepEqual(e.map(x => [x.account, x.debit, x.credit]), [['Accounts Receivable', 1120, 0], ['Sales Revenue', 0, 1000], ['VAT Payable', 0, 120]])
  })
  test('balances with awkward centavos, and has no tax line when there is no tax', () => {
    assert.equal(voucherTotals(invoiceEntries({ total: 37.33, tax: 4.0 }, names)).balanced, true)
    assert.equal(invoiceEntries({ total: 50, tax: 0 }, names).length, 2)
  })
})

describe("finding an invoice's own voucher", () => {
  const bill = { number: 'INV 1', clientName: 'ABC', date: '2026-03-01', total: 1120 }
  const entries = [dr('Accounts Receivable', 1120), cr('Sales Revenue', 1120)]
  test('by its number, but never the collection voucher', () => {
    const own = { reference: 'INV 1', memo: 'Invoice INV 1 — ABC' }
    const paid = { reference: 'INV 1', memo: 'Collection for INV 1 — ABC' }
    assert.equal(findInvoiceVoucher(bill, [paid, own]), own)
    assert.equal(findInvoiceVoucher(bill, [paid]), undefined)
  })
  test('older ones by memo, date and amount together', () => {
    const old = { reference: null, memo: 'Invoice (pending #) — ABC', date: '2026-03-01', entries }
    assert.equal(findInvoiceVoucher(bill, [old]), old)
    assert.equal(findInvoiceVoucher({ ...bill, total: 1000 }, [old]), undefined)
    assert.equal(findInvoiceVoucher({ ...bill, date: '2026-03-02' }, [old]), undefined)
  })
})

describe('customer and supplier balances', () => {
  const clients = [{ id: 'abc', name: 'ABC Trading' }, { id: 'xyz', name: 'XYZ Supply' }]
  const build = (vouchers, kind, more) => buildSubsidiaryLedger({ vouchers, accounts, clients, kind, ...more })
  const balance = (ledger, id) => ledger.rows.find(r => r.clientId === id)?.balance

  test('tax receivables and payables are not customers or suppliers', () => {
    assert.equal(subsidiaryKind({ type: 'asset', name: 'Accounts Receivable' }), 'receivable')
    assert.equal(subsidiaryKind({ type: 'liability', name: 'Trade Payables' }), 'payable')
    assert.equal(subsidiaryKind({ type: 'liability', name: 'VAT Payable' }), null)
    assert.equal(subsidiaryKind({ type: 'asset', name: 'Withholding Tax Receivable - At Source' }), null)
  })
  test("the line's own client wins over the voucher's", () => {
    const L = build([voucher('2026-01-01', [dr('Accounts Receivable', 100, { clientId: 'xyz' }), cr('Sales Revenue', 100)], { clientId: 'abc' })], 'receivable')
    assert.equal(balance(L, 'xyz'), 100)
    assert.equal(balance(L, 'abc'), undefined)
  })
  test('falls back to the invoice, the memo, then the payee', () => {
    const line = [dr('Accounts Receivable', 10), cr('Sales Revenue', 10)]
    const L = build([
      voucher('2026-01-01', line, { reference: 'INV 1' }),
      voucher('2026-01-02', line, { memo: 'Invoice — abc trading' }),
      voucher('2026-01-03', line, { payee: 'ABC TRADING' }),
    ], 'receivable', { bills: [{ number: 'INV 1', clientId: 'abc' }] })
    assert.equal(balance(L, 'abc'), 30)
  })
  test('customers plus unassigned always equal the control account; drafts are left out', () => {
    const L = build([
      voucher('2026-01-01', [dr('Accounts Receivable', 1000), cr('Sales Revenue', 1000)], { clientId: 'abc' }),
      voucher('2026-01-05', [dr('Cash', 400), cr('Accounts Receivable', 400)], { clientId: 'abc' }),
      voucher('2026-01-06', [dr('Accounts Receivable', 50), cr('Sales Revenue', 50)]),
      voucher('2026-01-07', [dr('Accounts Receivable', 9999), cr('Sales Revenue', 9999)], { clientId: 'abc', posted: false }),
    ], 'receivable')
    assert.equal(balance(L, 'abc'), 600)
    assert.equal(L.unassigned.balance, 50)
    assert.equal(L.total, 650)
  })
  test('what we owe a supplier is positive, and asOf stops at that date', () => {
    const vs = [
      voucher('2026-01-01', [dr('Rent Expense', 800), cr('Accounts Payable', 800)], { clientId: 'xyz' }),
      voucher('2026-02-01', [dr('Accounts Payable', 300), cr('Cash', 300)], { clientId: 'xyz' }),
    ]
    assert.equal(balance(build(vs, 'payable'), 'xyz'), 500)
    assert.equal(balance(build(vs, 'payable', { asOf: '2026-01-31' }), 'xyz'), 800)
  })
  test("a deleted client's balance moves to unassigned instead of vanishing", () => {
    const L = build([voucher('2026-01-01', [dr('Accounts Receivable', 70), cr('Sales Revenue', 70)], { clientId: 'gone' })], 'receivable')
    assert.equal(L.unassigned.balance, 70)
  })
})

describe('aging', () => {
  const clients = [{ id: 'abc', name: 'ABC Trading' }]
  const age = (vouchers, asOf, bills = []) =>
    buildAging(buildSubsidiaryLedger({ vouchers, accounts, clients, bills, kind: 'receivable' }), { kind: 'receivable', asOf, bills }).rows[0]
  const charge = (date, amount, more) => voucher(date, [dr('Accounts Receivable', amount, more), cr('Sales Revenue', amount)], { clientId: 'abc' })
  const payment = (date, amount) => voucher(date, [dr('Cash', amount), cr('Accounts Receivable', amount)], { clientId: 'abc' })

  test('bucket edges: 0, 1, 30, 31, 60, 61, 90 and 91 days late', () => {
    // Counting back from 1 June 2026
    const due = { current: ['2026-06-01'], d1_30: ['2026-05-31', '2026-05-02'], d31_60: ['2026-05-01', '2026-04-02'], d61_90: ['2026-04-01', '2026-03-03'], d90: ['2026-03-02'] }
    for (const [bucket, dates] of Object.entries(due)) for (const d of dates) {
      assert.equal(age([charge(d, 100)], '2026-06-01').buckets[bucket], 100, `${d} should be in ${bucket}`)
    }
  })
  test('payments clear the oldest charge first', () => {
    const r = age([charge('2026-01-01', 100), charge('2026-05-20', 200), payment('2026-05-25', 150)], '2026-06-01')
    assert.equal(r.buckets.d90, 0)
    assert.equal(r.buckets.d1_30, 150)
    assert.equal(r.balance, 150)
  })
  test('an overpayment shows as a negative current amount', () => {
    const r = age([charge('2026-05-01', 100), payment('2026-05-02', 130)], '2026-06-01')
    assert.equal(r.buckets.current, -30)
    assert.equal(r.overdue, 0)
  })
  test('ages from the due date when there is one', () => {
    assert.equal(age([charge('2026-03-01', 100, { dueDate: '2026-06-15' })], '2026-06-01').buckets.current, 100)
    const bills = [{ clientId: 'abc', date: '2026-03-01', dueDate: '2026-05-15', total: 100 }]
    assert.equal(age([charge('2026-03-01', 100)], '2026-06-01', bills).buckets.d1_30, 100)
  })
  test('buckets always add up to the balance, to the centavo', () => {
    const r = age([charge('2026-01-01', 33.33), charge('2026-04-15', 66.67), charge('2026-05-31', 0.1), payment('2026-05-31', 50.05)], '2026-06-01')
    const total = Object.values(r.buckets).reduce((a, b) => a + b, 0)
    assert.equal(Math.round(total * 100), 5005)
    assert.equal(r.balance, 50.05)
  })
})

describe('dates in the Philippines', () => {
  test('6 AM on 1 April is 1 April, not 31 March', () => {
    assert.equal(todayLocal(new Date('2026-04-01T06:00:00+08:00')), '2026-04-01')
  })
  test('a quarter runs from its first to its last day, leap years included', () => {
    assert.equal(isoDate(2026, 0, 1), '2026-01-01')
    assert.equal(isoDate(2026, 3, 0), '2026-03-31')
    assert.equal(isoDate(2028, 2, 0), '2028-02-29')
  })
})

describe('voucher and invoice numbers', () => {
  test('count up per type and restart each year', () => {
    const have = [{ type: 'general', number: 'GJ 2026-001' }, { type: 'sales', number: 'SV 2026-001' }, { type: 'general', number: 'GJ 2025-009' }]
    assert.equal(nextVoucherNumber('general', '2026-05-01', have), 'GJ 2026-002')
    assert.equal(nextVoucherNumber('expense', '2026-05-01', have), 'CV 2026-001')
    assert.equal(nextBillNumber('2026-05-01', []), 'INV 2026-001')
  })
  test('never reuses a number after a deletion', () => {
    const have = [{ type: 'general', number: 'GJ 2026-002' }, { type: 'general', number: 'GJ 2026-003' }]
    assert.equal(nextVoucherNumber('general', '2026-05-01', have), 'GJ 2026-004')
    assert.equal(nextBillNumber('2026-05-01', [{ number: 'INV 2026-007' }]), 'INV 2026-008')
  })
  test('go past 999, and a voucher whose type was changed keeps its number taken', () => {
    assert.equal(nextVoucherNumber('general', '2026-05-01', [{ type: 'sales', number: 'GJ 2026-1000' }]), 'GJ 2026-1001')
  })
})

describe('duplicate accounts', () => {
  test('same name in any capitals, or same code, is a duplicate', () => {
    assert.equal(findDuplicateAccount(accounts, { name: ' CASH ' }).field, 'name')
    assert.equal(findDuplicateAccount(accounts, { name: 'New', code: '1000' }).field, 'code')
  })
  test('blank codes are fine, and an account may keep its own name', () => {
    assert.equal(findDuplicateAccount([{ id: 1, name: 'A', code: '' }], { name: 'B', code: '' }), null)
    assert.equal(findDuplicateAccount(accounts, { name: 'cash', code: '1000' }, 'cash'), null)
  })
  test('finds duplicates that already exist', () => {
    assert.equal(duplicateAccountGroups(accounts).length, 0)
    assert.equal(duplicateAccountGroups([...accounts, { id: 'x', name: 'cash' }]).length, 1)
  })
})

describe('voucher passwords', () => {
  const v = { type: 'general', date: '2026-01-01', memo: '', entries: [{ account: 'Cash', debit: '100', credit: '' }] }
  test('only a real change counts as an edit', () => {
    const same = { ...v, memo: null, attachments: [1], entries: [{ account: 'cash', debit: 100.0, credit: null }, { account: '', debit: '' }] }
    assert.equal(voucherContentKey(same), voucherContentKey(v))
    assert.notEqual(voucherContentKey({ ...v, entries: [{ account: 'Cash', debit: '100.01' }] }), voucherContentKey(v))
  })
  test('the right password passes, a wrong one does not, and no password means open', async () => {
    const lock = { hash: await hashSecret('1234', 'salt'), salt: 'salt' }
    const settings = { voucherPasswords: { edit: lock } }
    assert.equal(await checkVoucherPassword(settings, 'edit', '1234'), true)
    assert.equal(await checkVoucherPassword(settings, 'edit', '4321'), false)
    assert.equal(await checkVoucherPassword(settings, 'save', ''), true)
  })
  test('the old deletion password still covers delete and post until the new ones are set', () => {
    const old = { deletePasswordHash: 'h', pwSalt: 's' }
    assert.deepEqual(voucherLock(old, 'delete'), { hash: 'h', salt: 's' })
    assert.equal(voucherLock(old, 'edit'), null)
    assert.equal(voucherLock({ ...old, voucherPasswords: {} }, 'delete'), null)
  })
})

test('TINs are grouped, and nine digits get the 00000 branch code', () => {
  assert.equal(formatTin('12345678901234'), '123-456-789-01234')
  assert.equal(normalizeTin('123-456-789'), '123-456-789-00000')
})

describe("Tally's data summary", () => {
  const summary = settings => buildDataSummary({
    vouchers: [...books, voucher('2026-01-25', [dr('Cash', 777), cr('Sales Revenue', 777)], { posted: false })],
    clients: [], bills: [], accounts, settings: { currency: 'PHP', taxScheme: 'vat', vatRate: 12, ...settings }, teamPages: [], page: 'dashboard',
  })
  test('gives the same totals as the reports, without drafts', () => {
    const text = summary()
    assert.match(text, /Total Revenue: ₱10,000\.00/)
    assert.match(text, /Net Income: ₱7,000\.00/)
    assert.match(text, /Total Assets: ₱58,200\.00/)
  })
  test('shows no peso amounts when figures are turned off', () => {
    assert.doesNotMatch(summary({ helpAssistantDataEnabled: false }), /₱/)
  })
})

describe('printouts', () => {
  test('text from a client cannot run as code', () => {
    const safe = htmlSafe({ payee: '<img src=x onerror=alert(1)>', entries: [{ account: `"Tom's" & Co`, debit: 5 }], posted: true, date: null })
    assert.equal(safe.payee, '&lt;img src=x onerror=alert(1)&gt;')
    assert.deepEqual(safe.entries, [{ account: '&quot;Tom&#39;s&quot; &amp; Co', debit: 5 }])
    assert.deepEqual([safe.posted, safe.date], [true, null])
  })
})

test('deletions use the deletion password, or the voucher one if that is all there is', () => {
  const lock = { hash: 'v', salt: 's' }
  assert.deepEqual(deletionLock({ deletePasswordHash: 'd', pwSalt: 'p', voucherPasswords: { delete: lock } }), { hash: 'd', salt: 'p' })
  assert.deepEqual(deletionLock({ voucherPasswords: { delete: lock } }), lock)
  assert.equal(deletionLock({}), null)
})

test("client names and TINs aren't shared with Tally when figures are off", () => {
  const say = on => buildDataSummary({ vouchers: [], bills: [], accounts, clients: [{ name: 'Santos Trading', tin: '123', email: 's@x.ph' }], settings: { helpAssistantDataEnabled: on }, teamPages: [], page: 'x' })
  assert.match(say(true), /Santos Trading/)
  assert.doesNotMatch(say(false), /Santos|123|s@x\.ph/)
})

describe("restoring another account's backup", () => {
  const backup = accountId => ({ meta: { accountId }, settings: null, tables: {
    clients: [{ id: 'c1', name: 'ABC' }],
    vouchers: [{ id: 'v1', clientId: 'c1', memo: 'c1 note', attachments: [{ path: 'a/v1/x.pdf' }], entries: [{ account: 'Cash', clientId: 'c1' }] }] } })
  test('gets new ids, with links between records kept', async () => {
    const { tables, foreign } = await adoptBackup(backup('A'), {}, 'B')
    const id = tables.clients[0].id
    assert.equal(foreign, true)
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.equal(tables.vouchers[0].clientId, id)
    assert.equal(tables.vouchers[0].entries[0].clientId, id)
    assert.equal(tables.vouchers[0].memo, 'c1 note')
    assert.equal(tables.vouchers[0].attachments, undefined)
  })
  test('the same file twice gives the same ids', async () => {
    assert.deepEqual(await adoptBackup(backup('A'), {}, 'B'), await adoptBackup(backup('A'), {}, 'B'))
  })
  test("an account's own backup keeps its ids, also from an older file", async () => {
    assert.equal((await adoptBackup(backup('A'), {}, 'A')).tables.clients[0].id, 'c1')
    assert.equal((await adoptBackup(backup(''), { clients: [{ id: 'c1' }] }, 'A')).foreign, false)
    assert.equal((await adoptBackup(backup(''), { clients: [{ id: 'zz' }] }, 'A')).foreign, true)
  })
})

test('Sales prices include VAT, so it is taken out of the total', () => {
  assert.equal(vatInside(1120, { taxScheme: 'vat', vatRate: 12 }), 120)
  assert.equal(vatInside(100, { taxScheme: 'vat', vatRate: 12 }), 10.71) // 89.29 + 10.71
  assert.equal(vatInside(1120, { taxScheme: 'vat', vatRate: 0 }), 0)
  assert.equal(vatInside(1120, { taxScheme: 'percentage', vatRate: 12 }), 0)
})

describe('Bulk Import: the Vat column', () => {
  const row = { debitAmount: 1120, vat: 120, cash: 1000 }
  const balanced = a => Math.abs(a.debit + a.taxDebit - a.taxCredit - a.credit) < 0.005
  test('disbursement with Input VAT: claimed back, and the full amount leaves cash', () => {
    assert.deepEqual(importRowAmounts({ ...row, isDisbursement: true, isVat: true }), { debit: 1000, taxDebit: 120, taxCredit: 0, credit: 1120 })
  })
  test('disbursement with a withholding account: held back, as before', () => {
    assert.deepEqual(importRowAmounts({ ...row, isDisbursement: true }), { debit: 1120, taxDebit: 0, taxCredit: 120, credit: 1000 })
  })
  test('receipt with VAT Payable: adds to the VAT owed, and the full amount enters cash', () => {
    assert.deepEqual(importRowAmounts({ ...row, isDisbursement: false, isVat: true }), { debit: 1120, taxDebit: 0, taxCredit: 120, credit: 1000 })
  })
  test('receipt with a withholding account: held back by the customer, as before', () => {
    assert.deepEqual(importRowAmounts({ ...row, isDisbursement: false }), { debit: 1000, taxDebit: 120, taxCredit: 0, credit: 1120 })
  })
  test('rows without Vat, and centavos, still balance', () => {
    assert.deepEqual(importRowAmounts({ debitAmount: 500, cash: 500, isDisbursement: true, isVat: true }), { debit: 500, taxDebit: 0, taxCredit: 0, credit: 500 })
    assert.ok(balanced(importRowAmounts({ debitAmount: 2364.83, vat: 283.78, cash: 2081.05, isDisbursement: true, isVat: true })))
  })
  test('Input VAT is recognised by name and type', () => {
    const chart = [{ name: 'Input VAT', type: 'asset' }, { name: 'VAT Payable', type: 'liability' }]
    assert.equal(isInputVatAccount(chart, 'input vat'), true)
    assert.equal(isInputVatAccount(chart, 'VAT Payable'), false)
    assert.equal(isInputVatAccount(chart, ''), false)
    assert.deepEqual([true, false].map(d => isImportVatAccount(chart, 'VAT Payable', d)), [false, true])
    assert.deepEqual([true, false].map(d => isImportVatAccount(chart, 'Input VAT', d)), [true, false])
  })
})
