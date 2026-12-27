<div align="center">

# eqWinMusic

**Native Windows 10/11 System-Wide Audio Rack, Parametric Equalizer, Purist Epicenter Sub-Bass & Per-App Mixer**

Boutique desktop studio hardware rack for Windows · Built with **Rust + Tauri 2 + React/TypeScript + C++20**

[![Latest Release](https://img.shields.io/github/v/release/guillermo93SV/eqWinMusic?style=for-the-badge&color=D9A441&label=Release)](https://github.com/guillermo93SV/eqWinMusic/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/guillermo93SV/eqWinMusic/total?style=for-the-badge&color=4EA876&label=Downloads)](https://github.com/guillermo93SV/eqWinMusic/releases)
[![Windows CI](https://img.shields.io/github/actions/workflow/status/guillermo93SV/eqWinMusic/ci.yml?style=for-the-badge&label=CI%20Windows)](https://github.com/guillermo93SV/eqWinMusic/actions/workflows/ci.yml)
[![VirusTotal Report](https://img.shields.io/badge/VirusTotal-Scan_Report-394EFF?style=for-the-badge&logo=virustotal&logoColor=white)](https://www.virustotal.com/gui/file/046d10c2f3d38258310c1bbb432b712f5d84ac76b9a21cb75769f4c73e1f76a9)
[![Build Provenance](https://img.shields.io/badge/Provenance-Sigstore_Attested-4EA876?style=for-the-badge&logo=sigstore&logoColor=white)](https://github.com/guillermo93SV/eqWinMusic/attestations)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-5B9BD5?style=for-the-badge)](https://github.com/guillermo93SV/eqWinMusic/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-9E9B94?style=for-the-badge)](LICENSE)

<br />

[![Download Windows Installer (.exe)](https://img.shields.io/badge/Download_for_Windows_10%2F11-Setup_.EXE_(Recomendado)-D9A441?style=for-the-badge&logo=windows&logoColor=111112)](https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/eqWinMusic_0.2.0_x64-setup.exe)
&nbsp;
[![Download MSI Package](https://img.shields.io/badge/Download_MSI-Windows_Installer-2E2E33?style=for-the-badge)](https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/eqWinMusic_0.2.0_x64_es-ES.msi)
&nbsp;
[![All Releases](https://img.shields.io/badge/All_Releases-GitHub-1F1F22?style=for-the-badge&logo=github)](https://github.com/guillermo93SV/eqWinMusic/releases)

<br />

<img src="docs/assets/screenshot-epicenter-rack.png" alt="eqWinMusic Studio Audio Rack — Purist Epicenter Sub-Harmonic Bass & Unified Master Output" width="900" />

*4-Stage Vertical Signal Rack · Purist Epicenter Sub-Harmonic Bass · Unified 4096-pt FFT Master Output & Master Limiter*

<details>
<summary><strong>Ver más capturas (EQ + Low/High Shelves)</strong></summary>
<br />
<img src="docs/assets/screenshot-eq-shelves.png" alt="eqWinMusic Studio Audio Rack — EQ and Low/High Shelves" width="900" />
</details>

</div>

---

## Instalación rápida (2 pasos en Windows 10/11)

> **Requisito para audio global del sistema:** `eqWinMusic` utiliza **VB-Audio Virtual Cable** (gratuito y firmado por Microsoft) como puente virtual limpio y seguro para Windows 11, sin desactivar la seguridad del sistema ni requerir drivers sin firma.

1. **Instala VB-Audio Virtual Cable** *(una sola vez)*:
   ```powershell
   winget install VB-Audio.VirtualCable
   ```
   *(O descárgalo desde la [página oficial de VB-Audio](https://vb-audio.com/Cable/). El instalador de `eqWinMusic` también detecta automáticamente si te falta y te ofrece abrir el enlace.)*

2. **Descarga y ejecuta el instalador de `eqWinMusic`:**
   - 👉 **[eqWinMusic_0.2.0_x64-setup.exe](https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/eqWinMusic_0.2.0_x64-setup.exe)** *(Instalador NSIS recomendado con actualizaciones automáticas firmadas)*
   - 👉 **[eqWinMusic_0.2.0_x64_es-ES.msi](https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/eqWinMusic_0.2.0_x64_es-ES.msi)** *(Paquete MSI alternativo)*

Al abrir `eqWinMusic`, el ruteo `CABLE Output → Tus Bocinas/Audífonos` se activa automáticamente (restaurando tus bocinas físicas al salir) y el control de volumen del teclado/barra de tareas se sincroniza en tiempo real.

> **Verificación de seguridad y Windows SmartScreen:** `eqWinMusic` es software **100% open-source y gratuito** sin certificado comercial EV de Microsoft. Si Windows SmartScreen muestra *"Windows protegió su PC"*, haz clic en **Más información → Ejecutar de todas formas**. Cada lanzamiento incluye:
> - **`SHA256SUMS.txt`** y enlaces directos de verificación en **VirusTotal** en las notas del [Release](https://github.com/guillermo93SV/eqWinMusic/releases/latest).
> - **GitHub Build Provenance Attestation (Sigstore)** generada automáticamente en [GitHub Actions](https://github.com/guillermo93SV/eqWinMusic/actions) para comprobar que el instalador salió directamente de este código abierto.

---

## Características principales

- **Barra de Ruteo Hardware `IN ──▶ DSP LIVE ──▶ OUT`:** selecciona en 1 clic tanto tu **origen de audio** (`★ CABLE Output` para el audio del sistema, o cualquier interfaz USB / mixer / *Line-In* externo) como tu **salida física** (bocinas, soundbar Bluetooth, audífonos, DAC USB) con cambio en caliente.
- **Rack Vertical de 4 Etapas con Cables Animados:** cadena DSP real en orden de estudio con indicadores LED, pulsos de señal reactivos al volumen real y cables curvos de *bypass* automático al apagar módulos:
  1. **Auto-Leveler (Input Loudness Stabilizer):** analizador RMS en vivo que nivela canciones suaves antes del Epicenter y el EQ (`Target RMS`, `Max Boost`, velocidades `Gentle / Normal / Fast`).
  2. **Purist Epicenter Bass + PFM 24 dB/oct:** restaurador sub-armónico de 3 voces inspiradas en hardware clásico, con *Sub-Bass Leveler* dedicado (`Output Ceiling` + medidor `Sub GR`) y filtro subsónico **PFM 24 dB/oct** post-EQ para proteger subwoofers compactos.
  3. **EQ + Shelves:**
     - **Basic 3-Band** (Bass / Mids / Treble)
     - **10-Band ISO** con curvas Butterworth suaves sin efecto sierra (`32 Hz` LowShelf → `16 kHz` HighShelf)
     - **Expert Parametric** hasta 32 bandas con edición interactiva de nodos sobre el espectro
     - **Low Shelf / High Shelf** independientes (alternables a modo *Cut* `HPF/LPF`)
  4. **Stereo Stage:** matriz **Mid/Side Stereo Width (`0–150%`)**, divisor de fase coherente **Mono Bass Crossover (`40–200 Hz`)** para sub-bajos más firmes y centrados, y **Crossfeed natural** para escucha sin fatiga en audífonos.
- **Master Output Unificado + Auto-Loudness + Master Limiter:**
  - Analizador **FFT de 4096 puntos** (`11.7 Hz/bin`) a 60 fps con sombras por etapa y atenuación inteligente al inspeccionar un módulo (*Pre vs Post*).
  - **Auto-Loudness Dinámico (Fletcher-Munson):** compensa automáticamente bajos y agudos al escuchar a volumen bajo (`Soft / Med / Deep`) leyendo tu volumen de Windows en tiempo real.
  - Medidores Stereo `L/R` en dBFS con indicador `CLIP`, **Master Volume** sincronizado con Windows, **Stereo Balance**, **Out Gain** con cálculo automático de *headroom* (`Auto -X.X dB`) y **Master Limiter** transparente anti-clipping.
- **Comparador Instantáneo `A | B` + Presets de Rack Completo + Import/Export:** alterna al instante entre dos curvas (`A / B`), guarda y restaura todo el rack en 1 clic (`Save`, `+ New`, renombrar, eliminar), vincula (`★`) un Super Preset a cada dispositivo, e importa/exporta `.json` o curvas estándar `.txt` de **EqualizerAPO / AutoEq / Oratory1990**.
- **Atajos Globales + Baja Latencia + Actualizaciones Automáticas Firmadas:**
  - Atajos globales incluso en el System Tray: `Ctrl+Alt+E` (Bypass), `Ctrl+Alt+B` (Epicenter), `Ctrl+Alt+W` (Mostrar/Ocultar).
  - **Modo Baja Latencia (~6 ms)** para interfaces USB y mixers externos.
  - **Auto-Updater firmado criptográficamente** conectado a GitHub Releases (avisa y actualiza en 1 clic).
- **App Volume Mixer:** control de volumen, silencio y medidores VU por aplicación usando Windows Core Audio (`IAudioSessionManager2`).
- **Ventana Nativa de Windows 11 + System Tray:** controles nativos oscuros con Snap Layouts, modo consola ancha (`1120×860`) y modo **Rack Vertical compacto** con acordeón plegable (`< 840 px`), cierre silencioso al System Tray sin cortar la música y modo *Bluetooth Battery Sleep* tras silencio prolongado.

---

## Arquitectura del sistema

```text
UI de Escritorio (React 19 + TypeScript en Tauri 2 WebView2 — Warm Studio Graphite & Brass)
  • Barra simétrica IN -> DSP -> OUT + Rack Vertical de 4 etapas + Master Output 60 fps
        │ IPC Tauri (comandos + eventos de espectro FFT 4096-pt y telemetría)
        ▼
Motor Nativo en Tiempo Real (Rust + windows-rs WASAPI 32-bit Float)
  • WasapiPassthroughEngine (CABLE Output / Line-In -> DSP -> Bocinas físicas)
  • Cascada DSP: InputLeveler -> Epicenter Synth -> Gain -> EQ + Shelves -> Auto-Loudness -> PFM 24dB -> Stereo Stage -> Balance -> Master Limiter
  • VolumeSyncService (teclado/taskbar <-> bocinas) + WasapiDeviceWatcher (hot-plug & Super Presets)
  • WasapiSessionMixer (IAudioSessionManager2) + JsonSessionStore (%APPDATA%\eqWinMusic)
        │ (Módulo experimental opcional)
        ▼
Motor C++20 GFX APO (native/eqwin-dsp, eqwin-ipc, eqwin-apo, eqwin-apo-ctl)
```

## Manual de uso y documentación

- 📘 **[Manual de Uso Completo (Español)](docs/USER_GUIDE.md)** — guía paso a paso de ruteo `IN/OUT`, Rack de 4 etapas, Epicenter, Auto-Loudness, Master Limiter, Presets, `A|B` y atajos globales.
- [Arquitectura del sistema](docs/ARCHITECTURE.md)
- [Estándares de Ingeniería y POO](docs/ENGINEERING_STANDARDS.md)
- [Diseño del motor DSP](docs/DSP_DESIGN.md)
- [Hoja de ruta (Roadmap)](docs/ROADMAP.md)
- [Guía de desarrollo](docs/DEVELOPMENT.md)

---

## Compilar desde código fuente (Windows 10/11)

Requisitos: **Node.js 22+**, **Rust stable (`msvc`)**, **Visual Studio Build Tools (MSVC + Windows SDK)**.

```powershell
# 1. Instalar dependencias y ejecutar tests del Frontend (71 tests Vitest)
cd app
npm install
npm test
npm run build

# 2. Ejecutar tests del Backend Rust (80 tests)
cd src-tauri
cargo test

# 3. Generar ejecutable + instaladores oficiales NSIS (.exe) y MSI (.msi)
cd ..
npx tauri build --bundles nsis,msi
```

Los instaladores se generan en:
- `app/src-tauri/target/release/bundle/nsis/eqWinMusic_0.2.0_x64-setup.exe`
- `app/src-tauri/target/release/bundle/msi/eqWinMusic_0.2.0_x64_es-ES.msi`

*(Opcional — módulos nativos C++20):*
```powershell
cmake -S native -B native/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build native/build
ctest --test-dir native/build --output-on-failure -V
```

---

## Seguridad, Privacidad y Política de Firmado (Code Signing Policy)

- **100% local y sin telemetría:** todo el audio y tus presets se procesan únicamente en tu PC (`%APPDATA%\eqWinMusic`).
- **Compilación transparente:** todos los instaladores oficiales se compilan en **GitHub Actions**, incluyen **GitHub Build Provenance Attestation (Sigstore)**, `SHA256SUMS.txt` y escaneo automático en **VirusTotal**.
- **Code Signing Policy:** consulta nuestra política completa de seguridad, privacidad y firmado de código (SignPath Foundation) en **[SECURITY.md](SECURITY.md)**.

---

## Créditos y Licencia

- **Creado y dirigido por:** Guillermo Melendez
- **Co-desarrollado con:** Antigravity *(AI Engineering Agent)*
- **Licencia:** Distribuido bajo licencia **MIT**. Consulta [LICENSE](LICENSE) para más información.
