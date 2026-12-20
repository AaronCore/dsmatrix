const STYLE_ID = 'dsmatrix-knowledge-styles'

const CSS = `
.dsh_kb_btn { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border-subtle, #e2e5ea); background: transparent; color: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; flex-shrink: 0; }
.dsh_kb_btn:hover { background: var(--bg-hover, rgba(0, 0, 0, 0.05)); }
.dsh_kb_dock { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 8px; }
.dsh_kb_chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px; font-size: 12px; border: 1px solid var(--border-subtle, #d7dce4); background: var(--bg-subtle, rgba(59, 130, 246, 0.06)); }
.dsh_kb_chip button { border: 0; background: transparent; padding: 0; cursor: pointer; color: inherit; opacity: 0.7; }
.dsh_kb_chip button:hover { opacity: 1; }
.dsh_kb_modal_backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.36); z-index: 9999; display: flex; align-items: center; justify-content: center; }
.dsh_kb_modal { width: min(520px, 92vw); max-height: 80vh; display: flex; flex-direction: column; gap: 10px; background: var(--bg-elevated, #ffffff); color: var(--fg-primary, #1f2328); border: 1px solid var(--border-subtle, #d7dce4); border-radius: 10px; padding: 14px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2); }
.dsh_kb_modal_list { overflow: auto; max-height: 46vh; display: flex; flex-direction: column; gap: 6px; }
.dsh_kb_modal_actions { display: flex; justify-content: flex-end; gap: 8px; }
.dsh_kb_row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border-subtle, #e6e8ec); font-size: 12.5px; }
.dsh_kb_panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; height: 100%; overflow: auto; font-size: 13px; }
.dsh_kb_head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsh_kb_badge { display: inline-flex; padding: 1px 6px; border-radius: 999px; font-size: 11px; border: 1px solid var(--border-subtle, #d7dce4); }
.dsh_kb_badge.is-err { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
.dsh_kb_badge.is-ok { color: #15803d; border-color: #bbf7d0; background: #f0fdf4; }
.dsh_kb_input { height: 30px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--border-subtle, #d7dce4); background: transparent; color: inherit; font-size: 12.5px; }
.dsh_kb_space_card { border: 1px solid var(--border-subtle, #e2e5ea); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
.dsh_kb_muted { opacity: 0.7; font-size: 12px; }
.dsh_kb_mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
`

let styleRefCount = 0

export function ensureStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  let el = document.getElementById(STYLE_ID)
  if (el === null) {
    el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = CSS
    document.head.appendChild(el)
  }
  styleRefCount += 1
  let released = false
  return () => {
    if (released) return
    released = true
    styleRefCount = Math.max(0, styleRefCount - 1)
    if (styleRefCount === 0) {
      document.getElementById(STYLE_ID)?.remove()
    }
  }
}
