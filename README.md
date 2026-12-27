<div align="center">

<img src="app/src-tauri/icons/128x128.png" width="76" height="76" alt="eqWinMusic" />

# eqWinMusic

**Native Windows 10/11 Studio Audio Rack — Parametric EQ, Purist Epicenter Sub-Bass & Per-App Mixer**

Procesamiento **32-bit Float** en tiempo real para todo tu sistema · **Rust + Tauri 2 + React/TypeScript + C++20**

<p>
  <a href="https://github.com/guillermo93SV/eqWinMusic/releases/latest"><img src="https://img.shields.io/badge/Release-v0.2.0-D9A441?style=flat-square" alt="Release v0.2.0" /></a>
  <a href="https://github.com/guillermo93SV/eqWinMusic/releases"><img src="https://img.shields.io/github/downloads/guillermo93SV/eqWinMusic/v0.2.0/eqWinMusic_0.2.0_x64_es-ES.msi?displayAssetName=false&label=Downloads&color=4EA876&style=flat-square" alt="Downloads" /></a>
  <a href="https://github.com/guillermo93SV/eqWinMusic/actions/workflows/ci.yml"><img src="https://github.com/guillermo93SV/eqWinMusic/actions/workflows/ci.yml/badge.svg" alt="CI Windows" /></a>
  <a href="https://www.virustotal.com/gui/file/c4ab32cde4ef3a292ff1edcf33028ed2e7722c584d2c8e018f1642ec21c3e78b"><img src="https://img.shields.io/badge/VirusTotal-0%2F63%20Clean-4EA876?style=flat-square&logo=virustotal&logoColor=white" alt="VirusTotal 0/63 Clean" /></a>
  <a href="https://github.com/guillermo93SV/eqWinMusic/attestations/87330446"><img src="https://img.shields.io/badge/Sigstore-Attested-5B9BD5?style=flat-square&logo=sigstore&logoColor=white" alt="Sigstore Attested" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3D3D44?style=flat-square" alt="License MIT" /></a>
</p>

<p>
  <a href="https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/eqWinMusic_0.2.0_x64_es-ES.msi"><img src="https://img.shields.io/badge/Descargar_para_Windows_10%2F11-Installer_.MSI_(v0.2.0)-D9A441?style=for-the-badge&logo=windows&logoColor=111112" alt="Descargar eqWinMusic v0.2.0 MSI" /></a>
</p>

<sub>
  <a href="docs/USER_GUIDE.md">Manual de Uso</a> &nbsp;·&nbsp;
  <a href="https://www.virustotal.com/gui/file/c4ab32cde4ef3a292ff1edcf33028ed2e7722c584d2c8e018f1642ec21c3e78b">Reporte VirusTotal (0/63)</a> &nbsp;·&nbsp;
  <a href="https://github.com/guillermo93SV/eqWinMusic/attestations/87330446">Atestación Sigstore</a> &nbsp;·&nbsp;
  <a href="https://github.com/guillermo93SV/eqWinMusic/releases">Todos los Releases</a> &nbsp;·&nbsp;
  <a href="SECURITY.md">Seguridad y Privacidad</a>
</sub>

<br /><br />

<img src="docs/assets/screenshot-epicenter-rack.png" alt="eqWinMusic Studio Audio Rack — Purist Epicenter Sub-Harmonic Bass & Unified Master Output" width="900" />

<sub><em>Rack vertical de 4 etapas · Purist Epicenter Sub-Harmonic Bass · Analizador FFT 4096-pt y Master Limiter en vivo</em></sub>

<details>
<summary><strong>Ver captura de EQ + Low/High Shelves</strong></summary>
<br />
<img src="docs/assets/screenshot-eq-shelves.png" alt="eqWinMusic Studio Audio Rack — EQ and Low/High Shelves" width="900" />
</details>

</div>

---

## Instalación rápida (Windows 10 / 11 x64)

> [!NOTE]
> Para capturar el audio global del sistema sin desactivar la seguridad de Windows ni instalar drivers sin firma, `eqWinMusic` usa **VB-Audio Virtual Cable** (gratuito y firmado por Microsoft).

