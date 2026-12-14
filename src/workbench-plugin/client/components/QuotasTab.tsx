import { formatQuotaRuleLine } from '../shared/quota-format.ts'
import type { CompanyQuotaItem, TranslateFn } from '../types.ts'

export interface QuotasTabProps {
  quotas: CompanyQuotaItem[]
  timeZone: string
  loading: boolean
  error: string | null
  chinese: boolean
  t: TranslateFn
  onRefresh: () => Promise<void>
}

function quotaRatio(q: CompanyQuotaItem): number {
  if (q.amount <= 0) return q.spent ? 100 : 0
  return Math.min(100, Math.round((q.used / q.amount) * 100))
}

export function QuotasTab({
  quotas,
  timeZone,
  loading,
  error,
  chinese,
  t,
  onRefresh,
}: QuotasTabProps) {
  const llmQuotas = quotas.filter(q => q.targetType === 'llm')
  const mcpQuotas = quotas.filter(q => q.targetType === 'mcp')

  const renderGroup = (label: string, items: CompanyQuotaItem[]) => {
    if (items.length === 0) return null
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' }}>{label}</h3>
        <div className="dsh_wb_grid">
          {items.map((q) => {
            const pct = quotaRatio(q)
            const line = formatQuotaRuleLine(q, timeZone, !chinese)
            const fillTone = q.spent || pct >= 100 ? 'is-err' : pct >= 80 ? 'is-warn' : ''
            return (
              <section key={q.id} className="dsh_wb_card">
                <div className="dsh_wb_cardHead">
                  <h4 className="dsh_wb_cardTitle" style={{ margin: 0 }}>{line.title}</h4>
                  {q.spent && <span className="dsh_wb_badge is-err">{t('wb.quotas.exhausted')}</span>}
                </div>
                <div className="dsh_wb_progressTrack">
                  <div className={`dsh_wb_progressFill ${fillTone}`} style={{ width: `${String(pct)}%` }} />
                </div>
                <p className="dsh_wb_cardDesc">{line.detail}</p>
                <div className="dsh_wb_cardFoot">
                  <span className="dsh_wb_badge">
                    {q.action === 'fallback' && q.fallbackModel !== null
                      ? t('wb.quotas.fallback', { model: q.fallbackModel })
                      : t('wb.quotas.block')}
                  </span>
                  <span className="dsh_wb_badge">{pct}%</span>
                </div>
              </section>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="dsh_wb_inner">
      <div className="dsh_wb_toolbar">
        <div />
        <button
          type="button"
          className="dsh_wb_btn"
          disabled={loading}
          onClick={() => { void onRefresh() }}
        >
          {t('wb.refresh')}
        </button>
      </div>
      {error !== null && <div className="dsh_wb_notice is-err" role="alert">{error}</div>}
      {quotas.length === 0 ? (
        <div className="dsh_wb_empty">{t('wb.quotas.empty')}</div>
      ) : (
        <>
          {renderGroup(t('wb.quotas.llmGroup'), llmQuotas)}
          {renderGroup(t('wb.quotas.mcpGroup'), mcpQuotas)}
        </>
      )}
    </div>
  )
}
