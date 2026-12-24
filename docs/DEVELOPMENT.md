# Guía de Desarrollo y Entorno — eqWinMusic

Requisitos y prácticas recomendadas para compilar, probar y depurar **eqWinMusic** en Windows 10/11.

---

## 1. Requisitos previos

Para compilar todos los componentes (APO nativo en C++, backend Rust y frontend React):

1. **Windows 10 (21H2+) o Windows 11 (x64)**.
2. **Visual Studio 2022** (o Build Tools for Visual Studio 2022) con:
   - *Desktop development with C++* (MSVC v143+)
   - **Windows 10/11 SDK** (incluye headers de Core Audio / APO: `audioenginebaseapo.h`, `audioclient.h`, `mmdeviceapi.h`)
   - **CMake** (3.25+) y Ninja (opcional)
3. **Rust toolchain** (`rustup`, `cargo`, target `x86_64-pc-windows-msvc`).
4. **Node.js** (LTS 20+ o 22+) y `npm` / `pnpm`.
5. **WebView2 Runtime** (preinstalado en Windows 11 y mayoría de instalaciones de Windows 10).

---

## 2. Flujo de trabajo recomendado (por capas)

Dado que un APO se ejecuta dentro del servicio crítico de audio de Windows (`audiodg.exe`), **nunca se debe depurar matemática DSP directamente dentro del servicio de audio** sin antes validarla de forma aislada:

1. **Capa 1 — Tests unitarios DSP (sin privilegios de administrador):**
   - El núcleo DSP (`dsp_core`) se compila como biblioteca estática independiente de COM/Windows.
   - Se valida con tests automatizados (impulsos, barridos senoidales, estrés de parámetros, detección de `NaN`/clipping).
2. **Capa 2 — Harness local de audio (archivo WAV / WASAPI):**
   - Procesar archivos de prueba o un flujo local antes de tocar el registro del sistema.
3. **Capa 3 — Pruebas del APO en un dispositivo dedicado:**
   - Probar primero sobre un dispositivo de salida secundario (o un dispositivo virtual de prueba) manteniendo un dispositivo de respaldo.
   - Usar siempre el respaldo automático de claves `FxProperties` para revertir cualquier cambio.

---

## 3. Depuración segura del APO en Windows

- **Reiniciar el servicio de audio tras actualizar la DLL:**
  `audiodg.exe` mantiene bloqueada la DLL cargada en memoria. Para reemplazar el binario compilado durante el desarrollo es necesario detener/reiniciar `Audiosrv` (desde una consola de administrador):
  ```powershell
  Restart-Service Audiosrv -Force
  ```
- **Recuperación rápida si algo falla:**
  1. Restaurar el respaldo de `FxProperties` del endpoint afectado.
  2. Ejecutar `Restart-Service Audiosrv -Force`.
  3. Alternativamente, desactivar temporalmente *"Audio Enhancements"* en las propiedades del dispositivo en Windows para omitir el APO de inmediato.
- **Trazas de depuración:**
  - En builds `Debug`, usar `OutputDebugStringW` fuera del hilo de tiempo real (solo en `Initialize`, `LockForProcess`, `UnlockForProcess`) y observar con **Sysinternals DebugView** (como administrador).

---

## 4. Convenciones del repositorio

- **Commits:** formato [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`).
- **Ramas:** `main` siempre estable y compilable; desarrollo en ramas temáticas (`feat/tray-mixer`, `feat/apo-biquad`, etc.).
- **Separación de código:** mantener el contrato IPC (`native/eqwin-ipc`) como fuente única de verdad entre C++ y Rust.
