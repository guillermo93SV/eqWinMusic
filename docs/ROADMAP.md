# Hoja de Ruta (Roadmap) — eqWinMusic

Plan de desarrollo por fases para llevar **eqWinMusic** desde la arquitectura inicial hasta un ecualizador y mezclador nativo completo para Windows 10/11.

---

## Fase 0 — Fundación y Documentación (Completada)
- [x] Definición de arquitectura nativa (GFX APO C++20 + Tauri 2 / Rust + React/TS).
- [x] Creación del repositorio en GitHub y documentación base (`ARCHITECTURE.md`, `ENGINEERING_STANDARDS.md`, `DSP_DESIGN.md`, `ROADMAP.md`, `DEVELOPMENT.md`).
- [x] Inicializar estructura de monorepo (`native/eqwin-dsp`, `native/eqwin-ipc`, `app/`).
- [ ] Configurar CI básico en GitHub Actions (compilación C++ MSVC + Rust + Frontend + tests unitarios DSP).

---

## Fase 1 — PoC del Shell Nativo y Core Audio (Windows) (En progreso)
- [x] Crear app base **Tauri 2 (Rust + React/TypeScript)** residente en el System Tray con ventana tipo *popover*.
- [x] Implementar en Rust (`windows-rs`) con arquitectura modular POO (traits + DI):
  - Enumeración de dispositivos de salida (`WasapiDeviceProvider` / `IMMDeviceEnumerator`).
  - Control de volumen/mute/VU por aplicación (`WasapiSessionMixer` / `IAudioSessionManager2`).
  - Repositorio de presets (`JsonPresetRepository`) y fachada `EqController`.
- [ ] Agregar escucha reactiva en tiempo real de cambios de dispositivo (`IMMNotificationClient`) y compilar/ejecutar tests Rust tras instalar `rustup`.

---

## Fase 2 — Motor DSP Nativo + Windows GFX APO (En progreso)
- [x] Implementar `native/eqwin-ipc` (contrato binario C++/Rust, `SharedMemoryRegion`, `SeqlockParameterChannel` y `SpscTelemetryRingBuffer`).
- [x] Implementar librería DSP pura en C++20 (`native/eqwin-dsp`) compilada con MSVC (`/W4`, 0 errores, 0 warnings) + suite de tests unitarios (`IAudioProcessor`, `BiquadCoefficients`, `BiquadFilter`, `ParametricEqBand`, `EqualizerRack`, `GainStage`, `StereoBalanceStage`, `SoftClipLimiter`, `AudioProcessorChain`, `DspEngine`).
- [ ] Implementar el COM DLL **Windows GFX APO** (`native/eqwin-apo`) conectando `EqWinApoComObject` con `DspEngine` y `SeqlockParameterChannel`.
- [ ] Crear utilidad CLI/elevada para instalar, respaldar (`FxProperties`) y desinstalar el APO en un dispositivo de prueba.

---

## Fase 3 — Experiencia eqMac completa (MVP v0.1) (Avance adelantado en Frontend)
- [x] **Modos de EQ en UI** (Básico 3 bandas, Avanzado 10 bandas ISO, Experto Paramétrico con curva interactiva en Canvas + máscara L/R).
- [x] **Volume Booster (0–200 %)** con balance L/R e indicador de limitador anti-clipping.
- [x] **App Volume Mixer** en UI con medidores VU y control por aplicación.
- [x] **Catálogo inicial de AutoEQ** con buscador difuso y **Presets / Super Presets** vinculados a dispositivo.
- [ ] Conectar **Analizador de espectro FFT en tiempo real** al ring buffer de telemetría del APO (actualmente con simulador visual para modo preview).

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
