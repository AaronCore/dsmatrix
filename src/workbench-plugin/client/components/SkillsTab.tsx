import { useMemo, useState } from 'react'
import { SearchIcon } from '../icons.tsx'
import type { CompanySkillItem, CompanySkillSubmissionItem, TranslateFn } from '../types.ts'

type SkillFilter = 'all' | 'profile' | 'everyone' | 'optional' | 'installed'

export interface SkillsTabProps {
  mode: 'file' | 'server' | 'invalid'
  skills: CompanySkillItem[]
  submissions?: CompanySkillSubmissionItem[]
  loading: boolean
  error: string | null
  t: TranslateFn
  onRefresh: () => Promise<void>
  onToggleSkill: (skill: CompanySkillItem, installed: boolean) => Promise<{ saved: boolean; synced?: boolean; error?: string }>
  onSubmitSkill?: (payload: { skillId: string; title: string; description?: string; files: Record<string, string>; note?: string }) => Promise<{ ok: boolean; error?: string }>
}

const DEFAULT_SKILL_MD = `---
name: my-skill
description: Brief description of what this skill helps with
---

# Instructions

1. Step one
2. Step two
`

export function SkillsTab({
  mode,
  skills,
  submissions = [],
  loading,
  error,
  t,
  onRefresh,
  onToggleSkill,
  onSubmitSkill,
}: SkillsTabProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<SkillFilter>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)

  const [submitOpen, setSubmitOpen] = useState(false)
  const [skillId, setSkillId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState(DEFAULT_SKILL_MD)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const hasProfileSkills = useMemo(() => skills.some(item => item.distribution === 'profile'), [skills])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return skills.filter((item) => {
      if (filter === 'profile' && item.distribution !== 'profile') return false
      if (filter === 'everyone' && item.distribution !== 'everyone') return false
      if (filter === 'optional' && item.distribution !== 'optional') return false
      if (filter === 'installed' && !item.installed) return false
      if (q !== '') {
        const hay = `${item.title} ${item.description ?? ''} ${item.id} ${(item.sourceProfiles ?? []).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [skills, query, filter])

  const handleToggle = async (skill: CompanySkillItem, nextInstalled: boolean): Promise<void> => {
    setBusyId(skill.id)
    setFeedback({ text: nextInstalled ? t('wb.skills.installing') : t('wb.skills.removing'), isError: false })
    try {
      const result = await onToggleSkill(skill, nextInstalled)
      if (!result.saved) throw new Error(result.error ?? 'Operation failed')
      const synced = result.synced === true
      const text = nextInstalled
        ? synced ? t('wb.skills.installedOk', { name: skill.title }) : t('wb.skills.installedPending', { name: skill.title })
        : synced ? t('wb.skills.removedOk', { name: skill.title }) : t('wb.skills.removedPending', { name: skill.title })
      setFeedback({ text, isError: false })
    } catch (err) {
      setFeedback({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setBusyId(null)
    }
  }

  const handleSubmit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (onSubmitSkill === undefined || submitting) return
    const trimmedId = skillId.trim()
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(trimmedId)) {
      setFeedback({ text: t('wb.skills.submitInvalidId'), isError: true })
      return
    }
    setSubmitting(true)
    setFeedback(null)
    try {
      const res = await onSubmitSkill({
        skillId: trimmedId,
        title: title.trim(),
        ...description.trim() !== '' && { description: description.trim() },
        files: { 'SKILL.md': content },
        ...note.trim() !== '' && { note: note.trim() },
      })
      if (!res.ok) throw new Error(res.error ?? 'Submit failed')
      setFeedback({ text: t('wb.skills.submitOk', { name: title.trim() || skillId.trim() }), isError: false })
      setSkillId('')
      setTitle('')
      setDescription('')
      setContent(DEFAULT_SKILL_MD)
      setNote('')
      setSubmitOpen(false)
    } catch (err) {
      setFeedback({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setSubmitting(false)
    }
  }

  const readOnly = mode !== 'server'

  return (
    <div className="dsh_wb_inner">
      {mode === 'file' && (
        <div className="dsh_wb_notice" style={{ marginBottom: 12 }}>{t('wb.skills.fileModeNote')}</div>
      )}

      <div className="dsh_wb_toolbar">
        <div className="dsh_wb_searchWrap">
          <span className="dsh_wb_searchIcon"><SearchIcon /></span>
          <input
            type="search"
            className="dsh_wb_input has-icon"
            value={query}
            placeholder={t('wb.searchPlaceholder')}
            onChange={(event) => { setQuery(event.target.value) }}
          />
        </div>
        <div className="dsh_wb_filters">
          {!readOnly && ([
            ['all', 'wb.filter.all'],
            ...hasProfileSkills ? [['profile', 'wb.filter.profile'] as const] : [],
            ['everyone', 'wb.filter.everyone'],
            ['optional', 'wb.filter.optional'],
            ['installed', 'wb.filter.installed'],
          ] as const).map(([key, labelKey]) => (
            <button
              key={key}
              type="button"
              className={`dsh_wb_tab ${filter === key ? 'is-active' : ''}`}
              onClick={() => { setFilter(key) }}
            >
              {t(labelKey)}
            </button>
          ))}
          {!readOnly && onSubmitSkill !== undefined && (
            <button
              type="button"
              className="dsh_wb_btn is-primary"
              onClick={() => { setSubmitOpen(open => !open) }}
            >
              {t('wb.skills.submitBtn')}
            </button>
          )}
          <button
            type="button"
            className="dsh_wb_btn"
            disabled={loading}
            onClick={() => { void onRefresh() }}
          >
            {t('wb.refresh')}
          </button>
        </div>
      </div>

      {error !== null && <div className="dsh_wb_notice is-err" role="alert">{error}</div>}
      {feedback !== null && (
        <div className={`dsh_wb_notice ${feedback.isError ? 'is-err' : 'is-ok'}`} role={feedback.isError ? 'alert' : 'status'}>
          {feedback.text}
        </div>
      )}

      {!readOnly && submitOpen && onSubmitSkill !== undefined && (
        <section className="dsh_wb_card" style={{ marginBottom: 14 }}>
          <div className="dsh_wb_cardHead">
            <h3 className="dsh_wb_cardTitle">{t('wb.skills.submitTitle')}</h3>
          </div>
          <p className="dsh_wb_cardDesc" style={{ marginBottom: 10 }}>{t('wb.skills.submitDesc')}</p>
          <form onSubmit={(event) => { void handleSubmit(event) }} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="dsh_wb_splitGrid">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>{t('wb.skills.submitId')}</span>
                <input
                  type="text"
                  className="dsh_wb_input"
                  value={skillId}
                  placeholder={t('wb.skills.submitIdPlaceholder')}
                  onChange={(event) => { setSkillId(event.target.value) }}
                  required
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>{t('wb.skills.submitName')}</span>
                <input
                  type="text"
                  className="dsh_wb_input"
                  value={title}
                  placeholder={t('wb.skills.submitNamePlaceholder')}
                  onChange={(event) => { setTitle(event.target.value) }}
                  required
                />
              </label>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span>{t('wb.skills.submitSummary')}</span>
              <input
                type="text"
                className="dsh_wb_input"
                value={description}
                placeholder={t('wb.skills.submitSummaryPlaceholder')}
                onChange={(event) => { setDescription(event.target.value) }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span>{t('wb.skills.submitContent')}</span>
              <textarea
                className="dsh_wb_input dsh_wb_mono"
                rows={7}
                value={content}
                onChange={(event) => { setContent(event.target.value) }}
                style={{ minHeight: 130, padding: '8px 10px', resize: 'vertical' }}
                required
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span>{t('wb.skills.submitNote')}</span>
              <input
                type="text"
                className="dsh_wb_input"
                value={note}
                placeholder={t('wb.skills.submitNotePlaceholder')}
                onChange={(event) => { setNote(event.target.value) }}
              />
            </label>
            <div className="dsh_wb_actionRow">
              <button type="button" className="dsh_wb_btn" disabled={submitting} onClick={() => { setSubmitOpen(false) }}>
                {t('wb.password.cancelBtn')}
              </button>
              <button type="submit" className="dsh_wb_btn is-primary" disabled={submitting}>
                {submitting ? t('wb.skills.submitting') : t('wb.skills.submitSend')}
              </button>
            </div>
          </form>
        </section>
      )}

      {filtered.length === 0 ? (
        <div className="dsh_wb_empty">
          {skills.length === 0 ? t('wb.skills.empty') : t('wb.skills.noMatch')}
        </div>
      ) : (
        <div className="dsh_wb_grid">
          {filtered.map((skill) => {
            const busy = busyId === skill.id
            return (
              <section key={skill.id} className="dsh_wb_card">
                <div className="dsh_wb_cardHead">
                  <h3 className="dsh_wb_cardTitle">{skill.title}</h3>
                  <span className="dsh_wb_badge">v{skill.version}</span>
                </div>
                {skill.description !== undefined && skill.description !== '' && (
                  <p className="dsh_wb_cardDesc">{skill.description}</p>
                )}
                {skill.sourceProfiles !== undefined && skill.sourceProfiles.length > 0 && (
                  <p className="dsh_wb_cardDesc" style={{ marginTop: 4 }}>
                    {t('wb.skills.fromProfile', { names: skill.sourceProfiles.join(' / ') })}
                  </p>
                )}
                <div className="dsh_wb_cardFoot">
                  {skill.distribution === 'profile' ? (
                    <span className="dsh_wb_badge is-ok">{t('wb.skills.profileBadge')}</span>
                  ) : skill.distribution === 'everyone' || readOnly ? (
                    <span className="dsh_wb_badge is-ok">{t('wb.skills.everyoneBadge')}</span>
                  ) : (
                    <>
                      {skill.installed ? (
                        <span className="dsh_wb_badge is-ok">{t('wb.skills.installedBadge')}</span>
                      ) : (
                        <span className="dsh_wb_badge">{t('wb.filter.optional')}</span>
                      )}
                      <button
                        type="button"
                        className={`dsh_wb_btn ${skill.installed ? 'is-danger' : 'is-primary'}`}
                        disabled={busy || busyId !== null}
                        onClick={() => { void handleToggle(skill, !skill.installed) }}
                      >
                        {skill.installed ? t('wb.skills.remove') : t('wb.skills.install')}
                      </button>
                    </>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {!readOnly && submissions.length > 0 && (
        <section className="dsh_wb_card" style={{ marginTop: 16 }}>
          <div className="dsh_wb_cardHead">
            <h3 className="dsh_wb_cardTitle">{t('wb.skills.mySubmissions')}</h3>
            <span className="dsh_wb_badge">{submissions.length}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {submissions.map((sub) => {
              const badgeCls = sub.status === 'approved' ? 'is-ok' : sub.status === 'rejected' ? 'is-err' : ''
              const badgeLabel = sub.status === 'approved'
                ? t('wb.skills.subApproved')
                : sub.status === 'rejected'
                  ? t('wb.skills.subRejected')
                  : t('wb.skills.subPending')
              return (
                <div
                  key={sub.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--dsw-alias-border-primary, rgba(128,128,128,0.16))',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>
                      {sub.title} <span className="dsh_wb_mono" style={{ fontSize: 11.5, opacity: 0.75 }}>({sub.skillId})</span>
                    </div>
                    {sub.reviewNote !== undefined && sub.reviewNote !== '' && (
                      <div className="dsh_wb_cardDesc">{t('wb.skills.reviewNote', { note: sub.reviewNote })}</div>
                    )}
                  </div>
                  <span className={`dsh_wb_badge ${badgeCls}`}>{badgeLabel}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
