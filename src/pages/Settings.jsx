import { useState, useEffect } from 'react'
import { useStore } from '../store/useStore.jsx'
import { supabase } from '../lib/supabase'
import { getInstallState, promptInstall } from '../lib/installPrompt'
import { clearLocalDb } from '../lib/db'
import { stopSync } from '../lib/sync'
import { Save, LogOut, Cloud, Smartphone, X, RotateCcw, Plus, Trash2, Shield, Sun, Moon, Palette, AlertTriangle, Check, Contrast, PanelLeft, PanelLeftClose, GraduationCap } from 'lucide-react'
import { formatTin, normalizeTin, generateSalt, hashSecret, verifySecret } from '../utils'
import { useTheme, ACCENT_PRESETS } from '../lib/theme.jsx'
import { useTutorial } from '../lib/tutorial.jsx'
import { isValidHex, checkAccentAccessibility, pickReadableTextColor } from '../lib/colorUtils'
import BackupRestore from '../components/BackupRestore.jsx'
import DeleteModal from '../components/DeleteModal.jsx'
import VoucherPasswords from '../components/VoucherPasswords.jsx'

// Mirrors App.jsx's NAV ids/labels for the per-tab permission checkboxes
// below. Keep in sync if pages are ever added, renamed, or removed there.
const TEAM_PAGES = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'clients', label: 'Clients' },
  { id: 'vouchers', label: 'Vouchers' },
  { id: 'accounts', label: 'Chart of Accounts' },
  { id: 'trial-balance', label: 'Trial Balance' },
  { id: 'account-listing', label: 'Account Listing' },
  { id: 'subsidiary-ledger', label: 'Subsidiary Ledger' },
  { id: 'cash-flow', label: 'Cash Flow' },
  { id: 'closing-books', label: 'Closing Books' },
  { id: 'financial', label: 'Financial Reports' },
  { id: 'tax-report', label: 'Tax Report' },
  { id: 'tax-return', label: 'Tax Return' },
  { id: 'ewt-report', label: 'EWT Report' },
  { id: 'billing', label: 'Billing' },
  { id: 'raw-materials', label: 'Raw Materials' },
  { id: 'assembly', label: 'Product Assembly' },
  { id: 'production', label: 'Production' },
  { id: 'sales', label: 'Sales' },
  { id: 'settings', label: 'Settings' },
]

// Page background values, mirroring index.css exactly — kept here as
// plain values rather than read live from computed CSS, since the check
// only needs to know roughly what page background this color will sit
// against right now, not track every possible theme in the abstract.
const BG_BY_MODE = {
  light: '#f4f6f9',
  dark: '#0d1117',
  'true-black': '#000000',
}

function AccentWarnings({ hex, theme, darkVariant }) {
  const bgHex = theme === 'dark' && darkVariant === 'true-black' ? BG_BY_MODE['true-black'] : BG_BY_MODE[theme]
  const warnings = checkAccentAccessibility(hex, bgHex)
  if (warnings.length === 0) {
    return <div style={{ fontSize: 11.5, color: 'var(--green)', display: 'flex', alignItems: 'center', gap: 5 }}><Check size={12} /> Looks readable against the current background.</div>
  }
  return (
    <div style={{ fontSize: 11.5, color: 'var(--amber)', display: 'flex', flexDirection: 'column', gap: 4 }}>
      {warnings.map((w, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 5 }}>
          <AlertTriangle size={12} style={{ marginTop: 1, flexShrink: 0 }} /> {w}
        </div>
      ))}
    </div>
  )
}

