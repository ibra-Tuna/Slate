# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.5.x (latest release) | Yes — security fixes are prepared for the latest 0.5.x release |
| < 0.5.0 | No — please upgrade to the latest release |

Slate is a local-first Windows desktop app that can edit files and run commands on users'
computers. Reports about approval bypasses, sandbox escapes, secret/key exposure, unsafe
installer behaviour or untrusted project folders are especially welcome.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Use GitHub's private vulnerability reporting form:

https://github.com/ibra-Tuna/Slate/security/advisories/new

That form is visible only to the repository maintainers. If GitHub's private reporting form is
unavailable to you, open a minimal public issue asking for a private contact channel without
describing the vulnerability, and wait for a reply.

### What to include

- Slate version (Settings → About), Windows version, WebView2 version and Ollama version.
- Steps to reproduce, the affected screen/command, and what an attacker can achieve.
- A minimal proof of concept or relevant log lines **with secrets removed**.
- Whether the issue is already public or under active exploitation.

Never include real API keys, tokens, passwords, certificates, `.env` files or private model
data in an advisory, issue, log or screenshot. If a real secret was exposed, rotate it
immediately; deleting a commit or message is not sufficient.

### What to expect

- **Acknowledgement:** within 3 business days.
- **Initial assessment:** within 10 business days (severity, affected versions, next steps).
- **Updates:** at least every 7 days while a fix is in progress.
- **Fix and disclosure:** we aim to ship a fix for confirmed high-severity issues in the next
  patch release and will coordinate disclosure timing with the reporter. Credit is given in the
  advisory/release notes unless you prefer to stay anonymous.

Slate is maintained on a best-effort basis by the repository owner; see
[CONTRIBUTING.md](CONTRIBUTING.md#accounts-and-ownership) for ownership. This policy does not
offer a bug bounty or legal safe-harbour beyond acting in good faith and avoiding privacy
violations or service disruption.

## Hardening notes

- The installer verifies downloaded WebView2/Ollama installers against their Authenticode
  publisher signature and publishes SHA-256 checksums plus GitHub build attestations for
  releases.
- Releases are currently unsigned (no code signing certificate). Verify `SlateSetup.exe` with
  `Get-FileHash` against `SlateSetup.exe.sha256` and `gh attestation verify` until signing is
  enabled.
- Cloud provider keys are stored in the OS keychain (Windows Credential Manager) and never
  returned to the webview; the uninstaller removes them only when "Also remove Slate settings,
  chat history and saved API keys" is ticked.

## Dependency advisories

CI runs `cargo audit` for `src-tauri` and `installer` and `npm audit --audit-level=high` on
changes and weekly. Known advisories without an available fix are tracked in the repository;
please report new advisories through the private form above.
