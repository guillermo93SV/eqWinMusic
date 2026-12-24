# eqWinMusic

Ecualizador de audio global (system-wide) y mezclador por aplicación **nativo para Windows 10/11**, inspirado en [eqMac](https://eqmac.app/).

Proyecto personal **open-source** (licencia MIT) diseñado con un motor DSP nativo en tiempo real (**Windows GFX APO en C++20**) y una interfaz moderna y liviana anclada a la bandeja del sistema (**Tauri 2 + Rust + React/TypeScript**).

---

## Características objetivo

- **Procesamiento global nativo (GFX APO):** ecualización en tiempo real integrada directamente en el motor de audio de Windows (`audiodg.exe`) con latencia mínima (~1–5 ms).
- **Modos de ecualización progresivos:**
  - **Básico:** controles rápidos de Bass, Mids y Treble.
  - **Avanzado:** ecualizador gráfico de 10 bandas.
  - **Experto:** ecualizador paramétrico ilimitado (Peaking, Low/High Shelf, Low/High Pass, Notch) con curva interactiva y soporte L/R independiente.
- **Volume Booster + Balance L/R + Limitador:** amplificación por encima del 100 % con limitador suave anti-clipping.
- **App Volume Mixer:** control de volumen, silencio y medidores VU por aplicación usando Windows Core Audio (`IAudioSessionManager2`).
- **AutoEQ integrado:** búsqueda y aplicación rápida de miles de perfiles de auriculares basados en el proyecto open-source [AutoEq](https://github.com/jaakkopasanen/AutoEq).
- **Analizador de espectro en tiempo real:** visualización FFT a 60 fps en Canvas.
- **Super Presets:** cambio automático de perfil según el dispositivo de salida conectado (auriculares, Bluetooth, USB DAC, HDMI, altavoces).
- **Interfaz ligera en System Tray:** ventana tipo *popover/flyout* de bajo consumo de memoria (Tauri 2 / WebView2).

---

## Arquitectura general

```text
UI (React + TypeScript en Tauri 2 WebView2 - Tray Popover)
        │ IPC (comandos + stream FFT 60fps)
        ▼
Backend Nativo (Rust + windows-rs)
  • App Volume Mixer (WASAPI IAudioSessionManager2)
  • Detección de dispositivos y Super Presets (IMMNotificationClient)
  • Gestión de AutoEQ, presets y registro de APO
        │ Memoria compartida lock-free (eqwin-ipc)
        ▼
Motor DSP Nativo (Windows GFX APO en C++20)
  • Corre dentro de audiodg.exe (WASAPI Shared Mode)
  • Filtros Biquad IIR (TDF-II) + Preamp/Limiter + Balance L/R
```

Para el diseño técnico completo, consulta la documentación en `docs/`:

- [Arquitectura del sistema](docs/ARCHITECTURE.md)
- [Estándares de Ingeniería y POO](docs/ENGINEERING_STANDARDS.md)
- [Diseño del motor DSP](docs/DSP_DESIGN.md)
- [Hoja de ruta (Roadmap)](docs/ROADMAP.md)
- [Guía de desarrollo y entorno](docs/DEVELOPMENT.md)

---

## Estructura planificada del repositorio

```text
eqWinMusic/
├── docs/                  # Documentación técnica, estándares POO y roadmap
├── native/
│   ├── eqwin-dsp/         # Clases DSP puras y reutilizables en C++20 (sin dependencias OS)
│   ├── eqwin-ipc/         # Contrato y clases de memoria compartida lock-free (C++ / Rust)
│   └── eqwin-apo/         # Adaptador COM Windows GFX APO en C++20 + CMake
├── app/                   # Aplicación de escritorio Tauri 2
│   ├── src-tauri/         # Backend Rust modular (WASAPI, Tray, IPC, Presets, AutoEQ)
│   └── src/               # Frontend React + TypeScript (modelos/servicios POO + UI)
├── assets/                # Íconos, recursos visuales y perfiles base
├── LICENSE
└── README.md
```

---

## Estado actual

**Fase 0 — Documentación y arquitectura inicial.**  
El proyecto se encuentra en fase de diseño y preparación de la estructura base antes de iniciar la implementación del PoC nativo.

---

## Licencia

Distribuido bajo la licencia **MIT**. Consulta el archivo [LICENSE](LICENSE) para más información.
