/**
 * The plugin's stylesheet. Colors and surfaces use only DSH theme tokens, and
 * the style element is owned by the plugin's effect, so unloading removes it
 * (R01.25).
 */
const STYLE_ID = 'dsh-openers-styles'

const STYLES = `
.dsh-openers-settings{display:flex;flex-direction:column;gap:28px;padding:4px 0 16px}
.dsh-openers-description{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6}
.dsh-openers-block{display:flex;flex-direction:column;gap:8px}
.dsh-openers-block-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.dsh-openers-heading{margin:0;color:var(--dsw-alias-label-primary);font-size:14px;font-weight:600;line-height:22px}
.dsh-openers-hint{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.6}
.dsh-openers-muted{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px}
.dsh-openers-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:12px}
.dsh-openers-notice{margin:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-left:2px solid var(--dsw-alias-state-warn-label);border-radius:8px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.dsh-openers-issues{margin:0;padding-left:16px;color:var(--dsw-alias-label-secondary);font-family:var(--ds-font-family-code);font-size:11px;line-height:18px;overflow-wrap:anywhere}
.dsh-openers-empty{padding:16px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;color:var(--dsw-alias-label-tertiary);font-size:13px}
.dsh-openers-empty p{margin:0}
.dsh-openers-openers{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.dsh-openers-opener{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-openers-opener:last-child{border-bottom:0}
.dsh-openers-opener-icon{box-sizing:border-box;display:flex;flex:0 0 32px;align-items:center;justify-content:center;width:32px;height:32px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary)}
.dsh-openers-opener-info{display:flex;flex:1;flex-direction:column;gap:1px;min-width:0}
.dsh-openers-opener-actions{display:flex;flex:0 0 auto;flex-wrap:nowrap;align-items:center;justify-content:flex-end;gap:6px}
.dsh-openers-switch{appearance:none;position:relative;display:inline-flex;flex:0 0 auto;align-items:center;width:30px;height:16px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-module-platform);cursor:pointer}
.dsh-openers-switch::after{content:'';width:10px;height:10px;margin-left:2px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transition:margin .15s ease}
.dsh-openers-switch:hover:not(:disabled){border-color:var(--dsw-alias-border-selected)}
.dsh-openers-switch[aria-checked='true']{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill)}
.dsh-openers-switch[aria-checked='true']::after{margin-left:16px;background:var(--dsw-alias-label-primary-inverted)}
.dsh-openers-switch:disabled{opacity:.5;cursor:default}
.dsh-openers-opener-name{overflow:hidden;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px;text-overflow:ellipsis;white-space:nowrap}
.dsh-openers-opener-exe{overflow:hidden;color:var(--dsw-alias-label-tertiary);font-family:var(--ds-font-family-code);font-size:11px;line-height:16px;text-overflow:ellipsis;white-space:nowrap}
.dsh-openers-warn{color:var(--dsw-alias-state-warn-label);font-size:11px;line-height:16px}
.dsh-openers-rowaction{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-openers-rowaction svg{width:14px;height:14px;stroke:currentColor}
.dsh-openers-rowaction:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-openers-rowaction:disabled{color:var(--dsw-alias-label-secondary);opacity:.4;cursor:default}
.dsh-openers-rowaction-danger:hover:not(:disabled){background:transparent;color:var(--dsw-alias-state-error-primary)}
.dsh-openers-entries{display:flex;flex-direction:column;gap:14px}
.dsh-openers-entry-group{display:flex;flex-direction:column}
.dsh-openers-entry-group-head{margin:0 0 2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-openers-entry-row{display:flex;align-items:center;justify-content:space-between;gap:16px;min-width:0;min-height:38px;margin:0;padding:0;border:0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-openers-entry-row:last-child{border-bottom:0}
.dsh-openers-entry-label{float:none;margin:0;padding:0;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;white-space:nowrap}
.dsh-openers-segmented{box-sizing:border-box;display:inline-flex;flex:0 0 auto;gap:2px;width:228px;min-width:0;margin:0;padding:2px;border:0;border-radius:8px;background:var(--dsw-alias-bg-module-platform)}
.dsh-openers-segment{appearance:none;box-sizing:border-box;flex:1 1 0;min-width:0;height:26px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer}
.dsh-openers-segment[aria-pressed='true']{background:var(--dsw-alias-button-ghost-active-fill);color:var(--dsw-alias-label-primary);font-weight:500}
.dsh-openers-segment:disabled{opacity:.5;cursor:default}
.dsh-openers-actions{display:flex;flex-wrap:wrap;gap:8px}
.dsh-openers-action{appearance:none;padding:4px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.dsh-openers-action:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-openers-action:disabled{opacity:.5;cursor:default}
.dsh-openers-config-error{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-left:2px solid var(--dsw-alias-state-error-primary);border-radius:8px;background:var(--dsw-alias-bg-module-platform)}
.dsh-openers-config-error-title{margin:0;color:var(--dsw-alias-state-error-primary);font-size:12px;font-weight:500;line-height:18px}
.dsh-openers-config-path{margin:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);font-family:var(--ds-font-family-code);font-size:11px;line-height:18px;user-select:text}
.dsh-openers-trigger{appearance:none;display:inline-flex;align-items:center;height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}
.dsh-openers-trigger:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-openers-trigger-icon{display:inline-flex;flex:0 0 14px;align-items:center;justify-content:center;width:14px;height:14px;margin-right:4px;overflow:hidden;border-radius:3px}
.dsh-openers-glyph{display:block;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.dsh-openers-glyph-image{display:block;max-width:100%;max-height:100%;object-fit:contain}
.dsh-openers-opener-icon .dsh-openers-glyph,.dsh-openers-icon-preview .dsh-openers-glyph{width:18px;height:18px}
.dsh-openers-modal-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1)}
.dsh-openers-modal{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;width:min(480px,100%);max-height:calc(100vh - 48px);overflow:auto;padding:20px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);box-shadow:var(--dsw-shadow-lv3)}
.dsh-openers-modal-title{margin:0;color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.5}
.dsh-openers-modal-text{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6}
.dsh-openers-form{display:flex;flex-direction:column;gap:10px}
.dsh-openers-field{display:flex;flex-direction:column;gap:4px}
.dsh-openers-field-label{color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-openers-field-check{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-primary);font-size:13px}
.dsh-openers-icon-preview{box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:32px;height:32px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary)}
.dsh-openers-field-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:12px}
.dsh-openers-input,.dsh-openers-textarea{box-sizing:border-box;width:100%;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dsh-openers-input:focus,.dsh-openers-textarea:focus{outline:2px solid var(--dsw-alias-border-selected);outline-offset:-1px}
.dsh-openers-textarea{min-height:72px;resize:vertical;font-family:var(--ds-font-family-code);font-size:12px}
.dsh-openers-modal-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:4px}
.dsh-openers-failure-facts{display:flex;flex-direction:column;gap:6px;margin:0}
.dsh-openers-failure-fact{display:flex;align-items:baseline;gap:8px;min-width:0}
.dsh-openers-failure-label{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px}
.dsh-openers-failure-value{margin:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);font-size:13px}
.dsh-openers-failure-raw-block{display:flex;flex-direction:column;gap:4px}
.dsh-openers-failure-raw{max-height:180px;margin:0;padding:8px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-family:var(--ds-font-family-code);font-size:12px;line-height:1.6;overflow-wrap:anywhere;white-space:pre-wrap}
.dsh-openers-failure-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding-top:4px}
.dsh-openers-primary{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted)}
.dsh-openers-primary:hover:not(:disabled){border-color:var(--dsw-alias-button-primary-hover);background:var(--dsw-alias-button-primary-hover)}
.dsh-openers-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.dsh-openers-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}
`

/**
 * Inject the stylesheet once and return its removal.
 * @returns the disposer removing the style element.
 */
export function installStyles(): () => void {
  // Host-side reads and non-browser test runs have no document.
  if (typeof document === 'undefined') return () => {}

  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}
