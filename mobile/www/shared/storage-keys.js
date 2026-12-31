/* Claves centralizadas de localStorage (PC + móvil).
 * Expone window.FiderStorageKeys y window.Fider.keys.
 * Las preferencias y posiciones se importan una sola vez por perfil.
 */
(function (root) {
  'use strict';

  const STORAGE_KEYS = {
    mobileState: 'fider_mobile_ui_state_v3',
    mobileRecent: 'fider_mobile_recent_v1',
    mobilePrefs: 'fider_mobile_prefs_v1',
    mobileAppearance: 'fider_mobile_appearance_v1',
    explorerViewMode: 'fider_explorer_view_mode',
    uiTheme: 'fider_ui_theme',
    uiDensity: 'fider_ui_density',
    uiScale: 'fider_ui_scale',
    readerFontScale: 'fider_reader_font_scale',
    explorerLastRoot: 'fider_explorer_last_root',
    viewerAllTypes: 'fider_viewer_all_types',
    freeEditorDraft: 'fider_free_editor_draft_v1',
    visualEditorDraft: 'fider_visual_editor_draft_v2',
    welcomeDismissed: 'fider_welcome_dismissed_v1',
    desktopTheme: 'fider_desktop_theme_v1',
    desktopExitPref: 'fider_exit_pref_v1',
    epubTheme: 'fider_epub_theme',
    readerStateIndex: 'fider_reader_state_index_v1',
    pptxStatePrefix: 'fider_pptx_state_',
    docxStatePrefix: 'fider_docx_state_',
    pdfStatePrefix: 'fider_pdf_state_',
    epubStatePrefix: 'fider_epub_state_',
    audioStatePrefix: 'fider_audio_state_',
    scrollPrefix: 'fider_scroll_',
    pdfPagePrefix: 'fider_pdf_page_',
    epubPrefix: 'fider_epub_',
    epubCfiPrefix: 'fider_epub_cfi_',
    cbzPrefix: 'fider_cbz_',
    videoPrefix: 'fider_video_',
    officePdfPrefix: 'fider_office_pdf_',
    pptxLoPrefix: 'fider_pptx_lo_'
  };

  for (const area of ['localStorage', 'sessionStorage']) {
    try {
      const store = root[area];
      if (!store || store.getItem('fider_import_v1')) continue;
      const prefix = 'click2read_';
      for (const key of Object.keys(store)) {
        if (!key.startsWith(prefix)) continue;
        const next = 'fider_' + key.slice(prefix.length);
        if (store.getItem(next) === null) store.setItem(next, store.getItem(key));
      }
      store.setItem('fider_import_v1', '1');
    } catch { /* Storage may be disabled or full. */ }
  }

  root.FiderStorageKeys = STORAGE_KEYS;
  root.Fider = root.Fider || {};
  root.Fider.keys = STORAGE_KEYS;

  if (typeof module === 'object' && module.exports) {
    module.exports = STORAGE_KEYS;
  }
})(typeof window !== 'undefined' ? window : globalThis);
