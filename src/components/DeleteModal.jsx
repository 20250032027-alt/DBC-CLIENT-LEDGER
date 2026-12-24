import { useState } from 'react'
import { X } from 'lucide-react'
import { useStore } from '../store/useStore.jsx'
import { deletionLock, verifySecret } from '../utils'

// "Are you sure?" for anything that removes records. Asks for the deletion
// password if one is set, and for a word to be typed if `typeToConfirm` is given.
export default function DeleteModal({ title, confirmLabel = 'Delete', typeToConfirm, children, onClose, onConfirm }) {
  const { settings } = useStore()
  const [typed, setTyped] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const lock = deletionLock(settings)
  const ready = !typeToConfirm || typed.trim().toUpperCase() === typeToConfirm

  async function confirm() {
    if (!ready) return
    if (lock && !(await verifySecret(password, lock.salt, lock.hash))) { setError('Incorrect password.'); return }
    onConfirm()
  }

  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 420 }} onKeyDown={e => e.key === 'Escape' && onClose()}>
        <div className="modal-header">
          <span className="modal-title">{title}</span>
          <button className="icon-btn" onClick={onClose}><X size={18} /></button>
        </div>
        <div style={{ fontSize: 13.5, color: 'var(--text-2)', marginBottom: 16, lineHeight: 1.6 }}>{children}</div>
        {typeToConfirm && (
          <div className="form-group">
            <label className="form-label">Type {typeToConfirm} to confirm</label>
            <input autoFocus className="form-input" value={typed} onChange={e => setTyped(e.target.value)} placeholder={typeToConfirm} />
          </div>
        )}
        {lock && (
          <div className="form-group">
            <label className="form-label">Deletion password</label>
            <input autoFocus={!typeToConfirm} type="password" className="form-input" value={password}
              onChange={e => { setPassword(e.target.value); setError('') }} onKeyDown={e => e.key === 'Enter' && confirm()} />
          </div>
        )}
        {error && <div style={{ fontSize: 12, color: 'var(--red)' }}>{error}</div>}
        <div className="modal-footer" style={{ marginTop: 18 }}>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-danger" onClick={confirm} disabled={!ready}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}
