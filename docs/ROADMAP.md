# Hoja de Ruta (Roadmap) — eqWinMusic

Plan de desarrollo por fases para llevar **eqWinMusic** desde la arquitectura inicial hasta un ecualizador y mezclador nativo completo para Windows 10/11.

---

## Fase 0 — Fundación y Documentación (Completada)
- [x] Definición de arquitectura nativa (GFX APO C++20 + Tauri 2 / Rust + React/TS).
- [x] Creación del repositorio en GitHub y documentación base (`ARCHITECTURE.md`, `ENGINEERING_STANDARDS.md`, `DSP_DESIGN.md`, `ROADMAP.md`, `DEVELOPMENT.md`).
- [x] Inicializar estructura de monorepo (`native/eqwin-dsp`, `native/eqwin-ipc`, `native/eqwin-apo`, `native/eqwin-apo-ctl`, `app/`).
- [x] Configurar CI en GitHub Actions (compilación y tests C++ MSVC + Frontend Vitest/Vite + Rust/Tauri 2).

---

## Fase 1 — Shell Nativo y Core Audio en Windows (Completada)
- [x] Crear app base **Tauri 2 (Rust + React/TypeScript)** residente en el System Tray con ventana tipo *popover* anclada a la barra de tareas.
- [x] Implementar en Rust (`windows-rs`) con arquitectura modular POO (traits + DI):
  - Enumeración de dispositivos de salida (`WasapiDeviceProvider` / `IMMDeviceEnumerator`).
  - Escucha reactiva en tiempo real de cambios de dispositivo (`WasapiDeviceWatcher` / `IMMNotificationClient`).
  - Volumen maestro de Windows (`WasapiEndpointVolume` / `IAudioEndpointVolume`).
  - Control de volumen/mute/VU por aplicación (`WasapiSessionMixer` / `IAudioSessionManager2`).
  - Repositorio de presets (`JsonPresetRepository`) y fachada `EqController`.
- [x] Compilar y pasar suite de tests unitarios Rust (`cargo check` + `cargo test`, 19/19 tests).

---

## Fase 2 — Motor DSP Nativo + Windows GFX APO (Completada)
- [x] Implementar `native/eqwin-ipc` (contrato binario unificado C++/Rust de 9536 B, `SharedMemoryRegion`, `SeqlockParameterChannel` y `SpscTelemetryRingBuffer`).
- [x] Implementar librería DSP pura en C++20 (`native/eqwin-dsp`) compilada con MSVC (`/W4`, 0 errores, 0 warnings) + suite de tests unitarios.
- [x] Implementar el COM DLL **Windows GFX APO** (`native/eqwin-apo` → `eqwin_apo.dll`) conectando `EqWinApoComObject` con `ApoSessionPipeline` / `DspEngine` + tests end-to-end del pipeline.
- [x] Crear utilidad CLI segura (`native/eqwin-apo-ctl` → `eqwin_apo_ctl.exe`) para registrar, respaldar (`FxProperties` a JSON), adjuntar/desadjuntar y reiniciar `Audiosrv`.

---

## Fase 3 — Experiencia eqMac completa (MVP v0.1 — Completada)
- [x] **Modos de EQ en UI** (Básico 3 bandas, Avanzado 10 bandas ISO, Experto Paramétrico con curva interactiva en Canvas + máscara L/R).
- [x] **Volumen maestro Windows + Volume Booster / Preamp** con balance L/R y limitador anti-clipping.
- [x] **App Volume Mixer** en vivo con polling y medidores VU por aplicación.
- [x] **Analizador de espectro FFT en tiempo real** (telemetría nativa del APO con fallback automático a WASAPI Loopback).
- [x] **Catálogo de AutoEQ** con buscador difuso y **Presets / Super Presets** con cambio automático al cambiar dispositivo.
- [x] **Indicador de estado del motor APO** y controles de ventana sin bordes arrastrable.

---

## Fase 4 — Pulido, Estabilidad e Instalador (v1.0)
- [ ] Gestión automática de reconexión/actualización de drivers de audio de Windows.
- [ ] Arranque automático con Windows, atajos globales de teclado y personalización visual (temas claro/oscuro/acento).
- [ ] Instalador NSIS/MSI con registro limpio de APO y desinstalación 100 % reversible.
- [ ] Optimización de CPU y RAM en segundo plano.

---

## Fase 5 — Funcionalidades Avanzadas (Post v1.0)
- [ ] **Spatial Audio / Crossfeed / Convolución IR** (soporte para archivos WAV de respuesta al impulso / HRTF).
- [ ] **Super Presets por aplicación activa** (ej. perfil distinto para juegos, música o llamadas).
- [ ] Evaluación de hosting de plugins **VST3 / CLAP**.
