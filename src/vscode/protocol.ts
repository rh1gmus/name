/** Messages between the VS Code extension (host) and the editor webview. */

export type HostMessage =
  /** The document to show. Sent after the webview says it is ready. */
  | { type: 'init'; text: string; eol: '\n' | '\r\n' }
  /** The document was changed by something other than this webview. */
  | { type: 'update'; text: string }
  | { type: 'dirty'; dirty: boolean }
  | { type: 'imageSaved'; id: number; src?: string; error?: string }
  /** Used by the integration tests: report the editor's state, optionally after typing. */
  | { type: 'probe'; id: number; typeText?: string };

export type WebviewMessage =
  | { type: 'ready' }
  /** The whole document as the webview now has it. */
  | { type: 'edit'; text: string }
  | { type: 'save' }
  | { type: 'image'; id: number; name: string; data: Uint8Array }
  | { type: 'openLink'; href: string }
  | { type: 'probeResult'; id: number; markdown: string; text: string; source: boolean; colors: ProbeColors };

/** Computed colours, so tests can check the page follows the VS Code theme. */
export interface ProbeColors {
  page: string;
  editorBackground: string;
  ink: string;
  editorForeground: string;
  docFont: string;
  editorFont: string;
  docFontSize: string;
  editorFontSize: string;
}
