import { useState, useEffect, useRef } from 'react'
import { format } from 'date-fns'
import { supabase, isSupabaseConfigured } from './lib/supabase'
import { ThemeProvider, useTheme } from './lib/theme.jsx'
import { TutorialProvider, useTutorial, SEGMENTS } from './lib/tutorial.jsx'
import TutorialNudge from './components/TutorialNudge.jsx'
import TutorialMenu from './components/TutorialMenu.jsx'
import TutorialSpotlight from './components/TutorialSpotlight.jsx'
import TutorialSandboxVoucher from './components/TutorialSandboxVoucher.jsx'
import ReportButton from './components/ReportButton.jsx'
import ReportSelectionPill from './components/ReportSelectionPill.jsx'
import { getInstallState, promptInstall } from './lib/installPrompt'
import { StoreProvider, useStore } from './store/useStore.jsx'
import { onToast, showToast } from './lib/toast'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Clients from './pages/Clients'
import Vouchers from './pages/Vouchers'
import ChartOfAccounts from './pages/ChartOfAccounts'
import TrialBalance from './pages/TrialBalance'
import AccountListing from './pages/AccountListing'
import SubsidiaryLedger from './pages/SubsidiaryLedger'
import CashFlow from './pages/CashFlow'
import ClosingBooks from './pages/ClosingBooks'
import FinancialCondition from './pages/FinancialCondition'
import TaxReport from './pages/TaxReport'
import TaxReturn from './pages/TaxReturn'
import EWTReport from './pages/EWTReport'
import Billing from './pages/Billing'
import RawMaterials from './pages/RawMaterials'
import Assembly from './pages/Assembly'
import Production from './pages/Production'
import Sales from './pages/Sales'
import Settings from './pages/Settings'
import HelpChatWidget from './components/HelpChatWidget.jsx'
import {
  LayoutDashboard, Users, FileText, Scale, Waves,
  BarChart3, Receipt, Settings as SettingsIcon, Menu, X,
  BookOpen, BookText, BookUser, LogOut, AlertCircle, Loader2,
  WifiOff, RefreshCw, CloudUpload, CheckCircle2, Sun, Moon, Smartphone, Clock,
  FileBarChart, FileCheck, Percent, Package, Layers, Factory, ShoppingCart, PanelLeft, PanelLeftClose,
  ChevronDown, ChevronRight, Bug, HelpCircle, Lightbulb, MoreHorizontal, Camera, Trash2, HardDrive, Info, Lock,
} from 'lucide-react'
import { verifySecret } from './utils'

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'vouchers', label: 'Vouchers', icon: FileText },
  { id: 'accounts', label: 'Chart of Accounts', icon: BookText },
  { id: 'trial-balance', label: 'Trial Balance', icon: Scale },
  { id: 'account-listing', label: 'Account Listing', icon: BookOpen },
  { id: 'subsidiary-ledger', label: 'Subsidiary Ledger', icon: BookUser },
  { id: 'cash-flow', label: 'Cash Flow', icon: Waves },
  { id: 'closing-books', label: 'Closing Books', icon: Lock },
  { id: 'financial', label: 'Financial Reports', icon: BarChart3 },
  { id: 'tax-report', label: 'Tax Report', icon: FileBarChart },
  { id: 'tax-return', label: 'Tax Return', icon: FileCheck },
  { id: 'ewt-report', label: 'EWT Report', icon: Percent },
  { id: 'billing', label: 'Billing', icon: Receipt },
  { id: 'raw-materials', label: 'Raw Materials', icon: Package },
  { id: 'assembly', label: 'Product Assembly', icon: Layers },
  { id: 'production', label: 'Production', icon: Factory },
  { id: 'sales', label: 'Sales', icon: ShoppingCart },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
]

const PAGE_TITLES = {
  dashboard: 'Dashboard', clients: 'Clients', vouchers: 'Vouchers',
  accounts: 'Chart of Accounts', 'trial-balance': 'Trial Balance', 'account-listing': 'Account Listing', 'subsidiary-ledger': 'Subsidiary Ledger', 'cash-flow': 'Cash Flow',
  'closing-books': 'Closing Books',
  financial: 'Financial Reports', 'tax-report': 'Tax Report', 'tax-return': 'Tax Return', 'ewt-report': 'EWT Report', billing: 'Billing',
  'raw-materials': 'Raw Materials', assembly: 'Product Assembly', production: 'Production', sales: 'Sales', settings: 'Settings',
}

const PAGES = {
  dashboard: Dashboard, clients: Clients, vouchers: Vouchers,
  accounts: ChartOfAccounts, 'trial-balance': TrialBalance, 'account-listing': AccountListing, 'subsidiary-ledger': SubsidiaryLedger, 'cash-flow': CashFlow,
  'closing-books': ClosingBooks,
  financial: FinancialCondition, 'tax-report': TaxReport, 'tax-return': TaxReturn, 'ewt-report': EWTReport, billing: Billing,
  'raw-materials': RawMaterials, assembly: Assembly, production: Production, sales: Sales, settings: Settings,
}

