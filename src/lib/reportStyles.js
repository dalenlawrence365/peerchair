import { FONT_FAMILY, FONT_SERIF, T } from "@/lib/pipelineTheme"

// The look shared by the phone-friendly report pages: /cash and /spend.
export const REPORT_CSS = `
html, body { background: ${T.bg} !important; -webkit-text-size-adjust: 100%; }
.mc-shell { display: flex; min-height: 100vh; background: ${T.bg}; font-family: ${FONT_FAMILY}; color: ${T.textPrimary}; font-size: 16px; line-height: 1.5; -webkit-font-smoothing: antialiased; }
.mc-side { display: none; font-size: 14px; }
.mc { flex: 1; min-width: 0; max-width: 720px; margin: 0 auto; padding: 16px 16px calc(40px + env(safe-area-inset-bottom, 0px)); box-sizing: border-box; }
.mc-back { display: inline-block; padding: 4px 0 12px; font-size: 14px; color: ${T.textSecondary}; text-decoration: none; }
.mc-next { float: right; }
@media (min-width: 1000px) { .mc-side { display: block; } .mc-back { display: none; } .mc { padding-top: 32px; } }
.mc h1 { font-family: ${FONT_SERIF}; font-weight: 400; font-size: 36px; line-height: 1.05; margin: 0 0 6px; }
.mc h2 { font-size: 17px; font-weight: 600; margin: 0 0 8px; }
.mc p { margin: 0 0 8px; }
.mc b { font-weight: 600; }
.mc p.mc-date { color: ${T.textSecondary}; margin-bottom: 14px; }
.mc p.mc-lead { font-size: 18px; line-height: 1.45; margin-bottom: 20px; }
.mc-card { background: ${T.cardBg}; border: 1px solid ${T.border}; border-radius: 12px; padding: 16px; margin-bottom: 14px; }
.mc-flag { border-width: 2px; }
.mc-go { border-color: ${T.danger}; }
.mc-ok { border-color: ${T.success}; }
.mc p.mc-big { font-size: 20px; font-weight: 500; line-height: 1.3; }
.mc-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.mc-kpi { background: ${T.cardBg}; border: 1px solid ${T.border}; border-radius: 12px; padding: 12px; }
.mc-kpi span, .mc-kpi small { display: block; color: ${T.textSecondary}; font-size: 13px; line-height: 1.35; }
.mc-kpi b { display: block; font-family: ${FONT_SERIF}; font-weight: 400; font-size: 32px; line-height: 1.1; margin: 4px 0; font-variant-numeric: tabular-nums; }
.mc table { width: 100%; border-collapse: collapse; font-size: 15px; line-height: 1.4; font-variant-numeric: tabular-nums; }
.mc th { text-align: left; vertical-align: bottom; font-weight: 500; color: ${T.textSecondary}; font-size: 13px; padding: 4px 6px; border-bottom: 1px solid ${T.border}; }
.mc td { padding: 8px 6px; border-bottom: 1px solid ${T.border}; vertical-align: top; overflow-wrap: anywhere; }
.mc th:first-child, .mc td:first-child { padding-left: 0; }
.mc th:last-child, .mc td:last-child { padding-right: 0; }
.mc .r { text-align: right; }
.mc td.r, .mc-dated tr:not(.mc-grp) td:first-child { white-space: nowrap; }
.mc tr.mc-grp td { padding-top: 14px; color: ${T.textSecondary}; font-size: 13px; border-bottom: 0; }
.mc tr.mc-subt td, .mc tfoot td { font-weight: 600; }
.mc tfoot td { border-bottom: 0; }
.mc tr.mc-in td { color: #15803d; }
.mc tr.mc-late td:first-child { color: ${T.danger}; }
.mc tr.mc-flex td { color: ${T.textSecondary}; font-style: italic; }
.mc tr.mc-zero td { color: ${T.textSecondary}; }
.mc .pos { color: #15803d; } .mc .neg, .mc tr td.neg { color: ${T.danger}; }
.mc-sub { display: block; color: ${T.textSecondary}; font-size: 13px; }
.mc p.mc-note { color: ${T.textSecondary}; font-size: 13px; margin: 10px 0 0; }
.mc p.mc-gap { margin: 0 0 14px; }
.mc p.mc-actions { margin: 14px 0 0; }
.mc button { font: inherit; font-size: 15px; min-height: 44px; padding: 8px 16px; border-radius: 10px; border: 1px solid ${T.border}; background: ${T.cardBg}; color: inherit; cursor: pointer; }
.mc button:disabled { opacity: .5; cursor: default; }
.mc-mb { display: block; height: 6px; margin-top: 4px; background: ${T.border}; border-radius: 3px; position: relative; }
.mc-mb i { position: absolute; top: 0; height: 6px; border-radius: 3px; }
.mc details { margin-top: 20px; }
.mc summary { cursor: pointer; font-weight: 600; padding: 8px 0; }
.mc-sumline { font-weight: 400; color: ${T.textSecondary}; }
@media (max-width: 480px) {
  .mc table.mc-tight { font-size: 13px; }
  .mc table.mc-tight th { font-size: 12px; }
  .mc table.mc-tight th, .mc table.mc-tight td { padding-left: 3px; padding-right: 3px; }
  .mc table.mc-tight th:first-child, .mc table.mc-tight td:first-child { padding-left: 0; }
  .mc table.mc-tight th:last-child, .mc table.mc-tight td:last-child { padding-right: 0; }
  .mc table.mc-tight .mc-sub { font-size: 12px; }
}
`
