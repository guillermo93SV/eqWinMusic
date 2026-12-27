# Security, Privacy & Code Signing Policy

## Supported Versions

Security fixes and signed updates are provided for the latest stable release of **eqWinMusic**:

| Version | Supported |
| :--- | :---: |
| `0.2.x` (latest) | ✅ Yes |
| `< 0.2.0` | ❌ No |

---

## Reporting a Vulnerability

If you discover a security vulnerability in **eqWinMusic**, please report it responsibly via **GitHub Security Advisories** on this repository (`Security → Report a vulnerability`) or by opening a private contact with the maintainer (`@guillermo93SV`). Please do not disclose unpatched vulnerabilities publicly until a fix has been released.

---

## Code Signing Policy

Free code signing is provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) *(application submitted / onboarding for official CI releases)*.

### Team Roles & Governance
- **Committers and Reviewers:** Guillermo Melendez (`@guillermo93SV`) — all changes are reviewed and validated by automated CI tests (`151` unit tests across Rust and TypeScript) before merging to `main`.
- **Approvers:** Guillermo Melendez (`@guillermo93SV`) — release tags (`v*`) and code signing requests require maintainer approval with Multi-Factor Authentication (2FA) enforced on GitHub and SignPath.

### Trusted Build & Signing Scope
- **Build Environment:** Official releases are built **exclusively** in clean, ephemeral **GitHub Actions** (`windows-latest`) runners via [`.github/workflows/release.yml`](.github/workflows/release.yml). Local developer builds are never signed with the Foundation certificate.
- **Signed Artifacts (First-Party Only):**
  - `eqWinMusic_<version>_x64-setup.exe` (Windows NSIS installer & Tauri signed auto-updater bundle)
  - `eqWinMusic_<version>_x64_es-ES.msi` (Windows WiX MSI installer)
  - `eqwinmusic.exe` (eqWinMusic native Windows desktop application binary)
- **No Third-Party Binaries:** Only first-party binaries compiled directly from this public MIT repository are signed. External optional audio drivers (such as VB-Audio Virtual Cable) are never bundled or re-signed; users download them directly from their official vendor website.

### Independent Verification
Every official release published on [GitHub Releases](https://github.com/guillermo93SV/eqWinMusic/releases) includes:
1. **GitHub Build Provenance Attestation (Sigstore):** verifiable at [github.com/guillermo93SV/eqWinMusic/attestations](https://github.com/guillermo93SV/eqWinMusic/attestations).
2. **SHA-256 Checksums:** attached as `SHA256SUMS.txt` on every release.
3. **Automated VirusTotal Scanning:** installers are automatically submitted to VirusTotal API v3 during the GitHub Actions release pipeline.
4. **Signed Auto-Updater Manifest (`latest.json` + `.sig`):** verified cryptographically by the Tauri 2 updater plugin using a dedicated minisign keypair before applying any in-app update.

---

## Privacy Policy

**eqWinMusic is 100% local and offline-first:**
- All audio capture, DSP processing, FFT visualization, and preset storage happen **exclusively on your local Windows PC** (`%APPDATA%\eqWinMusic`).
- **Zero telemetry, zero analytics, zero ads, and zero audio data** are ever collected or transmitted.
- The **only** optional network request the application can make is checking GitHub Releases (`latest.json`) when the user checks for updates in **Info → Check for Updates**.