function ToastHost() {
  const [toasts, setToasts] = useState([])

  useEffect(() => {
    return onToast((toast) => {
      setToasts(t => [...t, toast])
      setTimeout(() => setToasts(t => t.filter(x => x.id !== toast.id)), toast.duration)
    })
  }, [])

  const iconFor = (kind) => {
    if (kind === 'offline') return <WifiOff size={14} />
    if (kind === 'offline-save') return <CloudUpload size={14} />
    if (kind === 'synced') return <CheckCircle2 size={14} />
    return <RefreshCw size={14} />
  }

  return (
    <div style={{
      position: 'fixed', bottom: 16, left: 16, right: 16, zIndex: 2000,
      display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center', pointerEvents: 'none',
    }}>
      {toasts.map(t => (
        <div key={t.id} style={{
          display: 'flex', alignItems: 'center', gap: 8, maxWidth: 420,
          background: 'var(--surface2)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-sm)', padding: '10px 14px',
          fontSize: 12.5, color: 'var(--text-1)', boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
        }}>
          {iconFor(t.kind)}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  )
}

function ConnectivityWatcher() {
  useEffect(() => {
    let wasOffline = !navigator.onLine
    function goOffline() {
      wasOffline = true
      showToast("You're offline. You can keep working — changes save on this device and will sync automatically once you're back online.", 'offline', 6000)
    }
    function goOnline() {
      if (wasOffline) showToast('Back online — syncing your changes…', 'sync', 3000)
      wasOffline = false
    }
    window.addEventListener('offline', goOffline)
    window.addEventListener('online', goOnline)
    return () => { window.removeEventListener('offline', goOffline); window.removeEventListener('online', goOnline) }
  }, [])
  return null
}

function SyncPill() {
  const { syncStatus, pending } = useStore()
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const hadPending = useRef(false)
  useEffect(() => {
    if (pending > 0) hadPending.current = true
    else if (hadPending.current && syncStatus === 'idle') {
      hadPending.current = false
      showToast('All changes synced.', 'synced', 2500)
    }
  }, [pending, syncStatus])

  let icon = <CheckCircle2 size={12} />, label = 'Synced', color = 'var(--green)'
  if (!online) { icon = <WifiOff size={12} />; label = pending > 0 ? `Offline · ${pending} pending` : 'Offline'; color = 'var(--text-3)' }
  else if (syncStatus === 'syncing') { icon = <RefreshCw size={12} className="spin" />; label = 'Syncing…'; color = 'var(--accent)' }
  else if (syncStatus === 'error') { icon = <CloudUpload size={12} />; label = `${pending} pending — retrying`; color = 'var(--amber)' }
  else if (pending > 0) { icon = <CloudUpload size={12} />; label = `${pending} pending`; color = 'var(--amber)' }

  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color, marginLeft: 'auto' }}>
      {icon}{label}
    </span>
  )
}