1. **Instala VB-Audio Virtual Cable** *(una sola vez)*:
   ```powershell
   winget install VB-Audio.VirtualCable
   ```
   *(O descárgalo desde la [web oficial de VB-Audio](https://vb-audio.com/Cable/). Si falta al abrir la app, `eqWinMusic` te avisa con un botón directo.)*

2. **Descarga e instala `eqWinMusic`:**
   - 👉 **[eqWinMusic_0.2.0_x64_es-ES.msi](https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/eqWinMusic_0.2.0_x64_es-ES.msi)** *(Windows Installer oficial · **0/63 limpio en VirusTotal** · actualizaciones automáticas firmadas)*

Al abrir la app, el ruteo `CABLE Output → Tus Bocinas/Audífonos` y la sincronización con tu volumen de teclado/barra de tareas se activan automáticamente (y al cerrar la app tus bocinas físicas se restauran solas).

> [!TIP]
> **Windows SmartScreen:** Al ser software open-source gratuito (solicitud de firma Authenticode en curso con *SignPath Foundation*), si aparece *"Windows protegió su PC"* haz clic en **Más información → Ejecutar de todas formas**. Puedes verificar el archivo con `SHA256SUMS.txt`, el [reporte de VirusTotal (0/63)](https://www.virustotal.com/gui/file/c4ab32cde4ef3a292ff1edcf33028ed2e7722c584d2c8e018f1642ec21c3e78b) y la [atestación Sigstore](https://github.com/guillermo93SV/eqWinMusic/attestations/87330446).

---

## Cadena DSP de 4 etapas (Studio Signal Rack)

| Etapa | Módulo | Qué hace en tiempo real (`32-bit Float`) |
| :---: | :--- | :--- |
| **1** | **Auto-Leveler** | Analizador RMS en vivo que nivela canciones suaves antes del Epicenter y el EQ (`Target RMS`, `Max Boost`, `Gentle / Normal / Fast`). |
| **2** | **Purist Epicenter Bass** | Restaurador sub-armónico de 3 voces con *Sub-Bass Leveler* dedicado (`Output Ceiling` + `Sub GR`) y filtro subsónico **PFM 24 dB/oct** post-EQ. |
| **3** | **EQ + Shelves** | **Basic 3-Band**, **10-Band ISO** sin efecto sierra y **Expert Parametric (hasta 32 bandas)** + *Low/High Shelves* conmutables a *HPF/LPF*. |
| **4** | **Stereo Stage** | Matriz **Mid/Side (`0–150%`)**, **Mono Bass Crossover (`40–200 Hz`)** fase-coherente y **Crossfeed natural** para audífonos. |

### Controles de estudio incluidos
- **Barra de ruteo `IN ──▶ DSP LIVE ──▶ OUT`:** cambia en caliente entre `★ CABLE Output` (audio global) o interfaces USB / mixers externos hacia tus bocinas, DAC o soundbar Bluetooth.
- **Master Output unificado (60 fps):** analizador **FFT de 4096 puntos** (`11.7 Hz/bin`) con capas por etapa, **Auto-Loudness (Fletcher-Munson)** ligado al volumen real de Windows, **Master Limiter** regulable (`-12.0..-0.2 dBFS`), `Auto-Headroom`, `Balance` y medidores `L/R` con `CLIP`.
- **Presets completos + `A | B` + EqualizerAPO:** guarda todo el rack en 1 clic, vincula (`★`) un **Super Preset** automático por dispositivo e importa/exporta `.json` o archivos `.txt` de **EqualizerAPO / AutoEq / Oratory1990**.
- **Mezclador por aplicación + productividad:** volumen/silencio por app (`IAudioSessionManager2`), modo **Baja Latencia**, **Bluetooth Battery Sleep**, ventana nativa Windows 11 con modo **Rack Vertical compacto** y atajos globales (`Ctrl+Alt+E` Bypass · `Ctrl+Alt+B` Epicenter · `Ctrl+Alt+W` Mostrar/Ocultar).

---

## Documentación

| Recurso | Descripción |
| :--- | :--- |
| 📘 **[Manual de Uso Completo (Español)](docs/USER_GUIDE.md)** | Guía paso a paso del rack, Epicenter, EQ paramétrico, Presets, `A\|B` y atajos. |
| 🛡️ **[Seguridad, Privacidad y Code Signing](SECURITY.md)** | Política 100% local sin telemetría, verificación SHA-256/Sigstore y SignPath Foundation. |
| 🏗️ **[Arquitectura](docs/ARCHITECTURE.md)** · **[Diseño DSP](docs/DSP_DESIGN.md)** | Flujo WASAPI 32-bit Float, topología de filtros y módulo C++20 GFX APO. |
| 🧭 **[Estándares POO](docs/ENGINEERING_STANDARDS.md)** · **[Desarrollo](docs/DEVELOPMENT.md)** · **[Roadmap](docs/ROADMAP.md)** | Convenciones de código, invariantes de audio y próximos hitos. |

---

<details>
<summary><strong>Arquitectura del motor y compilación desde código fuente (Windows 10/11)</strong></summary>

```text
UI de Escritorio (React 19 + TypeScript en Tauri 2 WebView2 — Warm Studio Graphite & Brass)
  • Barra IN -> DSP -> OUT + Rack Vertical de 4 etapas + Master Output FFT 4096-pt (60 fps)
        │ IPC Tauri
        ▼
Motor Nativo en Tiempo Real (Rust + windows-rs WASAPI 32-bit Float)
  • Cascada DSP: Auto-Leveler -> Epicenter Synth -> Gain -> EQ + Shelves -> Auto-Loudness -> PFM 24dB -> Stereo Stage -> Balance -> Master Limiter
  • VolumeSyncService + WasapiDeviceWatcher (hot-plug & Super Presets) + WasapiSessionMixer
        │ (Módulo experimental opcional)
        ▼
Motor C++20 GFX APO (native/eqwin-dsp, eqwin-ipc, eqwin-apo, eqwin-apo-ctl)
```

Requisitos: **Node.js 24+**, **Rust stable (`msvc`)**, **Visual Studio Build Tools (MSVC + Windows SDK)**.

```powershell
# 1. Frontend: instalar, correr 71 tests Vitest y compilar dist
cd app
npm ci
npm test
npm run build

# 2. Backend Rust: correr 80 tests (incluye regresión DSP y configuración)
cd src-tauri
cargo test --release

# 3. Generar instalador oficial Windows MSI (.msi)
cd ..
npx tauri build --bundles msi
```

*(Opcional — módulos nativos C++20):*
```powershell
cmake -S native -B native/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build native/build
ctest --test-dir native/build --output-on-failure -V
```

</details>

---

<div align="center">

Creado y dirigido por **Guillermo Melendez** · Co-desarrollado con **Antigravity** *(AI Engineering Agent)*  
Distribuido bajo licencia **[MIT](LICENSE)** · 100% local, sin telemetría ni anuncios

</div>
