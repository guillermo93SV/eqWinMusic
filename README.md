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

## Estructura del repositorio

```text
eqWinMusic/
├── .github/workflows/     # CI en Windows (MSVC C++20 + Vitest/Vite + Rust/Tauri 2)
├── docs/                  # Documentación técnica, estándares POO y roadmap
├── native/
│   ├── eqwin-dsp/         # Clases DSP puras y reutilizables en C++20 + tests unitarios
│   ├── eqwin-ipc/         # Contrato y clases de memoria compartida lock-free + tests
│   ├── eqwin-apo/         # Windows GFX APO COM DLL (eqwin_apo.dll) + pipeline tests
│   └── eqwin-apo-ctl/     # CLI seguro de registro y respaldo/restauración FxProperties
├── app/                   # Aplicación de escritorio Tauri 2
│   ├── src-tauri/         # Backend Rust modular (WASAPI, FFT Loopback, Tray, IPC, Presets)
│   └── src/               # Frontend React + TypeScript (modelos/servicios POO + UI Canvas)
├── LICENSE
└── README.md
```

---

## Compilación y uso rápido (Windows 10/11)

### 1. Frontend y tests (TypeScript / Vitest)
```powershell
cd app
npm install
npm test
npm run build
```

### 2. Aplicación nativa de escritorio (Tauri 2 / Rust + WASAPI)
```powershell
# Desde una consola con entorno MSVC (vcvars64.bat) y Rust instalado:
cd app/src-tauri
cargo test
cargo run --release
```
La aplicación abre en modo popover junto a la bandeja del sistema con **dispositivos de audio reales**, **volumen maestro Windows**, **App Volume Mixer en vivo** y **analizador de espectro FFT en tiempo real vía WASAPI Loopback**.

### 3. Motor DSP global nativo (`eqwin_apo.dll` + `eqwin_apo_ctl.exe`)
```powershell
# Compilar motor DSP, IPC, GFX APO DLL y CLI de registro (entorno MSVC x64):
cmake -S native -B native/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build native/build
ctest --test-dir native/build --output-on-failure -V

# (Consola de Administrador) Listar dispositivos e instalar con respaldo automático de FxProperties:
.\native\build\eqwin-apo-ctl\eqwin_apo_ctl.exe list
.\native\build\eqwin-apo-ctl\eqwin_apo_ctl.exe install --dll .\native\build\eqwin-apo\eqwin_apo.dll

# Revertir de forma limpia al estado original de Windows:
.\native\build\eqwin-apo-ctl\eqwin_apo_ctl.exe uninstall
```

---

## Estado actual

**Producto funcional v0.1 completo (Fases 0–3 implementadas):**
- Motor DSP C++20, IPC lock-free, Windows GFX APO (`eqwin_apo.dll`) y CLI reversible (`eqwin_apo_ctl.exe`).
- Backend Rust / Tauri 2 con WASAPI (dispositivos, `IMMNotificationClient`, `IAudioSessionManager2`, `IAudioEndpointVolume`, analizador FFT real con fallback WASAPI Loopback y System Tray).
- Frontend React/TypeScript POO con 3 modos de EQ, curva paramétrica interactiva + espectro en vivo, Volume Booster + limitador, App Mixer, AutoEQ y Super Presets.

---

## Licencia

Distribuido bajo la licencia **MIT**. Consulta el archivo [LICENSE](LICENSE) para más información.
