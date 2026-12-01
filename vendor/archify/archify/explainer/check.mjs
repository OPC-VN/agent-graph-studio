// AGS stub (SPR-01 TK2): the explainer artifact type is out of scope.
// isExplainerHtml is always false, so checkExplainerHtml is never reached by build/validate/check/export-svg.
export const isExplainerHtml = () => false;
export const checkExplainerHtml = () => ({ ok: false, diagnostics: [] });
