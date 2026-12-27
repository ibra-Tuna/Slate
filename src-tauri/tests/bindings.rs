//! Task 0.2: export `src/shared/bindings.ts` from the Rust contract. CI then runs
//! `node scripts/check-bindings.mjs`, which fails on drift (`git diff --exit-code`).

use std::path::PathBuf;

fn bindings_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(slate_lib::BINDINGS_PATH)
}

#[test]
fn export_bindings() {
    let path = bindings_path();
    slate_lib::specta_builder()
        .export(slate_lib::bindings_language(), &path)
        .expect("export TypeScript bindings");

    let ts = std::fs::read_to_string(&path).expect("read bindings");
    for needle in [
        "export type OllamaStreamChunk",
        "export type AgentEvent",
        "export type AppError",
        "export type WorkspaceSnapshot",
        "Channel<OllamaStreamChunk>",
        "sizeVramBytes: number",
        "streamChat",
        "healthCheck",
        "showModel: (model: string",
        "listRunningModels",
        "unloadModel",
        "warmModels",
        "loadWorkspace",
        "saveWorkspace: (snapshot: WorkspaceSnapshot,",
        "updateSettings: (settings: AppSettings,",
        "conversationList: (tabId: string,",
        "conversationLoad: (id: string,",
        "conversationSave: (conversation: Conversation,",
        "conversationDelete",
        "openWorkspaceTab: (path: string,",
        "closeTab: (tabId: string,",
        "diagnosticsBundle",
        "export type AppNotice",
        "export type CloudTarget",
        "export type ProviderKind",
        "secretSet: (provider: string, secret: string,",
        "secretStatus: (provider: string,",
        "secretDelete: (provider: string,",
        "providerModels: (provider: string, kind: ProviderKind, baseUrl: string",
        "export type VoiceDevice",
        "export type VoiceOption",
        "export type VoiceMode",
        "export type VoiceEvent",
        "voiceListInputDevices",
        "voiceListOutputDevices",
        "voiceListVoices: (engine: string | null",
        "voiceStart: (request: VoiceSessionRequest, channel: Channel<VoiceEvent>",
        "voiceStop: (sessionId: string",
        "voiceCancel: (sessionId: string",
        "voiceSpeak: (sessionId: string, text: string, voiceId: string | null",
        "voiceSetMode: (sessionId: string, mode: VoiceMode",
    ] {
        assert!(ts.contains(needle), "bindings.ts is missing `{needle}`");
    }
    assert!(
        !ts.contains("bigint"),
        "u64 fields must export as number (roadmap §1)"
    );
}
