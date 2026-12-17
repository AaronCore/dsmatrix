import { releaseNotesCss } from './shared/release-notes.ts'

const STYLE_ID = 'dsmatrix-workbench-style'

const CSS = `
.dsh_wb_page, .dsh_wb_page * {
  box-sizing: border-box;
}
.dsh_wb_page {
  --wb-page-inset: clamp(24px, 4vw, 48px);
  --choice-text: var(--dsw-alias-label-primary, #0f1115);
  --choice-muted: var(--dsw-alias-label-secondary, #61666b);
  --choice-border: var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  --choice-surface: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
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
  background: var(--dsw-alias-bg-base, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
}
@media (max-width: 767px) {
  .dsh_wb_page {
    --wb-page-inset: 20px;
  }
}
.dsh_wb_scroll {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
}
.dsh_wb_container {
  width: 100%;
  max-width: calc(960px + 2 * var(--wb-page-inset));
  margin: 0 auto;
  padding: 0 var(--wb-page-inset) 48px;
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
.dsh_wb_navIconWrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}
.dsh_wb_header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  padding: 28px 0 0;
}
[data-platform='darwin'] .dsh_wb_header {
  padding-top: calc(28px + var(--dsh-frame-top-clearance, 0px));
}
.dsh_wb_heading {
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh_wb_title {
  margin: 0;
  font-size: 20px;
  line-height: 28px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_metaSep {
  color: var(--dsw-alias-label-caption, #adb2b8);
}
.dsh_wb_pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  corner-shape: round;
  font-size: 11px;
  line-height: 17px;
  font-weight: 500;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_pillDot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  background: currentColor;
}
.dsh_wb_pill.is-ok {
  color: var(--dsw-alias-state-success-primary, #22c55e);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 10%, transparent);
}
.dsh_wb_pill.is-warn {
  color: var(--dsw-alias-state-warn-primary, #f59e0b);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 12%, transparent);
}
.dsh_wb_pill.is-err {
  color: var(--dsw-alias-state-error-primary, #ec1313);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 10%, transparent);
}
.dsh_wb_headerActions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
  max-width: 100%;
}
.dsh_wb_tabsRow {
  display: flex;
  align-items: center;
  margin-top: 16px;
  min-width: 0;
  max-width: 100%;
}
.dsh_wb_tabs {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  gap: 0;
  padding: 2px;
  border-radius: calc(var(--dsw-radius-md, 12px) + 2px);
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  overflow-x: auto;
  scrollbar-width: none;
}
.dsh_wb_tabs::-webkit-scrollbar {
  display: none;
}
.dsh_wb_tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--dsw-radius-md, 12px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-family: inherit;
  font-size: 14px;
  line-height: 20px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease), background var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease);
}
@media (hover: hover) {
  .dsh_wb_tab:hover:not(:disabled) {
    background: transparent;
    color: var(--dsw-alias-label-primary, #0f1115);
  }
}
.dsh_wb_tab.is-active {
  background: var(--dsw-alias-bg-layer-3, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  font-weight: 500;
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
}
.dsh_wb_tab:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: -2px;
}
.dsh_wb_tabCount {
  font-size: 11px;
  line-height: 17px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  padding: 0 6px;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .08));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_tabDot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-state-warn-primary, #f59e0b);
  flex: none;
}
.dsh_wb_filterPill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  corner-shape: round;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #61666b);
  font-family: inherit;
  font-size: 12px;
  line-height: 18px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease), color var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}
@media (hover: hover) {
  .dsh_wb_filterPill:hover:not(:disabled):not(.is-active) {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
    color: var(--dsw-alias-label-primary, #0f1115);
  }
}
.dsh_wb_filterPill.is-active {
  color: var(--dsw-alias-label-primary, #0f1115);
  font-weight: 500;
  background: var(--dsw-alias-button-ghost-active-fill, var(--dsw-alias-bg-module-platform, rgb(245, 246, 247)));
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-button-ghost-active-border, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_filterPill:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 2px;
}
.dsh_wb_content {
  margin-top: 32px;
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
  min-width: 0;
}
.dsh_wb_inner {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.dsh_wb_settingsInner {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 32px;
}
.dsh_wb_kpiGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
}
.dsh_wb_kpiCard {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  gap: 6px;
  padding: 16px;
  border-radius: var(--dsw-radius-xl, 20px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .16)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
  font: inherit;
  color: inherit;
  transition: border-color var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease), background-color var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}
.dsh_wb_kpiCard.is-clickable {
  cursor: pointer;
}
@media (hover: hover) {
  .dsh_wb_kpiCard.is-clickable:hover {
    border-color: var(--dsw-alias-border-selected, rgb(173, 178, 184));
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
  }
}
.dsh_wb_kpiCard.is-clickable:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 2px;
}
.dsh_wb_kpiLabel {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_kpiVal {
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_kpiSub {
  font-size: 12px;
  line-height: 18px;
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
  padding: 2px 8px;
  border-radius: var(--dsw-radius-sm, 8px);
  font-size: 12px;
  line-height: 18px;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_chip.is-warn {
  color: var(--dsw-alias-state-warn-primary, #f59e0b);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 12%, transparent);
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
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
}
.dsh_wb_emptyIcon {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  corner-shape: round;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--dsw-alias-bg-layer-1, #fff);
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  color: var(--dsw-alias-label-tertiary, #81858c);
  margin-bottom: 2px;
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
  padding: 16px 20px;
  border-radius: var(--dsw-radius-xl, 20px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .16)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
}
.dsh_wb_heroCard.is-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 38%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 5%, var(--dsw-alias-settings-card-fill, #fff));
}
.dsh_wb_heroCard.is-err {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 40%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 5%, var(--dsw-alias-settings-card-fill, #fff));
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
  font-size: 16px;
  line-height: 24px;
  font-weight: 500;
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
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  corner-shape: round;
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  color: var(--dsw-alias-label-tertiary, #81858c);
}
.dsh_wb_capPill.is-ok {
  color: var(--dsw-alias-state-success-primary, #22c55e);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 10%, transparent);
}
.dsh_wb_confirmRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 20px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 6%, transparent);
  border-top: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 24%, transparent);
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_groupTitle {
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_groupCard {
  border-radius: var(--dsw-radius-xl, 20px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .16)));
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, #fff));
  overflow: hidden;
}
.dsh_wb_groupRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 16px 20px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
}
.dsh_wb_groupRow:last-child {
  border-bottom: 0;
}
.dsh_wb_groupRow.is-col {
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
}
.dsh_wb_groupRowInner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  width: 100%;
}
.dsh_wb_groupMain {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 220px;
}
.dsh_wb_groupLabel {
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_groupHint {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary, #81858c);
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
  border: 'var(--dsw-alias-border-l2, rgba(0, 0, 0, .1))',
  surface: 'var(--dsw-alias-bg-module-platform, rgb(245, 246, 247))',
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
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--dsw-alias-border-l4, rgba(0, 0, 0, .16));
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
  outline: none;
  transition: border-color var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}
.dsh_wb_input.has-icon {
  padding-left: 32px;
}
.dsh_wb_input::placeholder {
  color: var(--dsw-alias-label-tertiary, #81858c);
}
.dsh_wb_input:focus {
  border-color: var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
}
.dsh_wb_textarea {
  height: auto;
  min-height: 130px;
  padding: 8px 12px;
  resize: vertical;
  font-family: var(--ds-font-family-code, ui-monospace, monospace);
  font-size: 12px;
  line-height: 18px;
}
@media (pointer: coarse) {
  .dsh_wb_input {
    font-size: 16px;
  }
}
.dsh_wb_grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
}
.dsh_wb_card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 20px;
  border-radius: var(--dsw-radius-xl, 20px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, rgba(0, 0, 0, .16)));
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
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_cardDesc {
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-tertiary, #81858c);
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
  padding: 1px 8px;
  border-radius: 999px;
  corner-shape: round;
  font-size: 11px;
  line-height: 17px;
  font-weight: 500;
  white-space: nowrap;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_badge.is-ok {
  color: var(--dsw-alias-state-success-primary, #22c55e);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 10%, transparent);
}
.dsh_wb_badge.is-warn {
  color: var(--dsw-alias-state-warn-primary, #f59e0b);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 12%, transparent);
}
.dsh_wb_badge.is-err {
  color: var(--dsw-alias-state-error-primary, #ec1313);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 10%, transparent);
}
.dsh_wb_btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0;
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  background: transparent;
  color: var(--dsw-alias-label-primary, #0f1115);
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease), opacity var(--ds-transition-duration-fast, 0.1s) var(--ds-ease-in-out, ease);
}
@media (hover: hover) {
  .dsh_wb_btn:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
  }
}
.dsh_wb_btn:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active, rgba(38, 49, 72, .1));
}
.dsh_wb_btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dsh_wb_btn:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 2px;
}
.dsh_wb_btn.is-primary {
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #0f1115));
  color: var(--dsw-alias-label-primary-foreground, #fff);
  font-weight: 500;
  box-shadow: none;
}
@media (hover: hover) {
  .dsh_wb_btn.is-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover, rgb(67, 69, 74));
  }
}
.dsh_wb_btn.is-primary:active:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, rgb(67, 69, 74));
  opacity: 0.9;
}
.dsh_wb_btn.is-danger {
  color: var(--dsw-alias-state-error-primary, #ec1313);
  box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 30%, transparent);
}
@media (hover: hover) {
  .dsh_wb_btn.is-danger:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-danger, rgba(236, 19, 19, .05));
  }
}
.dsh_wb_facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0;
  font-size: 13px;
  line-height: 20px;
}
.dsh_wb_facts dt {
  color: var(--dsw-alias-label-tertiary, #81858c);
}
.dsh_wb_facts dd {
  margin: 0;
  color: var(--dsw-alias-label-primary, #0f1115);
  overflow-wrap: anywhere;
}
.dsh_wb_details {
  margin-top: 8px;
  padding-top: 12px;
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
}
.dsh_wb_detailsSummary {
  cursor: pointer;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_detailsSummary:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 2px;
  border-radius: var(--dsw-radius-xs, 4px);
}
.dsh_wb_details .dsh_wb_facts {
  margin-top: 10px;
}
.dsh_wb_subList {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh_wb_subRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
}
.dsh_wb_subRowMain {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh_wb_subRowTitle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_quotaList {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dsh_wb_quotaItem {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh_wb_quotaTitle {
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_quotaPct {
  font-size: 12px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary, #81858c);
}
.dsh_wb_formStack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh_wb_fieldCol {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_progressTrack {
  position: relative;
  width: 100%;
  height: 6px;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  overflow: hidden;
}
.dsh_wb_progressFill {
  height: 100%;
  border-radius: inherit;
  corner-shape: round;
  background: var(--dsw-alias-brand-primary, #0f1115);
  transition: width var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease);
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
.dsh_wb_progressFill.is-warn { background: var(--dsw-alias-state-warn-primary, #f59e0b); }
.dsh_wb_progressFill.is-err { background: var(--dsw-alias-state-error-primary, #ec1313); }
.dsh_wb_notice {
  padding: 12px 14px;
  border-radius: var(--dsw-radius-lg, 16px);
  font-size: 13px;
  line-height: 20px;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_notice.is-err {
  color: var(--dsw-alias-state-error-primary, #ec1313);
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 18%, transparent);
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(236, 19, 19, .05));
}
.dsh_wb_notice.is-warn {
  color: var(--dsw-alias-state-warn-label, #dd8629);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 10%, transparent);
}
.dsh_wb_notice.is-ok {
  color: var(--dsw-alias-state-success-primary, #22c55e);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 10%, transparent);
}
.dsh_wb_notice.is-compact {
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md, 12px);
  font-size: 12px;
  line-height: 18px;
}
.dsh_wb_restartNotice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.dsh_wb_empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-tertiary, #81858c);
  border-radius: var(--dsw-radius-xl, 20px);
  border: 0.5px dashed var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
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
  line-height: 18px;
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
  corner-shape: round;
  background: var(--dsw-alias-switch-track-off, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
  cursor: pointer;
  transition: background 120ms ease;
}
.dsh_wb_toggle[aria-checked="true"] {
  background: var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary, #0f1115));
}
.dsh_wb_toggle:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dsh_wb_toggle:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 2px;
}
.dsh_wb_toggle::before {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-switch-thumb, #fff);
  transition: transform 120ms ease;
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
  transition: background var(--ds-transition-duration-fast, 0.1s) ease, color var(--ds-transition-duration-fast, 0.1s) ease;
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
  opacity: 0.4;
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
  opacity: 0.4;
  cursor: not-allowed;
}
.dsh_wb_cardSection {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
}
.dsh_wb_connStatus {
  margin: 0;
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
  color: var(--dsw-alias-state-error-primary, #ec1313);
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
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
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
  font-size: 13px;
  line-height: 20px;
}
.dsh_wb_fieldRow .dsh_wb_btn {
  height: 34px;
  padding: 0 14px;
  border-radius: var(--dsw-radius-md, 12px);
}
@media (pointer: coarse) {
  .dsh_wb_fieldRow .dsh_wb_input {
    font-size: 16px;
  }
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
  padding: 1px 8px;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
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
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l3, rgba(0, 0, 0, .12));
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-bg-layer-2, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  box-shadow: var(--dsw-elevation-prominent, 0 0 0 0.5px var(--dsw-elevation-stroke-color), 0 3px 8px 0 rgba(0, 0, 0, .04), 0 0 20px 0 rgba(0, 0, 0, .05));
  animation: dsh-wb-toast-in var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease);
}
.dsh_wb_toast.is-err {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 30%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toast.is-warn {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 32%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toast.is-info {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, rgb(65, 118, 230)) 30%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toast.is-ok {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 32%, var(--dsw-alias-border-l3, rgba(0, 0, 0, .12)));
}
.dsh_wb_toastIcon {
  width: 28px;
  height: 28px;
  border-radius: var(--dsw-radius-sm, 8px);
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_toast.is-err .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 10%, transparent);
  color: var(--dsw-alias-state-error-primary, #ec1313);
}
.dsh_wb_toast.is-warn .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #f59e0b) 12%, transparent);
  color: var(--dsw-alias-state-warn-primary, #f59e0b);
}
.dsh_wb_toast.is-info .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, rgb(65, 118, 230)) 10%, transparent);
  color: var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
}
.dsh_wb_toast.is-ok .dsh_wb_toastIcon {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22c55e) 10%, transparent);
  color: var(--dsw-alias-state-success-primary, #22c55e);
}
.dsh_wb_toastBody {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh_wb_toastTitle {
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_toastDesc {
  font-size: 13px;
  line-height: 20px;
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
  width: 28px;
  height: 28px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: -2px -6px 0 0;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-caption, #adb2b8);
  cursor: pointer;
  transition: background var(--ds-transition-duration-fast, 0.1s) ease, color var(--ds-transition-duration-fast, 0.1s) ease;
}
@media (hover: hover) {
  .dsh_wb_toastClose:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, .06));
    color: var(--dsw-alias-label-secondary, #61666b);
  }
}
.dsh_wb_toastClose:active {
  background: var(--dsw-alias-interactive-bg-active, rgba(38, 49, 72, .1));
}
.dsh_wb_toastClose:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, rgb(65, 118, 230));
  outline-offset: 1px;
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
  border-radius: var(--dsw-radius-xs, 4px);
}
.dsh_wb_brandMarkImg {
  display: block;
  flex: none;
  border-radius: var(--dsw-radius-xs, 4px);
  object-fit: cover;
}
.dsh_wb_brandMarkBadge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--dsw-radius-xs, 4px);
  background: var(--dsw-alias-brand-primary, #0f1115);
  color: var(--dsw-alias-label-primary-foreground, #fff);
  font-weight: 500;
  line-height: 1;
}
.dsh_wb_brandName {
  font-size: 14px;
  font-weight: 500;
  letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary, #0f1115);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh_wb_modalBackdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
  background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.24));
}
.dsh_wb_modalCard {
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  width: min(400px, 100%);
  border-radius: var(--dsw-radius-panel, 28px);
  border: 0;
  background: var(--dsw-alias-bg-layer-2, #fff);
  color: var(--dsw-alias-label-primary, #0f1115);
  padding: 22px 24px 24px;
  box-shadow: var(--dsw-elevation-prominent, 0 0 0 0.5px var(--dsw-alias-border-l4, rgba(0, 0, 0, .16)), 0 3px 8px 0 rgba(0, 0, 0, .04), 0 0 20px 0 rgba(0, 0, 0, .05));
  display: flex;
  flex-direction: column;
  gap: 12px;
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
.dsh_wb_modalEyebrow {
  font-size: 11px;
  line-height: 17px;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary, #61666b);
}
.dsh_wb_modalCard.is-danger .dsh_wb_modalEyebrow {
  color: var(--dsw-alias-state-error-primary, #ec1313);
}
.dsh_wb_modalCard.is-warning .dsh_wb_modalEyebrow {
  color: var(--dsw-alias-state-warn-label, #dd8629);
}
.dsh_wb_modalTitle {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #0f1115);
}
.dsh_wb_modalBadge {
  align-self: flex-start;
  max-width: 100%;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-module-platform, rgb(245, 246, 247));
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #61666b);
  word-break: break-all;
}
.dsh_wb_modalDetail {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-secondary, #61666b);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh_wb_legacySources {
  display: grid;
  gap: 8px;
  max-height: 40vh;
  overflow-y: auto;
}
.dsh_wb_legacySources label {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-settings-card-fill, #8881);
  cursor: pointer;
  overflow-wrap: anywhere;
}
.dsh_wb_legacySources label:has(input:checked) {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-selected, #4673da);
}
.dsh_wb_legacySources .dsh_wb_mono {
  display: block;
  margin-top: 4px;
  white-space: normal;
}
.dsh_wb_modalActions {
  margin-top: 8px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.dsh_wb_modalActions .dsh_wb_btn {
  height: 36px;
  padding: 0 14px;
  font-size: 14px;
  line-height: 22px;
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
