import { releaseNotesCss } from './shared/release-notes.ts'

const STYLE_ID = 'dsh-desktop-workbench-style'

const CSS = `
.dsh_wb_page, .dsh_wb_page * {
  box-sizing: border-box;
}
.dsh_wb_page {
  --choice-text: var(--dsw-alias-label-primary, #0f1115);
  --choice-muted: var(--dsw-alias-label-secondary, #61666b);
  --choice-border: var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  --choice-surface: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  --choice-inverse: var(--dsw-alias-button-elevated-fill, #fff);
  --choice-hover: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
  --choice-check-fg: var(--dsw-alias-label-primary-foreground, #fff);
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  padding-top: var(--dsh-frame-top-clearance, 0px);
}
.dsh_wb_navIconWrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}
.dsh_wb_header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  padding: 20px 28px 14px calc(28px + var(--dsh-frame-leading-clearance, 0px));
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
}
.dsh_wb_titleWrap {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.dsh_wb_logoBox {
  width: 40px;
  height: 40px;
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.dsh_wb_title {
  margin: 0;
  font-size: 18px;
  line-height: 26px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 2px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_pillDot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
.dsh_wb_pill.is-ok { color: var(--dsw-alias-state-success-primary, #16a34a); }
.dsh_wb_pill.is-warn { color: var(--dsw-alias-state-warn-primary, #d97706); }
.dsh_wb_pill.is-err { color: var(--dsw-alias-state-error-primary, #dc2626); }
.dsh_wb_headerActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
  max-width: 100%;
}
.dsh_wb_tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 10px 28px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  overflow-x: auto;
}
.dsh_wb_tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.dsh_wb_tab:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_tab.is-active {
  background: var(--dsw-alias-bg-module-platform, rgba(38, 49, 72, .08));
  color: var(--dsw-alias-label-primary, #0f1115);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
}
.dsh_wb_tabCount {
  font-size: 11px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .08));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_tabDot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary, #d97706);
  flex: none;
}
.dsh_wb_body {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 28px 36px;
}
.dsh_wb_inner {
  max-width: 1040px;
  margin: 0 auto;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.dsh_wb_settingsInner {
  max-width: 820px;
  margin: 0 auto;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.dsh_wb_kpiGrid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.dsh_wb_kpiCard {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  gap: 6px;
  padding: 14px 16px;
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .14)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
  font: inherit;
  color: inherit;
  transition: border-color .15s ease, background-color .15s ease;
}
.dsh_wb_kpiCard.is-clickable {
  cursor: pointer;
}
.dsh_wb_kpiCard.is-clickable:hover {
  border-color: var(--dsw-alias-border-selected, rgba(77, 107, 254, .45));
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .03));
}
.dsh_wb_kpiLabel {
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_kpiVal {
  font-size: 24px;
  line-height: 30px;
  font-weight: 600;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_kpiSub {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.dsh_wb_splitGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
}
@media (max-width: 860px) {
  .dsh_wb_kpiGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dsh_wb_splitGrid { grid-template-columns: minmax(0, 1fr); }
}
.dsh_wb_chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh_wb_chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 18px;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_chip.is-warn {
  color: var(--dsw-alias-state-warn-primary, #d97706);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 10%, transparent);
}
.dsh_wb_emptyBox {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 6px;
  padding: 20px 16px;
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .04));
}
.dsh_wb_emptyIcon {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--dsw-alias-bg-layer-1, #fff);
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .1));
  color: var(--dsw-alias-label-tertiary, #81858c);
  margin-bottom: 2px;
}
.dsh_wb_actionBar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 14px 18px;
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .04));
}
.dsh_wb_actionInfo {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 220px;
}
.dsh_wb_group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh_wb_groupTitleRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dsh_wb_heroCard {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .14)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
}
.dsh_wb_heroCard.is-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 38%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 5%, var(--dsw-alias-settings-card-fill, #fff));
}
.dsh_wb_heroCard.is-err {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 40%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 5%, var(--dsw-alias-settings-card-fill, #fff));
}
.dsh_wb_heroHead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}
.dsh_wb_heroText {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 220px;
}
.dsh_wb_heroTitle {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_capPills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh_wb_capPill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-tertiary, #81858c);
}
.dsh_wb_capPill.is-ok {
  color: var(--dsw-alias-state-success-primary, #16a34a);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 10%, transparent);
}
.dsh_wb_confirmRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 18px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 6%, transparent);
  border-top: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 24%, transparent);
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_notice.is-warn {
  color: var(--dsw-alias-state-warn-primary, #b45309);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 9%, transparent);
}
.dsh_wb_groupTitle {
  margin: 0 2px;
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_groupCard {
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .14)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
  overflow: hidden;
}
.dsh_wb_groupRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 14px 18px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .08));
}
.dsh_wb_groupRow:last-child {
  border-bottom: 0;
}
.dsh_wb_groupRow.is-col {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
.dsh_wb_groupMain {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 220px;
}
.dsh_wb_groupLabel {
  font-size: 13.5px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_groupHint {
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
  overflow-wrap: anywhere;
}
.dsh_wb_groupControl {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
${releaseNotesCss('.dsh_wb_updateNotes', {
  text: 'var(--dsw-alias-label-secondary, #61666b)',
  strong: 'var(--dsw-alias-label-primary, #0f1115)',
  border: 'var(--dsw-alias-border-l2, rgba(0, 0, 0, .08))',
  surface: 'var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08))',
})}
.dsh_wb_updateNotesTitle {
  margin: 0 0 8px;
}
.dsh_wb_updateNotes {
  max-height: 300px;
  margin: 0;
  padding: 2px 8px 3px 2px;
  overflow-wrap: anywhere;
  scrollbar-gutter: stable;
}
.dsh_wb_updateNotes:focus-visible {
  outline-offset: -2px;
}
.dsh_wb_toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.dsh_wb_filters {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.dsh_wb_searchWrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 220px;
  flex: 1;
  max-width: 340px;
}
.dsh_wb_searchIcon {
  position: absolute;
  left: 10px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  pointer-events: none;
  display: inline-flex;
}
.dsh_wb_input {
  width: 100%;
  height: 34px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-md, 10px);
  border: 0.5px solid var(--dsw-alias-border-l4, rgba(0, 0, 0, .16));
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  font-size: 13px;
  outline: none;
}
.dsh_wb_input.has-icon { padding-left: 32px; }
.dsh_wb_input:focus { border-color: var(--dsw-alias-brand-primary, #4d6bfe); }
.dsh_wb_grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
}
.dsh_wb_overviewGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 14px;
}
.dsh_wb_card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .14)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
}
.dsh_wb_cardHead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.dsh_wb_cardTitle {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_cardDesc {
  margin: 0;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
  overflow-wrap: anywhere;
}
.dsh_wb_cardFoot {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
}
.dsh_wb_badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  line-height: 17px;
  font-weight: 500;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_badge.is-ok {
  color: var(--dsw-alias-state-success-primary, #16a34a);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 10%, transparent);
}
.dsh_wb_badge.is-warn {
  color: var(--dsw-alias-state-warn-primary, #d97706);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 10%, transparent);
}
.dsh_wb_badge.is-err {
  color: var(--dsw-alias-state-error-primary, #dc2626);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 10%, transparent);
}
.dsh_wb_btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-sm, 8px);
  border: 0;
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3, rgba(0, 0, 0, .14));
  background: transparent;
  color: var(--dsw-alias-label-primary, #0f1115);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.dsh_wb_btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
}
.dsh_wb_btn:disabled { opacity: .45; cursor: not-allowed; }
.dsh_wb_btn.is-primary {
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #0f1115));
  color: var(--dsw-alias-label-primary-foreground, #fff);
  box-shadow: none;
}
.dsh_wb_btn.is-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, #383b42);
}
.dsh_wb_btn.is-danger {
  color: var(--dsw-alias-state-error-primary, #dc2626);
  box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 35%, transparent);
}
.dsh_wb_btn.is-danger:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(220, 38, 38, .06));
}
.dsh_wb_facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0;
  font-size: 13px;
  line-height: 20px;
}
.dsh_wb_facts dt { color: var(--dsw-alias-label-tertiary, #81858c); }
.dsh_wb_facts dd {
  margin: 0;
  color: var(--dsw-alias-label-primary, #0f1115);
  overflow-wrap: anywhere;
}
.dsh_wb_progressTrack {
  position: relative;
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .09));
  overflow: hidden;
}
.dsh_wb_progressFill {
  height: 100%;
  border-radius: inherit;
  background: var(--dsw-alias-brand-primary, #4d6bfe);
  transition: width .2s ease;
}
.dsh_wb_progressTrack.is-indeterminate .dsh_wb_progressFill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 30% !important;
  animation: dsh-wb-progress-slide 1.2s ease-in-out infinite;
}
@keyframes dsh-wb-progress-slide {
  from { transform: translateX(-100%); }
  to { transform: translateX(340%); }
}
@media (prefers-reduced-motion: reduce) {
  .dsh_wb_progressTrack.is-indeterminate .dsh_wb_progressFill {
    animation: none;
    width: 100% !important;
    opacity: .35;
  }
}
.dsh_wb_progressFill.is-warn { background: var(--dsw-alias-state-warn-primary, #d97706); }
.dsh_wb_progressFill.is-err { background: var(--dsw-alias-state-error-primary, #dc2626); }
.dsh_wb_notice {
  padding: 10px 14px;
  border-radius: var(--dsw-radius-md, 10px);
  font-size: 13px;
  line-height: 19px;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_notice.is-err {
  color: var(--dsw-alias-state-error-primary, #dc2626);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 8%, transparent);
}
.dsh_wb_notice.is-ok {
  color: var(--dsw-alias-state-success-primary, #16a34a);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 8%, transparent);
}
.dsh_wb_empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px dashed var(--dsw-alias-border-l3, rgba(0, 0, 0, .14));
}
.dsh_wb_settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 16px;
}
.dsh_wb_row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh_wb_mono {
  font-family: var(--ds-font-family-code, ui-monospace, monospace);
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  overflow-wrap: anywhere;
}
.dsh_wb_toggle {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-switch-track-off, var(--dsw-alias-border-l3, rgba(0, 0, 0, .14)));
  cursor: pointer;
  transition: background .12s ease;
}
.dsh_wb_toggle[aria-checked="true"] {
  background: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_toggle:disabled {
  opacity: .45;
  cursor: not-allowed;
}
.dsh_wb_toggle::before {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-switch-thumb, #fff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .2);
  transition: transform .12s ease;
}
.dsh_wb_toggle[aria-checked="true"]::before {
  transform: translateX(16px);
  background: var(--dsw-alias-label-primary-foreground, #fff);
}
/* DSH SegmentedControl & monochrome Checkbox styling matching src/main/choice-controls.ts */
.dsh_wb_seg {
  display: inline-flex;
  max-width: 100%;
  gap: 2px;
  padding: 4px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--choice-surface);
  border: 0;
}
.dsh_wb_segBtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  min-height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--choice-muted);
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: none;
  transition: background .1s ease, color .1s ease;
}
@media (hover: hover) {
  .dsh_wb_segBtn:hover:not(:disabled) {
    background: transparent;
    color: var(--choice-text);
  }
}
.dsh_wb_segBtn.is-selected {
  background: var(--choice-inverse);
  color: var(--choice-text);
  font-weight: 500;
  box-shadow: 0 0 0 0.5px var(--choice-border), 0 1px 2px rgba(0, 0, 0, .06);
}
@media (hover: hover) {
  .dsh_wb_segBtn.is-selected:hover:not(:disabled) {
    background: var(--choice-inverse);
    color: var(--choice-text);
  }
}
.dsh_wb_segBtn:disabled {
  opacity: .4;
  cursor: not-allowed;
}
.dsh_wb_segBtn:focus-visible,
.dsh_wb_check:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 2px;
}
.dsh_wb_checks {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 8px;
}
.dsh_wb_check {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  padding: 4px 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--choice-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  cursor: pointer;
  box-shadow: none;
}
@media (hover: hover) {
  .dsh_wb_check:hover:not(:disabled) {
    background: var(--choice-hover);
  }
}
.dsh_wb_check::before {
  content: "";
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  border: 0.5px solid var(--choice-border);
  border-radius: var(--dsw-radius-xs, 4px);
  background: transparent;
}
.dsh_wb_check.is-selected::before {
  background: var(--choice-text);
  border-color: var(--choice-text);
}
.dsh_wb_check.is-selected::after {
  content: "";
  position: absolute;
  left: 14px;
  top: 50%;
  width: 4px;
  height: 8px;
  border: solid var(--choice-check-fg);
  border-width: 0 1.5px 1.5px 0;
  transform: translateY(-65%) rotate(45deg);
}
.dsh_wb_check:disabled {
  opacity: .4;
  cursor: not-allowed;
}
.dsh_wb_cardSection {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
}
.dsh_wb_connStatus {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary, #61666b);
  overflow-wrap: anywhere;
}
.dsh_wb_caption {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  overflow-wrap: anywhere;
}
.dsh_wb_caption.is-err {
  color: var(--dsw-alias-state-error-primary, #dc2626);
}
.dsh_wb_actionRow {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.dsh_wb_sectionDivider {
  width: 100%;
  margin: 20px 0 16px;
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .08));
}
.dsh_wb_subhead {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_fieldRow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 520px;
  margin-top: 10px;
}
.dsh_wb_fieldRow .dsh_wb_input {
  flex: 1;
  min-width: 0;
  height: 34px;
  border-radius: var(--dsw-radius-md, 12px);
  font-size: 14px;
}
.dsh_wb_fieldRow .dsh_wb_btn {
  height: 34px;
  padding: 0 14px;
  border-radius: var(--dsw-radius-md, 12px);
  font-size: 13.5px;
}
.dsh_wb_flatRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  flex-wrap: wrap;
}
.dsh_wb_tag {
  display: inline-flex;
  align-items: center;
  margin-left: 8px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-secondary, #61666b);
  font-size: 11px;
  line-height: 17px;
  font-weight: 500;
}
.dsh_wb_toastStack {
  position: fixed;
  top: var(--dsh-frame-overlay-top, calc(16px + var(--dsh-frame-top-clearance, 0px)));
  right: 16px;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(390px, calc(100vw - 32px));
  pointer-events: none;
}
.dsh_wb_toast {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  border: 1px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  box-shadow: var(--dsw-elevation-prominent, 0 10px 30px rgba(15, 17, 21, .10), 0 2px 8px rgba(15, 17, 21, .05));
  animation: dsh-wb-toast-in .18s cubic-bezier(.2, .8, .2, 1);
}
.dsh_wb_toast.is-err {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 30%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toast.is-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 32%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toast.is-info {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 30%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toast.is-ok {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 32%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toastIcon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_toast.is-err .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 10%, transparent);
  color: var(--dsw-alias-state-error-primary, #dc2626);
}
.dsh_wb_toast.is-warn .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d97706) 11%, transparent);
  color: var(--dsw-alias-state-warn-primary, #d97706);
}
.dsh_wb_toast.is-info .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 11%, transparent);
  color: var(--dsw-alias-brand-primary, #4d6bfe);
}
.dsh_wb_toast.is-ok .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #16a34a) 11%, transparent);
  color: var(--dsw-alias-state-success-primary, #16a34a);
}
.dsh_wb_toastBody {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh_wb_toastTitle {
  font-size: 13.5px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_toastDesc {
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
  overflow-wrap: anywhere;
}
.dsh_wb_toastProgress {
  margin-top: 4px;
}
.dsh_wb_toastActions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}
.dsh_wb_toastClose {
  width: 24px;
  height: 24px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: -2px -4px 0 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #81858c);
  cursor: pointer;
  transition: background .12s ease, color .12s ease;
}
.dsh_wb_toastClose:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
  color: var(--dsw-alias-label-primary, #0f1115);
}
@keyframes dsh-wb-toast-in {
  from { opacity: 0; transform: translateY(-8px) scale(.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@media (prefers-reduced-motion: reduce) {
  .dsh_wb_toast { animation: none; }
}
.dsh_wb_brandMark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  overflow: hidden;
  border-radius: 6px;
}
.dsh_wb_brandMarkImg {
  display: block;
  flex: none;
  border-radius: 6px;
  object-fit: cover;
}
.dsh_wb_brandMarkBadge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: var(--dsw-alias-brand-primary, #4d6bfe);
  color: #fff;
  font-weight: 700;
  line-height: 1;
}
.dsh_wb_brandName {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary, #0f1115);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh_wb_modalBackdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(10, 12, 18, 0.48);
  backdrop-filter: blur(4px);
}
.dsh_wb_modalCard {
  width: 100%;
  max-width: 440px;
  border-radius: var(--dsw-radius-xl, 16px);
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .14));
  background: var(--dsw-alias-bg-layer-2, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  padding: 22px 24px 20px;
  box-shadow: 0 22px 48px rgba(0, 0, 0, 0.24);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh_wb_modalEyebrow {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_modalCard.is-danger .dsh_wb_modalEyebrow {
  color: var(--dsw-alias-state-error-primary, #dc2626);
}
.dsh_wb_modalCard.is-warning .dsh_wb_modalEyebrow {
  color: var(--dsw-alias-state-warn-primary, #d97706);
}
.dsh_wb_modalTitle {
  margin: 0;
  font-size: 17px;
  line-height: 24px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_modalBadge {
  align-self: flex-start;
  max-width: 100%;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-module-platform, rgba(127, 127, 127, .08));
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
  word-break: break-all;
}
.dsh_wb_modalDetail {
  margin: 2px 0 4px;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary, #61666b);
  white-space: pre-wrap;
}
.dsh_wb_modalActions {
  margin-top: 8px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
`

export function adoptStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (el === null) {
    el = document.createElement('style')
    el.id = STYLE_ID
    document.head.appendChild(el)
  }
  el.textContent = CSS
  return () => {
    document.getElementById(STYLE_ID)?.remove()
  }
}