function ThemeToggle() {
  const { theme, toggle } = useTheme()
  return (
    <button
      className="icon-btn"
      onClick={toggle}
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-label="Toggle dark mode"
    >
      {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  )
}

function InstallBanner() {
  const [state, setState] = useState('installed') // 'installed' | 'native' | 'ios' | 'manual'
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('dbc-ledger-install-dismissed') === '1')
  const [showIOSHelp, setShowIOSHelp] = useState(false)

  useEffect(() => {
    setState(getInstallState())
    const onChange = () => setState(getInstallState())
    window.addEventListener('dbc-ledger-install-available', onChange)
    return () => window.removeEventListener('dbc-ledger-install-available', onChange)
  }, [])

  function dismiss() {
    setDismissed(true)
    localStorage.setItem('dbc-ledger-install-dismissed', '1')
  }

  async function handleInstall() {
    if (state === 'native') {
      await promptInstall()
    } else {
      setShowIOSHelp(true)
    }
  }

  if (state === 'installed' || dismissed) return null

  return (
    <div className="install-banner" style={{
      margin: '12px 24px 0', padding: '10px 14px', borderRadius: 'var(--radius-sm)',
      background: 'var(--accent-glow)', border: '1px solid var(--accent)',
      display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5,
    }}>
      <Smartphone size={15} style={{ flexShrink: 0, color: 'var(--accent)' }} />
      <span style={{ flex: 1 }}>Install DBC Client Ledger on this device for quicker, full offline access.</span>
      <button className="btn btn-sm" onClick={handleInstall} style={{ flexShrink: 0 }}>
        Install
      </button>
      <button onClick={dismiss} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', flexShrink: 0 }}>
        <X size={14} />
      </button>

      {showIOSHelp && (
        <div className="modal-backdrop" onClick={() => setShowIOSHelp(false)}>
          <div className="modal" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Add to Home Screen</span>
              <button className="icon-btn" onClick={() => setShowIOSHelp(false)}><X size={18} /></button>
            </div>
            <div style={{ fontSize: 13.5, lineHeight: 1.7, color: 'var(--text-2)' }}>
              {state === 'ios' ? (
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
  )
}

function AppShell({ userEmail, bypassApprovalGate }) {
  const [page, setPage] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { loading, loadFailed, retryLoad, error, clearError, conflicts, clearConflicts, settings } = useStore()
  const { sidebarCollapsed, toggleSidebarCollapsed } = useTheme()
  const Page = PAGES[page]

  // ── Team Members (Settings → Team Members): a lightweight, UI-level
  // layer on top of the one shared login, so several people can use the
  // same account and each get their own restricted, read-only-on-some-tabs
  // view. This is NOT a real per-user security boundary — see the comment
  // in migrations/006_team_members.sql for why. bypassApprovalGate also
  // means "this is the admin using Manage Ledger", which always gets full
  // access regardless of the client's own team setup.
  const teamMembers = settings.teamMembers || []
  const TEAM_STORAGE_KEY = 'dbc_active_team_member'
  const [activeMemberId, setActiveMemberId] = useState(() => {
    try { return localStorage.getItem(TEAM_STORAGE_KEY) } catch { return null }
  })
  const [pendingMemberId, setPendingMemberId] = useState(null)
  const [teamPassword, setTeamPassword] = useState('')
  const [teamError, setTeamError] = useState('')

  const activeMember = teamMembers.find(m => m.id === activeMemberId) || null

  function switchUser() {
    try { localStorage.removeItem(TEAM_STORAGE_KEY) } catch { /* ignore */ }
    setActiveMemberId(null)
    setPendingMemberId(null)
    setTeamPassword('')
    setTeamError('')
  }

  async function confirmMember(member) {
    if (!(await verifySecret(teamPassword, settings.pwSalt, member.passwordHash))) {
      setTeamError('Incorrect password.')
      return
    }
    try { localStorage.setItem(TEAM_STORAGE_KEY, member.id) } catch { /* ignore */ }
    setActiveMemberId(member.id)
    setPendingMemberId(null)
    setTeamPassword('')
    setTeamError('')
  }

  const canEditPage = bypassApprovalGate || !activeMember || activeMember.isAdmin ||
    !!(activeMember.permissions && activeMember.permissions[page])

  function navigate(id) { setPage(id); setSidebarOpen(false) }

  // Tutorial: skip segments about a page this Team Member can't actually
  // edit (offering to "practice recording a transaction" to someone with
  // no Vouchers access would just point them at something they can't do
  // for real either). Never shown at all while the admin is using Manage
  // Ledger — bypassApprovalGate means this session isn't really "someone
  // learning their own account."
  const tutorial = useTutorial()
  const visibleSegmentIds = SEGMENTS
    .filter(seg => {
      if (!seg.requiresPage) return true
      return bypassApprovalGate || !activeMember || activeMember.isAdmin ||
        !!(activeMember.permissions && activeMember.permissions[seg.requiresPage])
    })
    .map(seg => seg.id)

  useEffect(() => {
    if (!bypassApprovalGate) tutorial.maybeNudge()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (loading) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center', color: 'var(--text-2)' }}>
        <Loader2 size={22} className="spin" />
        <span style={{ fontSize: 13 }}>Loading your data…</span>
      </div>
    )
  }

  if (loadFailed) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', justifyContent: 'center', color: 'var(--text-2)', padding: 24, textAlign: 'center' }}>
        <WifiOff size={28} style={{ color: 'var(--amber)' }} />
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>This account couldn't be loaded</div>
        <div style={{ fontSize: 13, maxWidth: 380 }}>
          Nothing is lost. This device doesn't have a copy yet, so it needs the internet the first time.
          Check your connection, then try again.
        </div>
        <button className="btn btn-primary btn-sm" onClick={retryLoad}><RefreshCw size={14} /> Try again</button>
        {!bypassApprovalGate && (
          <button className="btn btn-ghost btn-sm" onClick={() => supabase.auth.signOut()}><LogOut size={14} /> Sign Out</button>
        )}
      </div>
    )
  }

  if (!bypassApprovalGate && !settings.approved) {
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', justifyContent: 'center', color: 'var(--text-2)', padding: 24, textAlign: 'center' }}>
        <Clock size={28} style={{ color: 'var(--amber)' }} />
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>Your account is pending approval</div>
        <div style={{ fontSize: 13, maxWidth: 380 }}>
          Someone needs to approve your account before you can start using it. You'll be able to sign
          in normally as soon as that happens — no need to sign up again.
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => supabase.auth.signOut()}>
          <LogOut size={14} /> Sign Out
        </button>
      </div>
    )
  }

  // Identification gate — appears once team members exist, on any device
  // that hasn't identified itself yet (or after "Switch User"). Skipped
  // entirely for admin impersonation.
  if (!bypassApprovalGate && teamMembers.length > 0 && !activeMember) {
    const pendingMember = teamMembers.find(m => m.id === pendingMemberId)
    if (pendingMember) {
      return (
        <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>Hi, {pendingMember.name}</div>
          <input
            autoFocus type="password" className="form-input" style={{ maxWidth: 240 }}
            value={teamPassword}
            onChange={e => { setTeamPassword(e.target.value); setTeamError('') }}
            onKeyDown={e => e.key === 'Enter' && confirmMember(pendingMember)}
            placeholder="Password"
          />
          {teamError && <div style={{ fontSize: 12, color: 'var(--red)' }}>{teamError}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost" onClick={() => { setPendingMemberId(null); setTeamPassword(''); setTeamError('') }}>Back</button>
            <button className="btn btn-primary" onClick={() => confirmMember(pendingMember)}>Continue</button>
          </div>
        </div>
      )
    }
    return (
      <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-1)' }}>Who's using this?</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 240 }}>
          {teamMembers.map(m => (
            <button key={m.id} className="btn btn-ghost" style={{ justifyContent: 'flex-start' }} onClick={() => setPendingMemberId(m.id)}>
              {m.name}{m.isAdmin ? ' (Admin)' : ''}
            </button>
          ))}
        </div>
        <button
          className="btn btn-ghost btn-sm" style={{ fontSize: 11, color: 'var(--text-3)' }}
          onClick={() => supabase.auth.signOut()}
        >
          <LogOut size={12} /> Not you? Sign out
        </button>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <div className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''} ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="sidebar-logo" style={sidebarCollapsed ? { flexDirection: 'column', gap: 8 } : undefined}>
          <div className="sidebar-logo-mark"><BookOpen size={16} color="var(--accent-text)" /></div>
          {!sidebarCollapsed && (
            <div>
              <div className="sidebar-logo-text">DBC Ledger</div>
              <div className="sidebar-logo-sub">Accounting</div>
            </div>
          )}
          <button
            className="icon-btn sidebar-collapse-toggle"
            onClick={toggleSidebarCollapsed}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            style={sidebarCollapsed ? undefined : { marginLeft: 'auto' }}
          >
            {sidebarCollapsed ? <PanelLeft size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

        <nav className="sidebar-nav" data-tutorial="sidebar-nav">
          <div className="nav-section-label">Main</div>
          {NAV.slice(0, 2).map(({ id, label, icon: Icon }) => (
            <div key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => navigate(id)} data-tutorial={`nav-${id}`}>
              <Icon size={16} /><span>{label}</span>
            </div>
          ))}
          <div className="nav-section-label">Accounting</div>
          {NAV.slice(2, 9).map(({ id, label, icon: Icon }) => (
            <div key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => navigate(id)} data-tutorial={`nav-${id}`}>
              <Icon size={16} /><span>{label}</span>
            </div>
          ))}
          <div className="nav-section-label">Finance</div>
          {NAV.slice(9, 10).map(({ id, label, icon: Icon }) => (
            <div key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => navigate(id)} data-tutorial={`nav-${id}`}>
              <Icon size={16} /><span>{label}</span>
            </div>
          ))}
          <div className="nav-section-label">System</div>
          {NAV.slice(10).map(({ id, label, icon: Icon }) => (
            <div key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => navigate(id)} data-tutorial={`nav-${id}`}>
              <Icon size={16} /><span>{label}</span>
            </div>
          ))}
        </nav>

        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: 11, color: 'var(--text-2)', marginBottom: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {userEmail}
          </div>
          {teamMembers.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--text-2)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Viewing as {activeMember ? activeMember.name : 'Owner'}
              </span>
              <button
                onClick={switchUser}
                style={{ fontSize: 11, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline', flexShrink: 0 }}
              >
                Switch
              </button>
            </div>
          )}
          <button
            onClick={() => supabase.auth.signOut()}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-3)',
              background: 'none', border: 'none', cursor: 'pointer', padding: 0,
            }}
          >
            <LogOut size={12} /> Sign out
          </button>
        </div>
      </aside>

      <div className={`main-area ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
        <header className="topbar">
          <button className="hamburger" onClick={() => setSidebarOpen(v => !v)}>
            {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="topbar-title">{PAGE_TITLES[page]}</div>
          <span className="topbar-date">{format(new Date(), 'EEEE, MMM d, yyyy')}</span>
          <ThemeToggle />
          <SyncPill />
        </header>

        <InstallBanner />

        {conflicts.length > 0 && (
          <div style={{
            margin: '12px 24px 0', padding: '10px 14px', borderRadius: 'var(--radius-sm)',
            background: 'var(--amber)15', border: '1px solid var(--amber)40',
            color: 'var(--amber)', fontSize: 12, display: 'flex', alignItems: 'flex-start', gap: 8,
          }}>
            <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1 }}>
              {conflicts.length} change{conflicts.length > 1 ? 's' : ''} from another device took priority over an offline edit made on this one:
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {conflicts.slice(0, 5).map(c => <li key={c.id}>{c.message}</li>)}
              </ul>
            </div>
            <button onClick={clearConflicts} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
              <X size={14} />
            </button>
          </div>
        )}

        {error && (
          <div style={{
            margin: '12px 24px 0', padding: '10px 14px', borderRadius: 'var(--radius-sm)',
            background: 'var(--red)15', border: '1px solid var(--red)40',
            color: 'var(--red)', fontSize: 12, display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span style={{ flex: 1 }}>{error}</span>
            <button onClick={clearError} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
              <X size={14} />
            </button>
          </div>
        )}

        <main>
          {!canEditPage && (
            <div style={{
              position: 'sticky', top: 0, zIndex: 5, textAlign: 'center',
              background: 'var(--amber)', color: '#111', fontSize: 12, fontWeight: 600,
              padding: '6px 12px',
            }}>
              View only for {activeMember?.name} on this tab — ask an admin for edit access.
            </div>
          )}
          <div style={!canEditPage ? { pointerEvents: 'none', opacity: 0.6, userSelect: 'none' } : undefined}>
            <Page userEmail={userEmail} />
          </div>
        </main>

        <HelpChatWidget page={page} activeMember={activeMember} onNavigate={navigate} />

        {!bypassApprovalGate && (
          <>
            <ReportButton page={page} />
            <ReportSelectionPill page={page} />
          </>
        )}

        {!bypassApprovalGate && (
          <>
            <TutorialNudge />
            <TutorialMenu visibleSegmentIds={visibleSegmentIds} />
            <TutorialSpotlight />
            <TutorialSandboxVoucher />
          </>
        )}
      </div>
    </div>
  )
}

function ConfigMissing() {
  return (
    <div style={{
      minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg)', padding: 20,
    }}>
      <div className="card" style={{ maxWidth: 480 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <AlertCircle size={20} color="var(--red)" />
          <span className="modal-title">Supabase isn't configured</span>
        </div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6 }}>
          This app needs <code className="text-mono">VITE_SUPABASE_URL</code> and{' '}
          <code className="text-mono">VITE_SUPABASE_ANON_KEY</code> to start.
          <br /><br />
          If you're running locally: copy <code className="text-mono">.env.example</code> to{' '}
          <code className="text-mono">.env</code> and fill them in.
          <br /><br />
          If this is deployed on Vercel: add both in Project Settings →
          Environment Variables, then redeploy — env vars only take effect on
          the next build, not automatically.
        </div>
      </div>
    </div>
  )
}

// New accounts need this email's approval before they can use the app.
const ADMIN_EMAIL = 'etaxbir@gmail.com'

function AdminConsole({ onView }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [reports, setReports] = useState(null)
  const [screenshotUrls, setScreenshotUrls] = useState({})
  const [expandedReportId, setExpandedReportId] = useState(null)
  const [storageStats, setStorageStats] = useState(null)
  const [storageLoading, setStorageLoading] = useState(false)
  const [fileLimitGb, setFileLimitGb] = useState(() => readStoredLimit('dbc-admin-file-limit-gb', 1))
  const [dbLimitMb, setDbLimitMb] = useState(() => readStoredLimit('dbc-admin-db-limit-mb', 500))

  async function load() {
    setError(null)
    const { data, error: err } = await supabase
      .from('settings')
      .select('user_id, email, company, approved, updated_at')
      .order('updated_at', { ascending: false })
    if (err) setError(err.message)
    else setRows(data)
  }

  const RESOLVED_GRACE_DAYS = 3

  async function loadReports() {
    const { data, error: err } = await supabase
      .from('reports')
      .select('*')
      .order('created_at', { ascending: false })
    if (err) return

    // Sweep expired resolved reports on every load — piggybacking on the
    // polling/refresh this page already does, rather than a separate
    // scheduled job. A report past its grace window gets deleted here,
    // screenshot first, then the row, same as before — just delayed by
    // the grace period instead of happening the instant it's resolved.
    const cutoff = Date.now() - RESOLVED_GRACE_DAYS * 24 * 60 * 60 * 1000
    const expired = (data || []).filter(r => r.status === 'resolved' && r.resolved_at && new Date(r.resolved_at).getTime() < cutoff)
    for (const r of expired) {
      if (r.screenshot_path) await supabase.storage.from('report-screenshots').remove([r.screenshot_path])
      await supabase.from('reports').delete().eq('id', r.id)
    }
    const expiredIds = new Set(expired.map(r => r.id))
    const remaining = (data || []).filter(r => !expiredIds.has(r.id))
    setReports(remaining)

    // Pre-fetch a signed URL for every screenshot up front, rather than
    // fetching one on click and then handing it to window.open() — that
    // approach turned out unreliable (Firefox in particular) since a
    // window.open() called after an await, or one whose reference is
    // steered post-hoc via noopener, isn't consistently treated as a
    // trusted, user-initiated open across browsers. A real <a href>
    // pointed at an already-known URL sidesteps all of that; it's just
    // a normal link.
    const withShots = remaining.filter(r => r.screenshot_path)
    if (withShots.length > 0) {
      const entries = await Promise.all(withShots.map(async r => {
        const { data: signed } = await supabase.storage.from('report-screenshots').createSignedUrl(r.screenshot_path, 3600)
        return [r.screenshot_path, signed?.signedUrl]
      }))
      setScreenshotUrls(Object.fromEntries(entries.filter(([, url]) => url)))
    }
  }

  useEffect(() => {
    load()
    loadReports()
    loadStorageStats()
    // New signups can take a moment to actually reach the cloud — poll
    // periodically so a pending account shows up without needing a manual
    // page reload to notice it. Same reasoning applies to new reports,
    // and this is also what actually carries out the grace-period sweep.
    // Storage stats are NOT in this poll — walking every file in every
    // bucket is heavier than these other queries, so it loads once on
    // open and otherwise only when asked to refresh.
    const interval = setInterval(() => { load(); loadReports() }, 20000)
    return () => clearInterval(interval)
  }, [])

  function saveLimits(gb, mb) {
    setFileLimitGb(gb)
    setDbLimitMb(mb)
    writeStoredLimit('dbc-admin-file-limit-gb', gb)
    writeStoredLimit('dbc-admin-db-limit-mb', mb)
  }

  async function handleRefresh() {
    setRefreshing(true)
    await Promise.all([load(), loadReports()])
    setRefreshing(false)
  }

  async function setApproved(userId, approved) {
    setBusyId(userId)
    const { error: err } = await supabase.from('settings').update({ approved }).eq('user_id', userId)
    if (err) showToast(err.message, 'error')
    await load()
    setBusyId(null)
  }

  async function setReportStatus(id, status) {
    // Resolving starts the grace period rather than deleting right away;
    // reopening (status back to 'new') clears it — cancels the pending
    // deletion if something was resolved by mistake.
    const payload = status === 'resolved' ? { status, resolved_at: new Date().toISOString() } : { status, resolved_at: null }
    const { error: err } = await supabase.from('reports').update(payload).eq('id', id)
    if (err) showToast(err.message, 'error')
    await loadReports()
  }

  async function deleteReport(r) {
    if (!confirm('Delete this report? This can\'t be undone.')) return
    if (r.screenshot_path) await supabase.storage.from('report-screenshots').remove([r.screenshot_path])
    // .select() after .delete() returns the rows that were actually
    // deleted. This matters because a delete blocked by Row Level
    // Security doesn't come back as an error at all — Postgres just
    // matches zero rows and reports success, so checking for an error
    // alone would miss this entirely and silently do nothing.
    const { data, error: err } = await supabase.from('reports').delete().eq('id', r.id).select()
    if (err) {
      showToast(err.message, 'error')
    } else if (!data || data.length === 0) {
      showToast('Delete was blocked — the delete permission migration may not be applied yet.', 'error')
    }
    await loadReports()
  }

  // ---- Storage stats ----
  const STORAGE_BUCKETS = ['voucher-attachments', 'report-screenshots']

  function readStoredLimit(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? Number(v) : fallback } catch { return fallback }
  }
  function writeStoredLimit(key, value) {
    try { localStorage.setItem(key, String(value)) } catch { /* ignore */ }
  }

  // Walks a bucket's folders recursively and sums file sizes — the
  // buckets this app uses don't all nest the same way (attachments go
  // userId/voucherId/file, screenshots go userId/file directly), so this
  // can't assume a fixed depth; it just keeps descending into anything
  // that isn't a file until it runs out of folders.
  async function walkBucket(bucket, path = '') {
    const { data, error: err } = await supabase.storage.from(bucket).list(path, { limit: 1000 })
    if (err || !data) return []
    const files = []
    for (const entry of data) {
      const entryPath = path ? `${path}/${entry.name}` : entry.name
      if (entry.metadata && typeof entry.metadata.size === 'number') {
        files.push({ bucket, path: entryPath, name: entry.name, size: entry.metadata.size })
      } else {
        files.push(...await walkBucket(bucket, entryPath))
      }
    }
    return files
  }

  async function loadStorageStats() {
    setStorageLoading(true)
    try {
      const [dbResult, ...bucketResults] = await Promise.all([
        supabase.rpc('admin_database_size'),
        ...STORAGE_BUCKETS.map(b => walkBucket(b)),
      ])
      const allFiles = bucketResults.flat()
      const totalFileBytes = allFiles.reduce((sum, f) => sum + f.size, 0)
      const biggest = [...allFiles].sort((a, b) => b.size - a.size).slice(0, 8)
      setStorageStats({
        dbBytes: dbResult.error ? null : Number(dbResult.data),
        fileBytes: totalFileBytes,
        fileCount: allFiles.length,
        biggest,
      })
    } catch (e) {
      console.error('storage stats error:', e)
    } finally {
      setStorageLoading(false)
    }
  }

  function fmtBytes(bytes) {
    if (bytes == null) return '—'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }

  const pending = (rows || []).filter(r => !r.approved)
  const approved = (rows || []).filter(r => r.approved)
  const visibleReports = reports || []
  const openReportCount = (reports || []).filter(r => r.status !== 'resolved').length

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '32px 24px' }}>
      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 24 }}>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: 'var(--text-1)' }}>Account Approvals</h1>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-ghost btn-sm" disabled={refreshing} onClick={handleRefresh}>
              <RefreshCw size={14} className={refreshing ? 'spin' : ''} /> Refresh
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => supabase.auth.signOut()}>
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </div>

        {error && <div style={{ color: 'var(--red)', marginBottom: 16 }}>{error}</div>}
        {!rows && !error && <div style={{ color: 'var(--text-2)' }}><Loader2 size={16} className="spin" /> Loading…</div>}

        {rows && (
          <>
            <div className="card" style={{ marginBottom: 20 }}>
              <div className="card-title" style={{ marginBottom: 12 }}>
                Pending Approval {pending.length > 0 && <span className="badge badge-amber" style={{ marginLeft: 6 }}>{pending.length}</span>}
              </div>
              {pending.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-3)' }}>Nothing waiting on you.</div>
              ) : pending.map(r => (
                <div key={r.user_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{r.company || '(no company name yet)'}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{r.email || r.user_id}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => onView(r.user_id, r.company)}>
                      Manage Ledger
                    </button>
                    <button className="btn btn-primary btn-sm" disabled={busyId === r.user_id} onClick={() => setApproved(r.user_id, true)}>
                      Approve
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="card">
              <div className="card-title" style={{ marginBottom: 12 }}>Approved Accounts</div>
              {approved.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-3)' }}>None yet.</div>
              ) : approved.map(r => (
                <div key={r.user_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{r.company || '(no company name yet)'}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{r.email || r.user_id}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => onView(r.user_id, r.company)}>
                      Manage Ledger
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={busyId === r.user_id} onClick={() => setApproved(r.user_id, false)}>
                      Revoke
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="card" style={{ marginTop: 20 }}>
              <div className="card-title" style={{ marginBottom: 12 }}>
                Reports {openReportCount > 0 && <span className="badge badge-amber" style={{ marginLeft: 6 }}>{openReportCount}</span>}
              </div>

              {visibleReports.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-3)' }}>Nothing here.</div>
              ) : visibleReports.map(r => {
                const CategoryIcon = { bug: Bug, confusing: HelpCircle, suggestion: Lightbulb, other: MoreHorizontal }[r.category] || MoreHorizontal
                const statusColor = { new: 'badge-amber', seen: 'badge-blue', resolved: 'badge-green' }[r.status] || 'badge-gray'
                const isExpanded = expandedReportId === r.id
                let deletionNote = null
                if (r.status === 'resolved' && r.resolved_at) {
                  const msLeft = new Date(r.resolved_at).getTime() + RESOLVED_GRACE_DAYS * 24 * 60 * 60 * 1000 - Date.now()
                  const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000))
                  deletionNote = daysLeft <= 0 ? 'Deletes shortly' : daysLeft === 1 ? 'Deletes tomorrow' : `Deletes in ${daysLeft}d`
                }
                return (
                  <div key={r.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }} onClick={() => setExpandedReportId(isExpanded ? null : r.id)}>
                      <button className="icon-btn" style={{ flexShrink: 0 }}>{isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
                      <CategoryIcon size={14} style={{ marginTop: 3, flexShrink: 0, color: 'var(--text-3)' }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: isExpanded ? 'normal' : 'nowrap' }}>
                          {r.description}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 2 }}>
                          {r.company || r.email || 'Unknown'} · {r.page || 'unknown page'} · {new Date(r.created_at).toLocaleString('en-PH')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}>
                        <span className={`badge ${statusColor}`}>{{ new: 'New', seen: 'Seen', resolved: 'Resolved' }[r.status] || r.status}</span>
                        {deletionNote && <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>{deletionNote}</span>}
                      </div>
                    </div>

                    {isExpanded && (
                      <div style={{ marginTop: 10, marginLeft: 36, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {r.selected_text && (
                          <div style={{ fontSize: 12, fontStyle: 'italic', color: 'var(--text-2)', background: 'var(--surface2)', padding: '8px 10px', borderRadius: 'var(--radius-sm)' }}>
                            Selected text: "{r.selected_text}"
                          </div>
                        )}
                        {r.screen_info && (
                          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{r.screen_info}</div>
                        )}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {r.screenshot_path && (
                            screenshotUrls[r.screenshot_path] ? (
                              <a
                                href={screenshotUrls[r.screenshot_path]} target="_blank" rel="noopener noreferrer"
                                className="btn btn-ghost btn-sm"
                              >
                                <Camera size={13} /> View Screenshot
                              </a>
                            ) : (
                              <button className="btn btn-ghost btn-sm" disabled>
                                <Camera size={13} /> Loading...
                              </button>
                            )
                          )}
                          {r.status !== 'seen' && r.status !== 'resolved' && (
                            <button className="btn btn-ghost btn-sm" onClick={() => setReportStatus(r.id, 'seen')}>Mark Seen</button>
                          )}
                          {r.status !== 'resolved' && (
                            <button className="btn btn-primary btn-sm" onClick={() => setReportStatus(r.id, 'resolved')}>Mark Resolved</button>
                          )}
                          {r.status === 'resolved' && (
                            <button className="btn btn-ghost btn-sm" onClick={() => setReportStatus(r.id, 'new')}>Reopen</button>
                          )}
                          <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => deleteReport(r)}>
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="card" style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <div className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <HardDrive size={16} /> Storage
                </div>
                <button className="btn btn-ghost btn-sm" onClick={loadStorageStats} disabled={storageLoading}>
                  <RefreshCw size={13} className={storageLoading ? 'spin' : ''} /> Refresh
                </button>
              </div>

              {(() => {
                const fileLimitBytes = fileLimitGb * 1024 * 1024 * 1024
                const dbLimitBytes = dbLimitMb * 1024 * 1024
                const filePct = storageStats ? Math.min(100, (storageStats.fileBytes / fileLimitBytes) * 100) : 0
                const dbPct = storageStats && storageStats.dbBytes != null ? Math.min(100, (storageStats.dbBytes / dbLimitBytes) * 100) : 0
                const filesNearLimit = filePct >= 80
                const dbNearLimit = dbPct >= 80
                return (
                  <>
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5 }}>
                        <span style={{ fontWeight: 600 }}>File storage</span>
                        <span style={{ color: filesNearLimit ? 'var(--red)' : 'var(--text-3)' }}>
                          {fmtBytes(storageStats?.fileBytes)} of {fileLimitGb} GB · {filePct.toFixed(0)}%
                        </span>
                      </div>
                      <div style={{ height: 6, borderRadius: 99, background: 'var(--surface2)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${filePct}%`, background: filesNearLimit ? 'var(--red)' : 'var(--accent)', transition: 'width 0.3s ease' }} />
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 4 }}>
                        {storageStats ? `${storageStats.fileCount} file${storageStats.fileCount !== 1 ? 's' : ''} across voucher attachments and report screenshots` : 'Loading…'}
                      </div>
                    </div>

                    <div style={{ marginBottom: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 5 }}>
                        <span style={{ fontWeight: 600 }}>Database</span>
                        <span style={{ color: dbNearLimit ? 'var(--red)' : 'var(--text-3)' }}>
                          {fmtBytes(storageStats?.dbBytes)} of {dbLimitMb} MB · {dbPct.toFixed(0)}%
                        </span>
                      </div>
                      <div style={{ height: 6, borderRadius: 99, background: 'var(--surface2)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${dbPct}%`, background: dbNearLimit ? 'var(--red)' : 'var(--accent)', transition: 'width 0.3s ease' }} />
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 4 }}>
                        Includes every table across every client — vouchers, accounts, reports, everything.
                      </div>
                    </div>
                  </>
                )
              })()}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 16 }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Your file storage limit (GB)</label>
                  <input className="form-input" type="number" value={fileLimitGb} onChange={e => saveLimits(Number(e.target.value) || 0, dbLimitMb)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Your database limit (MB)</label>
                  <input className="form-input" type="number" value={dbLimitMb} onChange={e => saveLimits(fileLimitGb, Number(e.target.value) || 0)} />
                </div>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 6, lineHeight: 1.5 }}>
                Supabase doesn't tell the app which plan it's on — type in your real plan's limits here so the bars
                above are accurate. Free tier: 1 GB storage, 500 MB database. Pro tier: 100 GB storage, 8,000 MB database.
              </div>

              {storageStats?.biggest?.length > 0 && (
                <div style={{ marginTop: 18 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-3)', marginBottom: 8 }}>BIGGEST FILES</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {storageStats.biggest.map(f => (
                      <div key={f.path} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, gap: 10 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-2)' }}>
                          {f.bucket === 'voucher-attachments' ? 'Attachment' : 'Screenshot'} · {f.name}
                        </span>
                        <span style={{ flexShrink: 0, color: 'var(--text-3)' }}>{fmtBytes(f.size)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ marginTop: 18, padding: '12px 14px', background: 'var(--surface2)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Info size={13} /> Ways to make room
                </div>
                <ul style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.7, margin: 0, paddingLeft: 18 }}>
                  <li>Receipt and screenshot compression is already on by default — scans and photos are by far the biggest files.</li>
                  <li>Resolved reports auto-delete after 3 days, including their screenshots — nothing to clean up there manually.</li>
                  <li>The Pro plan is about $25/month and includes 100 GB storage, 8,000 MB database, and no auto-pausing.</li>
                  <li>A free-tier Supabase project pauses after a week of no activity — worth knowing if this sits unused for a while.</li>
                </ul>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Persistent, unmissable strip shown while the admin is inside a client's
// ledger — so it's never ambiguous whose books are on screen.
function AdminBanner({ company, onExit }) {
  return (
    <div style={{
      background: 'var(--red)', color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12,
      padding: '8px 16px', fontSize: 13, fontWeight: 600,
    }}>
      <span>Admin mode — viewing {company || 'this client'}'s ledger</span>
      <button
        onClick={onExit}
        style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', borderRadius: 6, padding: '3px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
      >
        Exit
      </button>
    </div>
  )
}

function AppInner() {
  const [session, setSession] = useState(undefined) // undefined = checking, null = signed out

  const [viewingClient, setViewingClient] = useState(null) // { userId, company } | null

  useEffect(() => {
    if (!isSupabaseConfigured) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => listener.subscription.unsubscribe()
  }, [])

  if (!isSupabaseConfigured) return <ConfigMissing />

  if (session === undefined) {
    return (
      <>
        <ToastHost /><ConnectivityWatcher />
        <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-2)' }}>
          <Loader2 size={22} className="spin" />
        </div>
      </>
    )
  }

  if (!session) return <><ToastHost /><ConnectivityWatcher /><Login /></>

  if (session.user.email === ADMIN_EMAIL) {
    if (viewingClient) {
      return (
        <StoreProvider key={viewingClient.userId} userId={viewingClient.userId} userEmail={ADMIN_EMAIL} canCreateSettings={false}>
          <ToastHost /><ConnectivityWatcher />
          <AdminBanner company={viewingClient.company} onExit={() => setViewingClient(null)} />
          <AppShell userEmail={ADMIN_EMAIL} bypassApprovalGate />
        </StoreProvider>
      )
    }
    return (
      <>
        <ToastHost /><ConnectivityWatcher />
        <AdminConsole onView={(userId, company) => setViewingClient({ userId, company })} />
      </>
    )
  }

  return (
    <StoreProvider userId={session.user.id} initialCompany={session.user.user_metadata?.company_name} userEmail={session.user.email}>
      <ToastHost /><ConnectivityWatcher />
      <AppShell userEmail={session.user.email} />
    </StoreProvider>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <TutorialProvider>
        <AppInner />
      </TutorialProvider>
    </ThemeProvider>
  )
}
