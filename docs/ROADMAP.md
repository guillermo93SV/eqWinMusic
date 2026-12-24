# Hoja de Ruta (Roadmap) — eqWinMusic

Plan de desarrollo por fases para llevar **eqWinMusic** desde la arquitectura inicial hasta un ecualizador y mezclador nativo completo para Windows 10/11.

---

## Fase 0 — Fundación y Documentación (Actual)
- [x] Definición de arquitectura nativa (GFX APO C++20 + Tauri 2 / Rust + React/TS).
- [x] Creación del repositorio en GitHub y documentación base (`ARCHITECTURE.md`, `DSP_DESIGN.md`, `ROADMAP.md`, `DEVELOPMENT.md`).
- [ ] Inicializar estructura de monorepo (`native/eqwin-ipc`, `native/eqwin-apo`, `app/`).
- [ ] Configurar CI básico en GitHub Actions (compilación C++ MSVC + Rust + Frontend + tests unitarios DSP).

---

## Fase 1 — PoC del Shell Nativo y Core Audio (Windows)
- [ ] Crear app base **Tauri 2 (Rust + React/TypeScript)** residente en el System Tray con ventana tipo *popover*.
- [ ] Implementar en Rust (`windows-rs`):
  - Enumeración y selección de dispositivos de salida (`IMMDeviceEnumerator`).
  - Detección en vivo de cambios de dispositivo (`IMMNotificationClient`).
  - Control de volumen maestro y detección de apps con audio (`IAudioSessionManager2`).
- [ ] **Entregable:** App funcional en bandeja del sistema capaz de listar dispositivos y controlar volumen/mute/VU por aplicación.

---

## Fase 2 — Motor DSP Nativo + Windows GFX APO
- [ ] Implementar `native/eqwin-ipc` (estructuras C++/Rust compartidas, seqlock y ring buffer SPSC).
- [ ] Implementar librería DSP pura en C++20 con suite de tests unitarios (Biquad TDF-II, Preamp, Balance L/R, Soft-Clipper, suavizado anti-clics).
- [ ] Implementar el COM DLL **Windows GFX APO** (`native/eqwin-apo`) con modo *passthrough* seguro.
- [ ] Crear utilidad CLI/elevada para instalar, respaldar (`FxProperties`) y desinstalar el APO en un dispositivo de prueba.
- [ ] **Entregable:** Audio del sistema procesado en tiempo real por nuestro APO nativo controlado desde la app Tauri.

---

## Fase 3 — Experiencia eqMac completa (MVP v0.1)
- [ ] **Modos de EQ en UI:**
  - Básico (Bass / Mids / Treble).
  - Avanzado (10 bandas ISO).
  - Experto (Paramétrico con curva interactiva en Canvas + modo L/R independiente).
- [ ] **Volume Booster (>100 %)** con limitador anti-clipping y medidores de recorte.
- [ ] **Analizador de espectro FFT en tiempo real** a 60 fps.
- [ ] **Integración de AutoEQ:** importador y buscador local de perfiles de auriculares.
- [ ] **Presets y Super Presets:** guardado, importación/exportación y cambio automático por dispositivo de salida.
- [ ] **Entregable:** Primera versión usable a diario (`v0.1.0`).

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
