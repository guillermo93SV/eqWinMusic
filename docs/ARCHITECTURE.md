# Arquitectura del Sistema — eqWinMusic

Este documento describe la arquitectura técnica de **eqWinMusic**, un procesador de audio system-wide nativo para Windows 10/11 inspirado en eqMac.

---

## 1. Visión general

El sistema sigue estrictamente los principios de **Programación Orientada a Objetos (SOLID)** detallados en [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md): clases pequeñas, con responsabilidad única, desacopladas mediante interfaces y compuestas para máxima reutilización.

Se divide en cinco módulos desacoplados para garantizar **estabilidad del audio en tiempo real**, **bajo consumo de memoria** y **una interfaz fluida**:

```mermaid
flowchart TD
    UI["Frontend UI (React + TypeScript)\nTray Popover, Curva EQ, Espectro FFT, Mixer"]
    CORE["Backend Core (Tauri 2 / Rust + windows-rs)\nWASAPI Sessions, Device Watcher, AutoEQ, Presets"]
    SHM["Shared Memory IPC (eqwin-ipc)\nLock-Free Params Snapshot + SPSC Ring Buffer (FFT)"]
    APO["Native GFX APO (eqwin-apo / C++20 COM DLL)\nEjecuta dentro de audiodg.exe (Real-Time DSP)"]
    WIN["Windows Audio Engine (WASAPI Shared Mode)"]
    HW["Dispositivo de salida física\n(Altavoces, Bluetooth, USB DAC, HDMI)"]

    UI <-->|"Tauri IPC / Events"| CORE
    CORE -->|"Escritura atómica de parámetros"| SHM
    SHM -->|"Lectura lock-free en APOProcess"| APO
    APO -->|"Muestras para espectro (SPSC)"| SHM
    SHM -->|"Lectura de espectro 60fps"| CORE
    WIN --> APO --> HW
    CORE <-->|"IAudioSessionManager2 / IMMNotificationClient"| WIN
```

---

## 2. Capas del sistema

### 2.1. Motor DSP Nativo: `native/eqwin-apo` (C++20)

Implementa un **Audio Processing Object (APO)** nativo de Windows bajo la arquitectura COM de Microsoft (`CBaseAudioProcessingObject`, `IAudioProcessingObject`, `IAudioProcessingObjectRT`, `IAudioProcessingObjectConfiguration`).

- **Tipo de efecto:** **GFX / MFX (System Effect / Mode Effect)** registrado sobre el endpoint de reproducción en WASAPI Shared Mode.
- **Proceso anfitrión:** se carga como DLL en el proceso protegido de Windows `audiodg.exe` (espacio de usuario, prioridad de audio en tiempo real MMCSS).
- **Reglas estrictas de tiempo real en `APOProcess()`:**
  - Prohibido reservar o liberar memoria dinámica (`new`, `malloc`, `std::vector` resizing).
  - Prohibido usar mutex bloqueantes, llamadas de red, disco o logging síncrono.
  - Toda actualización de parámetros desde la UI ocurre mediante intercambio atómico en memoria compartida con suavizado de coeficientes para evitar clics (*zipper noise*).
- **Fallback y seguridad:** ante cualquier fallo de inicialización o estado corrupto de parámetros, el APO hace *passthrough* transparente (copia directa entrada → salida sin modificar) para nunca dejar al usuario sin audio.

### 2.2. Puente IPC Lock-Free: `native/eqwin-ipc` (C++20 / Rust)

Define un contrato binario estable (`#[repr(C)]` en Rust / `alignas` POD structs en C++) sobre una región de **Memoria Compartida de Windows** (`CreateFileMappingW` / `MapViewOfFile`) por endpoint o global:

1. **Bloque de Control (UI/Rust → APO):**
   - Usa un patrón **Seqlock / Double-Buffer atómico** (`std::atomic<uint64_t> version`).
   - Contiene: estado `bypass`, `preamp_db`, `balance`, configuración de limitador, número activo de bandas y arreglo fijo de coeficientes/parámetros de filtros (ej. hasta 64 bandas independientes por canal L y R).
2. **Ring Buffer de Telemetría (APO → UI/Rust):**
   - Buffer circular **SPSC (Single-Producer, Single-Consumer) lock-free** que publica bloques de audio submuestreados/mezclados para calcular el espectro FFT y niveles peak/RMS en el proceso de la app, evitando hacer FFT pesados dentro de `audiodg.exe`.
