/* Claves centralizadas de localStorage (PC + móvil).
 * Expone window.SuisoStorageKeys y window.Suiso.keys.
 * Se conservan los nombres exactos históricos (fg_*, suiso_*) para no perder
 * preferencias ni posiciones de lectura ya guardadas por el usuario.
 */
(function (root) {
  'use strict';

  const STORAGE_KEYS = {
    mobileState: 'fg_mobile_ui_state_v3',
    mobileRecent: 'suiso_mobile_recent_v1',
    mobilePrefs: 'suiso_mobile_prefs_v1',
    mobileAppearance: 'fg_mobile_appearance_v1',
    explorerViewMode: 'fg_explorer_view_mode',
    uiTheme: 'fg_ui_theme',
    uiDensity: 'fg_ui_density',
    explorerLastRoot: 'fg_explorer_last_root',
    viewerAllTypes: 'suiso_viewer_all_types',
    freeEditorDraft: 'suiso_free_editor_draft_v1',
    visualEditorDraft: 'suiso_visual_editor_draft_v2',
    welcomeDismissed: 'suiso_welcome_dismissed_v1',
    desktopTheme: 'suiso_desktop_theme_v1',
    desktopExitPref: 'suiso_exit_pref_v1',
    epubTheme: 'fg_epub_theme',
    scrollPrefix: 'fg_scroll_',
    pdfPagePrefix: 'fg_pdf_page_',
    epubPrefix: 'fg_epub_',
    epubCfiPrefix: 'fg_epub_cfi_',
    cbzPrefix: 'fg_cbz_',
    videoPrefix: 'fg_video_',
    officePdfPrefix: 'fg_office_pdf_',
    pptxLoPrefix: 'fg_pptx_lo_'
  };

  root.SuisoStorageKeys = STORAGE_KEYS;
  root.Suiso = root.Suiso || {};
  root.Suiso.keys = STORAGE_KEYS;

  if (typeof module === 'object' && module.exports) {
    module.exports = STORAGE_KEYS;
  }
})(typeof window !== 'undefined' ? window : globalThis);
