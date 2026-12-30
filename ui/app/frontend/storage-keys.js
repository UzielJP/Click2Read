/* Claves centralizadas de localStorage (PC + móvil).
 * Expone window.Click2ReadStorageKeys y window.Click2Read.keys.
 * Se conservan los nombres exactos históricos (fg_*, click2read_*) para no perder
 * preferencias ni posiciones de lectura ya guardadas por el usuario.
 */
(function (root) {
  'use strict';

  const STORAGE_KEYS = {
    mobileState: 'click2read_mobile_ui_state_v3',
    mobileRecent: 'click2read_mobile_recent_v1',
    mobilePrefs: 'click2read_mobile_prefs_v1',
    mobileAppearance: 'click2read_mobile_appearance_v1',
    explorerViewMode: 'click2read_explorer_view_mode',
    uiTheme: 'click2read_ui_theme',
    uiDensity: 'click2read_ui_density',
    uiScale: 'click2read_ui_scale',
    readerFontScale: 'click2read_reader_font_scale',
    explorerLastRoot: 'click2read_explorer_last_root',
    viewerAllTypes: 'click2read_viewer_all_types',
    freeEditorDraft: 'click2read_free_editor_draft_v1',
    visualEditorDraft: 'click2read_visual_editor_draft_v2',
    welcomeDismissed: 'click2read_welcome_dismissed_v1',
    desktopTheme: 'click2read_desktop_theme_v1',
    desktopExitPref: 'click2read_exit_pref_v1',
    epubTheme: 'click2read_epub_theme',
    readerStateIndex: 'click2read_reader_state_index_v1',
    pptxStatePrefix: 'click2read_pptx_state_',
    docxStatePrefix: 'click2read_docx_state_',
    pdfStatePrefix: 'click2read_pdf_state_',
    epubStatePrefix: 'click2read_epub_state_',
    audioStatePrefix: 'click2read_audio_state_',
    scrollPrefix: 'click2read_scroll_',
    pdfPagePrefix: 'click2read_pdf_page_',
    epubPrefix: 'click2read_epub_',
    epubCfiPrefix: 'click2read_epub_cfi_',
    cbzPrefix: 'click2read_cbz_',
    videoPrefix: 'click2read_video_',
    officePdfPrefix: 'click2read_office_pdf_',
    pptxLoPrefix: 'click2read_pptx_lo_'
  };

  root.Click2ReadStorageKeys = STORAGE_KEYS;
  root.Click2Read = root.Click2Read || {};
  root.Click2Read.keys = STORAGE_KEYS;

  if (typeof module === 'object' && module.exports) {
    module.exports = STORAGE_KEYS;
  }
})(typeof window !== 'undefined' ? window : globalThis);