3. **Permisos de seguridad (ACL):**
   - `audiodg.exe` se ejecuta bajo `NT AUTHORITY\LOCAL SERVICE`. Por tanto, el objeto de memoria compartida debe crearse con un Descriptor de Seguridad (SDDL) explícito que permita acceso entre la sesión del usuario interactivo y `LOCAL SERVICE`.

### 2.3. Backend Nativo de Escritorio: `app/src-tauri` (Rust)

Construido con **Tauri 2** y el crate oficial `windows` (`windows-rs`):

- **Gestión de sesiones por aplicación (App Volume Mixer):**
  - Usa `IMMDeviceEnumerator` → `IAudioSessionManager2` → `IAudioSessionEnumerator`.
  - Expone por cada app activa: PID, nombre, ícono extraído del ejecutable, volumen (`ISimpleAudioVolume`), estado mute y nivel pico en tiempo real (`IAudioMeterInformation`).
  - Se suscribe a `IAudioSessionNotification` y `IAudioSessionEvents` para reflejar cambios externos (ej. desde el mezclador nativo de Windows) al instante.
- **Monitor de dispositivos y Super Presets:**
  - Implementa `IMMNotificationClient` para detectar en caliente la conexión, desconexión o cambio del dispositivo de salida predeterminado.
  - Al cambiar de dispositivo, aplica automáticamente el preset asignado en la base local de perfiles.
- **AutoEQ & Presets:**
  - Almacenamiento local en JSON/SQLite en `%APPDATA%\eqWinMusic`.
  - Motor de búsqueda instantánea sobre los perfiles importados de AutoEq.
- **Instalador / Registro de APO:**
  - Utilidad elevada (UAC bajo demanda) para registrar la DLL COM del APO, respaldar los `FxProperties` originales del dispositivo de audio, adjuntar/encadenar nuestro APO y restaurar el estado original de forma limpia al desinstalar.
- **Motor FFT para UI:**
  - Consume el ring buffer de telemetría (o WASAPI Loopback como respaldo) y emite tramas compactas (~60 Hz) hacia el frontend.

### 2.4. Interfaz de Usuario: `app/src` (React + TypeScript)

- **Ventana tipo Popover / Flyout:** anclada cerca del ícono en la bandeja del sistema (System Tray), sin barra de título invasiva, con soporte para modo flotante o fijado (*pin*).
- **Visualización de alto rendimiento:** curva de respuesta en frecuencia combinada (magnitud de todos los filtros biquad en escala logarítmica 20 Hz – 20 kHz) y analizador de espectro renderizados en `<canvas>` a 60 fps.
- **Vistas principales:**
  - Cabecera: selector de dispositivo de salida, volumen maestro/booster, balance L/R, interruptor global On/Off.
  - Pestañas / Modos de EQ: Básico (3 bandas) | Avanzado (10 bandas) | Experto (Paramétrico).
  - Panel de Mixer por aplicación.
  - Selector de Presets, buscador AutoEQ y reglas de Super Presets.

---

## 3. Consideraciones específicas de Windows 10/11

1. **WASAPI Shared Mode vs. Exclusive Mode:**
   - Un APO procesa **todo el audio en WASAPI Shared Mode** (navegadores, reproductores de streaming, juegos, Discord, apps de escritorio).
   - Las aplicaciones que abren el hardware en **WASAPI Exclusive Mode** o **ASIO** omiten por diseño el motor de audio de Windows y cualquier APO. Esto se documentará claramente en la UI.
2. **Protected Audio (`audiodg.exe`) y desarrollo local:**
   - En Windows 10/11, `audiodg.exe` verifica firmas en ciertos escenarios de contenido protegido (DRM) y políticas de carga de APOs.
   - Durante el desarrollo local se usará un certificado de prueba autofirmado o configuración de entorno de desarrollo documentada en [DEVELOPMENT.md](DEVELOPMENT.md).
3. **Respaldo y reversibilidad total:**
   - Antes de modificar las claves `FxProperties` de un endpoint en el registro (`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\{GUID}\FxProperties`), el instalador debe guardar una copia exacta para permitir restaurar el dispositivo original con un clic.
   - Siempre que exista un APO previo del fabricante (ej. Realtek/Dolby), debe ofrecerse opción de reemplazo limpio o encadenamiento controlado y reinicio automático del servicio `Audiosrv`.
