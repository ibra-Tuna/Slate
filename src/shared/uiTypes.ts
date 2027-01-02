import type { AppErrorView, TokenUsage } from './bindings';

export type ThemeId = 'dark' | 'light' | 'oled' | 'nocturne' | 'moss' | 'dusk'
  | 'espresso' | 'nord' | 'oceanic' | 'sand' | 'mist' | 'lavender';
export type Tone = 'dark' | 'light';
export type Density = 'compact' | 'comfortable' | 'spacious';
export type FontSize = 13 | 14 | 15 | 16;
export type MotionPref = 'system' | 'reduce' | 'full';

export type LeftPane = 'threads' | 'history' | 'files';
export type RightPane = 'changes' | 'preview' | 'run' | 'session';
export type LayerId = 'settings' | 'palette' | 'shortcuts' | 'dialog' | 'imageViewer' | 'menu' | 'popover' | 'voiceStage';

export interface PanelLayout {
  drawerOpen: boolean; drawerWidth: number; drawerMode: 'docked' | 'overlay'; // mode derived from viewport
  inspectorOpen: boolean; inspectorWidth: number; inspectorMode: 'docked' | 'overlay';
  terminalOpen: boolean; terminalHeight: number;
}

export type StreamStatus = 'idle' | 'streaming' | 'stopping' | 'error';
export interface StreamState {
  status: StreamStatus;
  tabId: string | null;
  conversationId: string | null;
  runId: string | null;           // agent run id from agent_run
  messageId: string | null;       // the live assistant message
  chunkCount: number;
  startedAt: number | null;
  firstTokenAt: number | null;    // TTFT
  lastChunkAt: number | null;
  error: AppErrorView | null;
}

export type ApprovalCategory = 'read' | 'edit' | 'shell' | 'mcp' | 'system';
export type ApprovalScope = 'once' | 'session';
export interface PendingApproval {   // the authoritative record lives in Rust; this is the view model
  runId: string; callId: string; tabId: string; conversationId: string;
  toolName: string; category: ApprovalCategory; argumentsJson: string;
  resolvedTarget: string | null; argv: string[] | null; tainted: boolean; replacesExisting?: boolean | null;
  /** SEC-22: Rust decides whether "Always" may be offered for this call. */
  canAlways?: boolean | null;
  /** CODE-22: the automatic restore point failed; reason is shown on the card. */
  checkpointFailed?: boolean; checkpointReason?: string;
  requestedAt: number;
}

export interface ContextMeterState {
  used: number;    // promptEvalCount + evalCount (latest call only)
  cached: number;  // promptEvalCachedCount ?? 0
  limit: number;   // effective num_ctx
}
export const tokensPerSecond = (u: TokenUsage): number | null =>
  u.evalDurationNs > 0 ? u.evalCount / (u.evalDurationNs / 1e9) : null;

export interface ComposerTrigger { kind: '@' | '/'; start: number; query: string; activeIndex: number; }
export interface PendingAttachment {
  localId: string; fileName: string; mimeType: string; sizeBytes: number;
  kind: 'image' | 'file' | 'pastedText';
  status: 'uploading' | 'ready' | 'error'; attachmentId?: string; error?: string;
  /** pastedText and UTF-8 file chips keep their text here until sent or restored. */
  text?: string;
  /** Text was cut at MAX_ATTACHMENT_TEXT_CHARS; the chat shows a visible note (FEAT-1). */
  textTruncated?: boolean;
  /** blob: URL for image thumbnails (revoked when the chip is removed or sent). */
  previewUrl?: string;
}
export interface QueuedMessage { text: string; attachments: PendingAttachment[]; queuedAt: number; conversationId?: string; mentions?: string[]; source?: 'typed' | 'voice'; }
export interface ComposerState {
  draft: string; attachments: PendingAttachment[]; trigger: ComposerTrigger | null; queued: QueuedMessage | null;
  /** Paths explicitly picked from the @ menu (FEAT-1); never scraped from draft text. */
  mentions?: string[];
}

export interface ScrollFollowState { following: boolean; showLatest: boolean; }

export interface MentionCandidate { path: string; name: string; isDir: boolean; }
export interface InspectorSelection { selector: string; outerHTML: string; origin: string; }

export interface Toast {
  id: string; message: string; tone: 'neutral' | 'success' | 'danger';
  action?: { label: string; run: () => void }; ms: number;
}

export interface CommandDef {
  id: string; label: string; group: 'Navigation' | 'Actions' | 'Editing' | 'Voice' | 'View' | 'Session';
  keywords?: string; shortcut?: string;       // canonical 'Mod+Shift+K'
  scope?: 'global' | 'composer' | 'voiceStage' | 'approval';
  when?: () => boolean; run: () => void;
}

export type VoiceState = 'idle' | 'requesting' | 'connecting' | 'listening' | 'userSpeaking'
  | 'thinking' | 'speaking' | 'error';
export type VoiceErrorKind = 'denied' | 'noDevice' | 'worker' | 'gpu' | 'connection';
export interface VoiceSessionState {
  state: VoiceState;
  view: 'stage' | 'minimized';
  muted: boolean;
  sessionId: string | null;
  ownerTabId: string | null;
  ownerConversationId: string | null;
  startedAt: number | null;
  partial: string;                      // full current partial (replace, never append)
  style: 'orb' | 'wave' | 'pillars';
  error: { kind: VoiceErrorKind; message: string } | null;
  droppedFrames: number;
  // audio_level is NOT stored here: it goes straight to the visualizer through a ref
}