export default function Settings({ userEmail }) {
  const { settings, updateSettings, deleteAllData, pending } = useStore()
  const {
    theme, setTheme, darkVariant, setDarkVariant, contrast, setContrast,
    accentPreset, setAccentPreset, customAccent, setCustomAccent,
    sidebarCollapsed, setSidebarCollapsed, density, setDensity,
  } = useTheme()
  const { openMenu: openTutorialMenu } = useTutorial()
  const [search, setSearch] = useState('')
  const [form, setForm] = useState(settings)
  // Every save on this page goes through here. Voucher passwords are saved by
  // their own section the moment they're set; this page's form is a copy
  // taken when it opened, so it must never write them back (that would undo
  // a password set since).
  const persist = updated => {
    const { voucherPasswords: _managedElsewhere, ...rest } = updated
    return updateSettings(rest)
  }
  const [saved, setSaved] = useState(false)
  const [resetting, setResetting] = useState(false)

  const [installState, setInstallState] = useState('installed')
  const [showIOSHelp, setShowIOSHelp] = useState(false)
  useEffect(() => {
    setInstallState(getInstallState())
    const onChange = () => setInstallState(getInstallState())
    window.addEventListener('dbc-ledger-install-available', onChange)
    return () => window.removeEventListener('dbc-ledger-install-available', onChange)
  }, [])
  async function handleInstall() {
    if (installState === 'native') await promptInstall()
    else setShowIOSHelp(true)
  }

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })) }

  // Persists immediately rather than waiting for the "Save Settings" button
  // below — that button lives in a different card, and it was too easy to
  // upload a logo, see the preview, and navigate away thinking it was saved.
  function handleLogoUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const img = new Image()
      img.onload = () => {
        const maxW = 320
        const scale = Math.min(1, maxW / img.width)
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        const dataUrl = canvas.toDataURL('image/png')
        const updated = { ...form, logo: dataUrl }
        setForm(updated)
        persist(updated)
        setSaved(true)
        setTimeout(() => setSaved(false), 2000)
      }
      img.src = ev.target.result
    }
    reader.readAsDataURL(file)
    e.target.value = '' // allow re-selecting the same file later
  }

  function removeLogo() {
    const updated = { ...form, logo: '' }
    setForm(updated)
    persist(updated)
  }

  function save() {
    persist(form)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  // ── Deletion password: same hashed-storage reasoning as Team Members
  // below. Can't prefill/display the existing password since only its
  // hash is stored — this is a "set a new one" field, not an editable
  // text field. ──
  const [newDeletePassword, setNewDeletePassword] = useState('')

  const [currentDeletePassword, setCurrentDeletePassword] = useState('')
  const [deletePasswordError, setDeletePasswordError] = useState('')
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false)

  // Changing or clearing it asks for the current one first, or it would
  // protect nothing from whoever has this page open.
  async function saveDeletePassword(next) {
    if (settings.deletePasswordHash && !(await verifySecret(currentDeletePassword, settings.pwSalt, settings.deletePasswordHash))) {
      setDeletePasswordError('The current password is incorrect.')
      return
    }
    const salt = form.pwSalt || generateSalt()
    const updated = { ...form, deletePasswordHash: next ? await hashSecret(next, salt) : '', deletePassword: '', pwSalt: salt }
    setForm(updated)
    persist(updated)
    setNewDeletePassword(''); setCurrentDeletePassword(''); setDeletePasswordError('')
  }

  // ── Team Members: persists immediately on every change, same reasoning
  // as the logo above — this is its own card and shouldn't depend on
  // remembering to click "Save Settings" elsewhere on the page. Passwords
  // are hashed (see generateSalt/hashSecret in utils.js) — never stored
  // or displayed in plain text, including while editing. ──
  const teamMembers = form.teamMembers || []
  const [newMemberName, setNewMemberName] = useState('')
  const [newMemberPassword, setNewMemberPassword] = useState('')
  const [pendingMemberPasswords, setPendingMemberPasswords] = useState({})

  function persistTeam(updatedMembers, salt) {
    const updated = { ...form, teamMembers: updatedMembers, ...(salt ? { pwSalt: salt } : {}) }
    setForm(updated)
    persist(updated)
  }

  async function addMember() {
    if (!newMemberName.trim() || !newMemberPassword.trim()) return
    const salt = form.pwSalt || generateSalt()
    const passwordHash = await hashSecret(newMemberPassword, salt)
    const member = {
      id: crypto.randomUUID(),
      name: newMemberName.trim(),
      passwordHash,
      isAdmin: false,
      permissions: {},
    }
    persistTeam([...teamMembers, member], salt)
    setNewMemberName('')
    setNewMemberPassword('')
  }

  function updateMember(id, changes) {
    persistTeam(teamMembers.map(m => m.id === id ? { ...m, ...changes } : m))
  }

  async function setMemberPassword(id) {
    const plaintext = pendingMemberPasswords[id]
    if (!plaintext || !plaintext.trim()) return
    const salt = form.pwSalt || generateSalt()
    const passwordHash = await hashSecret(plaintext, salt)
    persistTeam(teamMembers.map(m => m.id === id ? { ...m, passwordHash } : m), salt)
    setPendingMemberPasswords(p => ({ ...p, [id]: '' }))
  }

  function toggleMemberPage(id, pageId) {
    const member = teamMembers.find(m => m.id === id)
    if (!member) return
    const permissions = { ...member.permissions, [pageId]: !member.permissions?.[pageId] }
    updateMember(id, { permissions })
  }

  function removeMember(id) {
    if (!confirm('Remove this team member? They\'ll no longer be able to identify themselves on this account.')) return
    persistTeam(teamMembers.filter(m => m.id !== id))
  }

  // Search keywords per section — deliberately includes things someone
  // might type even if they don't know the exact section name (e.g.
  // "password" should find Data, since that's where the deletion
  // password lives, not just literally match the word "Data").
  const SECTION_KEYWORDS = {
    company: 'company details business name address tin logo currency',
    tax: 'tax scheme bir vat percentage registration rate',
    team: 'team members permissions password pin access',
    appearance: 'appearance theme dark light color accent contrast density sidebar collapse',
    tutorial: 'tutorial help walkthrough guide learn onboarding',
    helpAssistant: 'tally help assistant ai chat chatbot data numbers voice mic microphone',
    account: 'account sign out email',
    install: 'install app pwa home screen',
    data: 'data delete password reset export backup danger backup restore excel download export voucher passwords save post edit lock protect',
  }
  const query = search.trim().toLowerCase()
  function show(sectionId) {
    if (!query) return true
    return SECTION_KEYWORDS[sectionId].includes(query)
  }
  const anyVisible = Object.keys(SECTION_KEYWORDS).some(show)

  return (
    <div className="page-content" style={{ maxWidth: 600 }}>
      <div className="page-header">
        <div>
          <div className="page-h1">Settings</div>
          <div className="page-sub">Company info and preferences</div>
        </div>
      </div>

      <div className="form-group" style={{ marginBottom: 16 }}>
        <input
          className="form-input" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Search settings..."
        />
      </div>
      {query && !anyVisible && (
        <div style={{ fontSize: 13, color: 'var(--text-3)', textAlign: 'center', padding: '20px 0' }}>
          Nothing matches "{search}".
        </div>
      )}

      {show('company') && (
      <div className="card">
        <div className="card-header">
          <div className="card-title">Company Details</div>
        </div>
        <div className="form-grid">
          <div className="form-group form-col-full">
            <label className="form-label">Company Name</label>
            <input className="form-input" value={form.company} onChange={e => setF('company', e.target.value)} />
          </div>
          <div className="form-group form-col-full">
            <label className="form-label">Address / Contact Info <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(shown on printed invoices)</span></label>
            <textarea className="form-textarea" rows={3} value={form.address || ''}
              onChange={e => setF('address', e.target.value)}
              placeholder="123 Main St, Cagayan de Oro City&#10;Tel: 0912-345-6789 · info@yourfirm.com" />
          </div>
          <div className="form-group form-col-full">
            <label className="form-label">Business Logo <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(shown on printed vouchers &amp; invoices)</span></label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {form.logo ? (
                <img src={form.logo} alt="Logo" style={{ height: 44, maxWidth: 140, objectFit: 'contain', background: 'var(--surface2)', borderRadius: 6, padding: 4, border: '1px solid var(--border)' }} />
              ) : (
                <div style={{ height: 44, width: 100, background: 'var(--surface2)', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: 'var(--text-3)', border: '1px solid var(--border)' }}>
                  No logo
                </div>
              )}
              <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}>
                Upload
                <input type="file" accept="image/*" onChange={handleLogoUpload} style={{ display: 'none' }} />
              </label>
              {form.logo && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={removeLogo}>Remove</button>
              )}
              {saved && <span style={{ fontSize: 11, color: 'var(--green)' }}>Saved</span>}
            </div>
          </div>
          <div className="form-group form-col-full">
            <label className="form-label">TIN <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(your business's, shown on printed invoices)</span></label>
            <input
              className="form-input" value={form.tin || ''}
              onChange={e => setF('tin', formatTin(e.target.value))}
              onBlur={e => setF('tin', normalizeTin(e.target.value))}
              placeholder="000-000-000-00000"
            />
          </div>
          <div className="form-group">
            <label className="form-label">Currency</label>
            <select className="form-select" value={form.currency} onChange={e => setF('currency', e.target.value)}>
              <option value="PHP">PHP — Philippine Peso</option>
              <option value="USD">USD — US Dollar</option>
              <option value="EUR">EUR — Euro</option>
              <option value="SGD">SGD — Singapore Dollar</option>
              <option value="JPY">JPY — Japanese Yen</option>
            </select>
          </div>
        </div>
      </div>
      )}

      {show('tax') && (
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-header">
          <div className="card-title">Tax Scheme (BIR)</div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 14, lineHeight: 1.5 }}>
          A business is registered with the BIR as either VAT or Non-VAT (Percentage Tax) —
          this is set here at the company level and applies to every Sales voucher. It isn't
          something you switch per transaction.
        </div>
        <div className="form-grid">
          <div className="form-group form-col-full">
            <label className="form-label">Registration Type</label>
            <select className="form-select" value={form.taxScheme || 'vat'} onChange={e => setF('taxScheme', e.target.value)}>
              <option value="vat">VAT-registered</option>
              <option value="percentage">Non-VAT — Percentage Tax</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">VAT Rate (%)</label>
            <input className="form-input" type="number" min="0" max="100" step="0.5"
              disabled={form.taxScheme === 'percentage'}
              value={form.vatRate} onChange={e => setF('vatRate', parseFloat(e.target.value))} />
          </div>
          <div className="form-group">
            <label className="form-label">Percentage Tax Rate (%)</label>
            <input className="form-input" type="number" min="0" max="100" step="0.5"
              disabled={form.taxScheme === 'vat'}
              value={form.percentageTaxRate} onChange={e => setF('percentageTaxRate', parseFloat(e.target.value))} />
          </div>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
          Whichever isn't active is kept here so switching registration types later doesn't lose the rate.
        </div>

        <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" onClick={save}>
            <Save size={14} />
            {saved ? 'Saved!' : 'Save Settings'}
          </button>
        </div>
      </div>
      )}

      {show('team') && (
      <div className="card">
        <div className="card-title" style={{ marginBottom: 4 }}>Team Members</div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 14, lineHeight: 1.6 }}>
          Let more than one person use this login and still get their own view. Once you add
          anyone here, the app will ask "Who's using this?" on every device — so add yourself
          too, with Admin checked, or you could lock yourself out of tabs.
        </div>

        <div style={{
          fontSize: 11.5, color: 'var(--text-3)', background: 'var(--surface2)',
          border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)',
          padding: '10px 12px', marginBottom: 16, lineHeight: 1.6,
        }}>
          Important: this is a convenience layer, not real per-user security. Everyone still
          shares the exact same login and database access underneath — a restricted tab is
          hidden behind a read-only overlay in the app's interface, not blocked by the database
          itself. It stops accidental edits and keeps tabs organized by person; it won't stop
          someone determined to get around it (e.g. via browser dev tools). Passwords are
          stored as a salted hash, not in plain text, but this app has no server to hash them
          the extra-slow way real logins do — see the note in migrations/008_password_hashing.sql
          for exactly what that does and doesn't mean.
        </div>

        {teamMembers.length === 0 && (
          <div style={{ fontSize: 12.5, color: 'var(--text-3)', marginBottom: 14 }}>No team members yet — just you.</div>
        )}

        {teamMembers.map(m => (
          <div key={m.id} style={{
            border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)',
            padding: '12px 14px', marginBottom: 10,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
              <input
                className="form-input" style={{ maxWidth: 180, fontWeight: 600 }}
                value={m.name} onChange={e => updateMember(m.id, { name: e.target.value })}
              />
              <input
                className="form-input" type="password" style={{ maxWidth: 140 }}
                value={pendingMemberPasswords[m.id] || ''}
                onChange={e => setPendingMemberPasswords(p => ({ ...p, [m.id]: e.target.value }))}
                onBlur={() => setMemberPassword(m.id)}
                onKeyDown={e => e.key === 'Enter' && setMemberPassword(m.id)}
                placeholder={m.passwordHash ? 'Change password' : 'Set password'}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={!!m.isAdmin} onChange={e => updateMember(m.id, { isAdmin: e.target.checked })} />
                <Shield size={13} /> Admin (full access, can edit Settings)
              </label>
              <button
                className="icon-btn" style={{ color: 'var(--red)', marginLeft: 'auto' }}
                onClick={() => removeMember(m.id)}
                title="Remove team member"
              >
                <Trash2 size={14} />
              </button>
            </div>

            {!m.isAdmin && (
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>Can edit these tabs (unchecked tabs stay visible, read-only):</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {TEAM_PAGES.map(p => (
                    <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={!!m.permissions?.[p.id]}
                        onChange={() => toggleMemberPage(m.id, p.id)}
                      />
                      {p.label}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <input
            className="form-input" style={{ maxWidth: 180 }}
            value={newMemberName} onChange={e => setNewMemberName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addMember()}
            placeholder="Name"
          />
          <input
            className="form-input" type="password" style={{ maxWidth: 140 }}
            value={newMemberPassword} onChange={e => setNewMemberPassword(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addMember()}
            placeholder="Password"
          />
          <button className="btn btn-ghost btn-sm" onClick={addMember} disabled={!newMemberName.trim() || !newMemberPassword.trim()}>
            <Plus size={14} /> Add Team Member
          </button>
        </div>
      </div>
      )}

      {show('appearance') && (
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 4 }}>Appearance</div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 16, lineHeight: 1.6 }}>
          Personal to this device — each person signed in (or each Team Member profile) can set
          this up their own way; it doesn't affect what anyone else sees.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Mode */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Mode</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn btn-ghost btn-sm"
                style={{ background: theme === 'light' ? 'var(--accent-glow)' : undefined, borderColor: theme === 'light' ? 'var(--accent)' : undefined }}
                onClick={() => setTheme('light')}
              >
                <Sun size={14} /> Light
              </button>
              <button
                className="btn btn-ghost btn-sm"
                style={{ background: theme === 'dark' ? 'var(--accent-glow)' : undefined, borderColor: theme === 'dark' ? 'var(--accent)' : undefined }}
                onClick={() => setTheme('dark')}
              >
                <Moon size={14} /> Dark
              </button>
            </div>

            {theme === 'dark' && (
              <div style={{ marginTop: 10, paddingLeft: 2 }}>
                <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>Dark variant</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ background: darkVariant === 'standard' ? 'var(--accent-glow)' : undefined, borderColor: darkVariant === 'standard' ? 'var(--accent)' : undefined }}
                    onClick={() => setDarkVariant('standard')}
                  >
                    Standard
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ background: darkVariant === 'true-black' ? 'var(--accent-glow)' : undefined, borderColor: darkVariant === 'true-black' ? 'var(--accent)' : undefined }}
                    onClick={() => setDarkVariant('true-black')}
                  >
                    True Black
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Density */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Density</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginBottom: 8, lineHeight: 1.5 }}>
              Compact fits more on screen — good for speed once you know your way around.
              Comfortable gives everything more room to breathe — bigger text, more spacing,
              easier to read at a glance.
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[
                { key: 'compact', label: 'Compact' },
                { key: 'standard', label: 'Standard' },
                { key: 'comfortable', label: 'Comfortable' },
              ].map(opt => (
                <button
                  key={opt.key}
                  className="btn btn-ghost btn-sm"
                  style={{ background: density === opt.key ? 'var(--accent-glow)' : undefined, borderColor: density === opt.key ? 'var(--accent)' : undefined }}
                  onClick={() => setDensity(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* High contrast */}
          <div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox" checked={contrast === 'high'}
                onChange={e => setContrast(e.target.checked ? 'high' : 'normal')}
                style={{ marginTop: 2 }}
              />
              <span style={{ fontSize: 13 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Contrast size={13} /> High Contrast</span>
                <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2, lineHeight: 1.5 }}>
                  Darkens secondary text and borders that are normally kept subtle on purpose —
                  worth turning on if small labels or table lines are ever hard to make out.
                </div>
              </span>
            </label>
          </div>

          {/* Sidebar */}
          <div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox" checked={sidebarCollapsed}
                onChange={e => setSidebarCollapsed(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span style={{ fontSize: 13 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {sidebarCollapsed ? <PanelLeft size={13} /> : <PanelLeftClose size={13} />} Collapse sidebar to icons
                </span>
                <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2, lineHeight: 1.5 }}>
                  Same toggle as the icon at the top of the sidebar — more screen space, tab
                  names hidden. Desktop only; the phone/tablet menu is unaffected.
                </div>
              </span>
            </label>
          </div>

          {/* Accent color */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Palette size={13} /> Accent Color
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              {Object.entries(ACCENT_PRESETS).map(([key, preset]) => (
                <button
                  key={key}
                  onClick={() => setAccentPreset(key)}
                  title={preset.label}
                  style={{
                    width: 36, height: 36, borderRadius: '50%', background: preset.hex,
                    border: accentPreset === key ? '3px solid var(--text-1)' : '3px solid transparent',
                    boxShadow: '0 0 0 1px var(--border)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  {accentPreset === key && <Check size={15} color={preset.hex === '#fef3c7' ? '#101828' : '#fff'} />}
                </button>
              ))}
              <button
                onClick={() => setAccentPreset('custom')}
                title="Custom"
                style={{
                  width: 36, height: 36, borderRadius: '50%',
                  background: accentPreset === 'custom' ? customAccent : 'conic-gradient(from 0deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
                  border: accentPreset === 'custom' ? '3px solid var(--text-1)' : '3px solid transparent',
                  boxShadow: '0 0 0 1px var(--border)', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                {accentPreset === 'custom' && <Check size={15} color={pickReadableTextColor(customAccent)} />}
              </button>
            </div>

            {accentPreset === 'custom' && (
              <div style={{ padding: '12px', background: 'var(--surface2)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                  <input
                    type="color" value={customAccent}
                    onChange={e => setCustomAccent(e.target.value)}
                    style={{ width: 40, height: 32, padding: 0, border: '1px solid var(--border)', borderRadius: 6, cursor: 'pointer' }}
                  />
                  <input
                    className="form-input" style={{ maxWidth: 120, fontFamily: 'var(--mono)' }}
                    value={customAccent}
                    onChange={e => { if (isValidHex(e.target.value) || e.target.value === '#' || e.target.value.length <= 7) setCustomAccent(e.target.value) }}
                    placeholder="#4f72f5"
                  />
                  <button className="btn btn-sm" style={{ background: customAccent, color: pickReadableTextColor(customAccent), border: 'none' }}>
                    Preview Button
                  </button>
                </div>
                {isValidHex(customAccent) && (
                  <AccentWarnings hex={customAccent} theme={theme} darkVariant={darkVariant} />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {show('tutorial') && (
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
          <GraduationCap size={16} /> Tutorial
        </div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 12, lineHeight: 1.6 }}>
          A quick, hands-on walkthrough — pick any part, in any order. Nothing in it ever touches
          your real data.
        </div>
        <button className="btn btn-ghost btn-sm" onClick={openTutorialMenu}>
          Open Tutorial
        </button>
      </div>
      )}

      {show('helpAssistant') && (
      <div className="card">
        <div className="card-title" style={{ marginBottom: 4 }}>Tally (Help Assistant)</div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 14, lineHeight: 1.6 }}>
          Controls whether the in-app chat assistant can see real figures from your books —
          account balances and individual voucher debit/credit entries — when answering
          questions, rather than only explaining how the app works in general.
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={form.helpAssistantDataEnabled !== false}
            onChange={e => {
              const updated = { ...form, helpAssistantDataEnabled: e.target.checked }
              setForm(updated)
              persist(updated)
            }}
            style={{ marginTop: 2 }}
          />
          <span style={{ fontSize: 13 }}>
            Let the assistant see real voucher and account figures
            <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2, lineHeight: 1.5 }}>
              On by default. Turning this off doesn't limit who on your team can see what — that's
              controlled by Team Members above — this is specifically about whether the AI
              assistant itself is shown actual peso amounts or your clients' names, TINs and emails at all. Applies to everyone using this
              account, saves immediately.
            </div>
          </span>
        </label>
        <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 12, lineHeight: 1.5, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
          <strong style={{ color: 'var(--text-2)' }}>Voice input:</strong> the mic button in Tally's chat sends your
          recording to Groq's speech-to-text service only to turn it into text. The recording isn't saved by
          the app, and the text appears in the box for you to check before anything is sent.
        </div>
      </div>
      )}

      {show('account') && (
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 12 }}>Account</div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Cloud size={14} /> Signed in as <strong style={{ color: 'var(--text-1)' }}>{userEmail}</strong>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => supabase.auth.signOut()}>
          <LogOut size={14} /> Sign Out
        </button>
      </div>
      )}

      {show('install') && (
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 12 }}>Install App</div>
        {installState === 'installed' ? (
          <div style={{ fontSize: 13, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Smartphone size={14} /> DBC Client Ledger is already installed on this device.
          </div>
        ) : (
          <>
            <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 12 }}>
              Install DBC Client Ledger on your phone or computer for quicker access and full offline use.
            </div>
            <button className="btn btn-ghost btn-sm" onClick={handleInstall}>
              <Smartphone size={14} /> Install App
            </button>
          </>
        )}

        {showIOSHelp && (
          <div className="modal-backdrop" onClick={() => setShowIOSHelp(false)}>
            <div className="modal" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <span className="modal-title">Add to Home Screen</span>
                <button className="icon-btn" onClick={() => setShowIOSHelp(false)}><X size={18} /></button>
              </div>
              <div style={{ fontSize: 13.5, lineHeight: 1.7, color: 'var(--text-2)' }}>
                {installState === 'ios' ? (
                  <ol style={{ paddingLeft: 18 }}>
                    <li>Tap the <strong>Share</strong> icon in Safari's toolbar.</li>
                    <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                    <li>Tap <strong>Add</strong> in the top-right corner.</li>
                  </ol>
                ) : (
                  <ol style={{ paddingLeft: 18 }}>
                    <li>Open your browser's menu (usually ⋮ or ≡ in the toolbar).</li>
                    <li>Look for <strong>Add to Home Screen</strong> or <strong>Install app</strong>.</li>
                    <li>Confirm to add it.</li>
                  </ol>
                )}
              </div>
              <div className="modal-footer">
                <button className="btn btn-primary" onClick={() => setShowIOSHelp(false)}>Got it</button>
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {show('data') && (
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 12 }}>Data</div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 14 }}>
          Your data is synced to the cloud, so it's available from any device you sign into.
          For a copy you keep yourself, download a backup below.
        </div>

        <BackupRestore />

        <VoucherPasswords />

        <div className="form-group" style={{ marginBottom: 14, maxWidth: 460 }}>
          <label className="form-label">Other deletions password <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(optional)</span></label>
          <div style={{ fontSize: 11.5, color: form.deletePasswordHash ? 'var(--green)' : 'var(--text-3)', marginBottom: 6 }}>
            {form.deletePasswordHash ? 'A password is currently set.' : 'No password set.'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {form.deletePasswordHash && (
              <input className="form-input" type="password" value={currentDeletePassword} placeholder="Current password"
                onChange={e => { setCurrentDeletePassword(e.target.value); setDeletePasswordError('') }} />
            )}
            <input className="form-input" type="password" value={newDeletePassword}
              onChange={e => { setNewDeletePassword(e.target.value); setDeletePasswordError('') }}
              onKeyDown={e => e.key === 'Enter' && newDeletePassword.trim() && saveDeletePassword(newDeletePassword)}
              placeholder={form.deletePasswordHash ? 'New password' : 'Set a password'} />
            <button className="btn btn-ghost btn-sm" onClick={() => saveDeletePassword(newDeletePassword)} disabled={!newDeletePassword.trim()}>Set</button>
            {form.deletePasswordHash && <button className="btn btn-ghost btn-sm" onClick={() => saveDeletePassword('')} disabled={!currentDeletePassword}>Clear</button>}
          </div>
          {deletePasswordError && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{deletePasswordError}</div>}
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
            Asked for when deleting an invoice, a sale or a stock entry, for "Delete All My Data", and for "Replace everything" in Restore.
            (Vouchers have their own passwords, above.) Stored as a
            salted hash, not in plain text — saves immediately, no need to click "Save
            Settings" below for this field.
          </div>
        </div>

        {pending > 0 && (
          <div style={{
            fontSize: 12.5, color: 'var(--amber)', background: 'var(--amber-dim)',
            borderRadius: 'var(--radius-sm)', padding: '8px 12px', marginBottom: 14,
          }}>
            {pending} change{pending !== 1 ? 's' : ''} on this device {pending !== 1 ? "haven't" : "hasn't"} synced to the cloud yet.
          </div>
        )}

        <div style={{ marginBottom: 16 }}>
          <button className="btn btn-ghost btn-sm" disabled={resetting} onClick={async () => {
            const warning = pending > 0
              ? `This device has ${pending} unsynced change${pending !== 1 ? 's' : ''} that will be permanently lost if they haven't already reached the cloud. Only do this if sync has been stuck/failing. Continue?`
              : 'Clear this device\'s local offline cache and reload fresh from the cloud? Nothing on the server is affected — only use this if sync is stuck on this specific device.'
            if (!confirm(warning)) return
            setResetting(true)
            stopSync()
            await clearLocalDb()
            window.location.reload()
          }}>
            <RotateCcw size={14} /> {resetting ? 'Resetting…' : 'Reset This Device'}
          </button>
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 6, maxWidth: 480 }}>
            Wipes this device's local offline copy and re-downloads everything fresh from the
            cloud. Use this if sync gets permanently stuck on one specific device (e.g. an old
            error keeps retrying forever) — it doesn't touch your real data on the server, only
            this device's local cache. Other devices are unaffected.
          </div>
        </div>

        <button className="btn btn-danger btn-sm" onClick={() => setConfirmDeleteAll(true)}>
          Delete All My Data
        </button>
        {confirmDeleteAll && (
          <DeleteModal title="Delete All My Data" confirmLabel="Delete everything" typeToConfirm="DELETE" onClose={() => setConfirmDeleteAll(false)}
            onConfirm={() => { deleteAllData(); setConfirmDeleteAll(false) }}>
            This removes <strong>every</strong> voucher, account, client, invoice, sale, product, stock and production record, template and closed
            period, on all your devices. Company details, passwords and Team Members stay. It can't be undone, so download a backup first.
          </DeleteModal>
        )}
      </div>
      )}
    </div>
  )
}
