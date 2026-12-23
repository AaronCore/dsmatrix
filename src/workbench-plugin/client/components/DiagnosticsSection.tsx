import { useState } from 'react'
import type {
  DesktopBridge,
  DiagnosticsPrivacyLevelView,
  DiagnosticsRedactionReportView,
  TranslateFn,
} from '../types.ts'

export interface DiagnosticsSectionProps {
  mode: 'local' | 'enterprise'
  t: TranslateFn
  bridge: DesktopBridge
}

export function DiagnosticsSection({ mode, t, bridge }: DiagnosticsSectionProps) {
  const isEnterprise = mode === 'enterprise'
  const [privacyLevel, setPrivacyLevel] = useState<DiagnosticsPrivacyLevelView>('anonymous')
  const [includeProbes, setIncludeProbes] = useState(true)
  const [busy, setBusy] = useState<'preview' | 'copy' | 'export' | null>(null)
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null)
  const [preview, setPreview] = useState<{ summary: string; redaction: DiagnosticsRedactionReportView } | null>(null)

  const effectivePrivacy: DiagnosticsPrivacyLevelView = isEnterprise ? privacyLevel : 'anonymous'
  const diagBridge = bridge.diagnostics

  const handleCopy = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('copy')
    setNotice({ text: t('set.diag.working'), isError: false })
    try {
      if (diagBridge !== undefined) {
        const res = await diagBridge.copySummary({ privacyLevel: effectivePrivacy, includeProbes })
        if (!res.ok) throw new Error(res.error ?? 'Failed')
        const n = res.redactionCount ?? 0
        if (res.probeSummary !== undefined && res.probeSummary.total > 0) {
          setNotice({
            text: t('set.diag.copiedProbes', { n, ok: res.probeSummary.ok, total: res.probeSummary.total }),
            isError: false,
          })
        } else {
          setNotice({ text: t('set.diag.copied', { n }), isError: false })
        }
        return
      }
      if (bridge.agentRuntime !== undefined) {
        const fallback = await bridge.agentRuntime.copyInfo()
        if (!fallback.ok) throw new Error(fallback.error ?? 'Failed')
        setNotice({ text: t('set.runtime.copied'), isError: false })
        return
      }
      setNotice({ text: t('set.diag.unavailable'), isError: true })
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setBusy(null)
    }
  }

  const handleExport = async (): Promise<void> => {
    if (busy !== null) return
    setBusy('export')
    setNotice({ text: t('set.diag.working'), isError: false })
    try {
      if (diagBridge !== undefined) {
        const res = await diagBridge.exportBundle({ privacyLevel: effectivePrivacy, includeProbes })
        if (res.cancelled === true) {
          setNotice(null)
          return
        }
        if (!res.ok) throw new Error(res.error ?? 'Failed')
        const kb = Math.max(1, Math.round((res.sizeBytes ?? 0) / 1024))
        setNotice({ text: t('set.diag.exported', { kb, n: res.redactionCount ?? 0 }), isError: false })
        return
      }
      const fallback = await bridge.connection.enterpriseAction('diagnostics')
      if (fallback.cancelled === true) {
        setNotice(null)
        return
      }
      if (!fallback.ok) throw new Error(fallback.error ?? 'Failed')
      setNotice({ text: t('wb.exportDone'), isError: false })
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setBusy(null)
    }
  }

  const handleTogglePreview = async (): Promise<void> => {
    if (preview !== null) {
      setPreview(null)
      return
    }
    if (busy !== null) return
    if (diagBridge === undefined) {
      setNotice({ text: t('set.diag.unavailable'), isError: true })
      return
    }
    setBusy('preview')
    setNotice({ text: t('set.diag.working'), isError: false })
    try {
      const res = await diagBridge.preview({ privacyLevel: effectivePrivacy, includeProbes })
      if (!res.ok) throw new Error(res.error ?? 'Failed')
      setPreview({ summary: res.summary, redaction: res.redaction })
      setNotice(null)
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="dsh_wb_group">
      <h2 className="dsh_wb_groupTitle">{t('set.diag.title')}</h2>
      <div className="dsh_wb_groupCard">
        <div className="dsh_wb_groupRow is-col">
          <div className="dsh_wb_groupMain">
            <div className="dsh_wb_groupHint">{t('set.diag.desc')}</div>
          </div>

          {isEnterprise ? (
            <div className="dsh_wb_groupRowInner">
              <div className="dsh_wb_groupMain">
                <div className="dsh_wb_groupLabel">{t('set.diag.privacyLabel')}</div>
                <div className="dsh_wb_groupHint">{t('set.diag.privacyHint')}</div>
              </div>
              <div className="dsh_wb_groupControl">
                <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.diag.privacyLabel')}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={privacyLevel === 'anonymous' ? 'true' : 'false'}
                    className={`dsh_wb_segBtn ${privacyLevel === 'anonymous' ? 'is-selected' : ''}`}
                    disabled={busy !== null}
                    onClick={() => {
                      setPrivacyLevel('anonymous')
                      setPreview(null)
                    }}
                  >
                    {t('set.diag.privacyAnon')}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={privacyLevel === 'enterprise-it' ? 'true' : 'false'}
                    className={`dsh_wb_segBtn ${privacyLevel === 'enterprise-it' ? 'is-selected' : ''}`}
                    disabled={busy !== null}
                    onClick={() => {
                      setPrivacyLevel('enterprise-it')
                      setPreview(null)
                    }}
                  >
                    {t('set.diag.privacyIt')}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="dsh_wb_groupHint">{t('set.diag.anonOnlyNote')}</div>
          )}

          <div className="dsh_wb_flatRow">
            <div className="dsh_wb_groupMain">
              <div id="dsh_wb_diag_probes_label" className="dsh_wb_groupLabel">{t('set.diag.probesLabel')}</div>
              <div className="dsh_wb_groupHint">{t('set.diag.probesHint')}</div>
            </div>
            <div className="dsh_wb_groupControl">
              <button
                type="button"
                role="switch"
                aria-labelledby="dsh_wb_diag_probes_label"
                aria-checked={includeProbes ? 'true' : 'false'}
                className="dsh_wb_toggle"
                disabled={busy !== null}
                onClick={() => {
                  setIncludeProbes(prev => !prev)
                  setPreview(null)
                }}
              />
            </div>
          </div>

          <div className="dsh_wb_groupRowInner">
            <div className="dsh_wb_groupMain">
              <div className="dsh_wb_groupLabel">{t('set.diag.actionsLabel')}</div>
            </div>
            <div className="dsh_wb_groupControl">
              <button
                type="button"
                className="dsh_wb_btn"
                disabled={busy !== null}
                onClick={() => { void handleCopy() }}
              >
                {t('set.diag.copyBtn')}
              </button>
              <button
                type="button"
                className="dsh_wb_btn"
                disabled={busy !== null}
                onClick={() => { void handleExport() }}
              >
                {t('set.diag.exportBtn')}
              </button>
              {diagBridge !== undefined && (
                <button
                  type="button"
                  className="dsh_wb_btn"
                  disabled={busy !== null}
                  onClick={() => { void handleTogglePreview() }}
                >
                  {preview !== null ? t('set.diag.hidePreviewBtn') : t('set.diag.previewBtn')}
                </button>
              )}
            </div>
          </div>

          {notice !== null && (
            <div className={`dsh_wb_notice ${notice.isError ? 'is-err' : ''}`} role={notice.isError ? 'alert' : 'status'}>
              {notice.text}
            </div>
          )}

          {preview !== null && (
            <div className="dsh_wb_diagPreview">
              <div className="dsh_wb_diagPreviewMeta">
                <span>
                  {t('set.diag.previewMeta', {
                    n: preview.redaction.totalRedactions,
                    level: preview.redaction.privacyLevel === 'enterprise-it'
                      ? t('set.diag.privacyIt')
                      : t('set.diag.privacyAnon'),
                  })}
                </span>
                <span>{t('set.diag.previewExcluded')}</span>
              </div>
              <pre className="dsh_wb_diagPre">{preview.summary}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
