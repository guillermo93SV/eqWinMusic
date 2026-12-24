# Estándares de Ingeniería y Diseño POO — eqWinMusic

Este documento establece las reglas obligatorias de diseño orientado a objetos (POO) para todo el código de **eqWinMusic** en sus distintas capas (C++20, Rust y TypeScript).

---

## 1. Principios rectores (SOLID y modularidad)

1. **Responsabilidad Única (SRP):** cada clase o módulo tiene **una sola razón para cambiar**. Se prohíben las *God Classes* o archivos monolíticos.
2. **Clases pequeñas y enfocadas:**
   - Objetivo por clase: **~50 a 180 líneas** (límite blando de revisión: 250 líneas).
   - Objetivo por método: **~5 a 30 líneas** con un nombre autoexplicativo y un solo propósito.
   - Si una clase necesita más de ~5 colaboradores inyectados o agrupa dos conceptos distintos, debe dividirse.
3. **Abierto/Cerrado (OCP) e Inversión de Dependencias (DIP):**
   - Los procesadores DSP, repositorios de presets, fuentes de telemetría y controladores de audio dependen de **interfaces / clases abstractas** (o *traits* en Rust), nunca de implementaciones concretas.
   - Agregar un nuevo efecto (ej. *Crossfeed*, *Convolver*, *Limiter*) o un nuevo formato de presets no debe requerir modificar las clases existentes.
4. **Composición sobre herencia:**
   - Las cadenas de procesamiento se construyen componiendo objetos pequeños (`AudioProcessorChain` compone instancias de `IAudioProcessor`), evitando jerarquías profundas de herencia (máximo 1–2 niveles).
5. **Reutilización pura y testabilidad aislada:**
   - Toda lógica matemática, de dominio o de transformación de datos vive en clases puras desacopladas de Windows COM, WASAPI y la UI, para poder reutilizarlas y probarlas con tests unitarios en milisegundos.

---

## 2. Mapa de clases reutilizables por capa

### 2.1. Núcleo DSP (`native/eqwin-dsp` — C++20)

Cada unidad de procesamiento implementa la interfaz mínima `IAudioProcessor` (`prepare`, `reset`, `processBlock`, `setEnabled`):

| Clase / Interfaz | Responsabilidad única |
| :--- | :--- |
| `IAudioProcessor` | Contrato base para cualquier bloque DSP en tiempo real (`noexcept`, sin alocaciones). |
| `ParameterSmoother` | Suavizado de valores escalares (ganancia, balance) para evitar *zipper noise*. |
| `BiquadCoefficients` | Cálculo puro de coeficientes IIR (Peaking, Low/High Shelf, LP/HP, Notch) según RBJ Cookbook. |
| `BiquadFilter` | Estado TDF-II y filtrado de un canal; reutilizable en cualquier etapa EQ. |
| `ParametricEqBand` | Compone un `BiquadFilter` (L/R), máscara de canal y transición suave de bypass. |
| `EqualizerRack` | Compone hasta *N* instancias de `ParametricEqBand` y procesa el bloque en cascada. |
| `GainStage` | Aplica Pre-amp / Volume Booster usando `ParameterSmoother`. |
| `StereoBalanceStage` | Aplica atenuación suave L/R sin alterar la fase. |
| `SoftClipLimiter` | Protección anti-clipping por techo dBFS configurable. |
| `AudioProcessorChain` | Orquesta una lista fija de `IAudioProcessor*` con bypass general sin clics. |

### 2.2. Puente IPC Lock-Free (`native/eqwin-ipc` — C++20 / Rust)

| Clase | Responsabilidad única |
| :--- | :--- |
| `SharedMemoryRegion` | RAII wrapper sobre `CreateFileMappingW` / `MapViewOfFile` y ACL SDDL. |
| `SeqlockParameterChannel` | Escritura y lectura lock-free de snapshots de parámetros DSP (`DspParametersSnapshot`). |
| `SpscTelemetryRingBuffer` | Cola circular lock-free de un productor (APO) y un consumidor (App) para FFT/VU. |

### 2.3. Windows GFX APO (`native/eqwin-apo` — C++20 COM)

El APO **no contiene lógica DSP directa**; solo adapta el ciclo de vida COM de Windows a las clases reutilizables de `eqwin-dsp` y `eqwin-ipc`:

| Clase | Responsabilidad única |
| :--- | :--- |
| `EqWinApoComObject` | Implementa `CBaseAudioProcessingObject` y delega el audio en `ApoSessionPipeline`. |
| `ApoSessionPipeline` | Coordina lectura de `SeqlockParameterChannel`, ejecución de `AudioProcessorChain` y tap en `SpscTelemetryRingBuffer`. |
| `ApoClassFactory` | Fábrica COM estándar (`IClassFactory`) para instanciación por `audiodg.exe`. |
| `ComRegistrationService` | Utilidad reutilizable para registrar/desregistrar CLSID y respaldar/restaurar `FxProperties`. |

### 2.4. Backend de Escritorio (`app/src-tauri` — Rust orientado a objetos vía Structs + Traits)

En Rust se aplica el mismo rigor POO usando *traits* como interfaces, *structs* pequeñas con encapsulación estricta e inyección de dependencias:

| Módulo / Struct / Trait | Responsabilidad única |
| :--- | :--- |
| `AudioDeviceProvider` (trait) + `WasapiDeviceProvider` | Listar dispositivos de salida, obtener predeterminado y emitir eventos de cambio. |
| `AppSessionMixer` (trait) + `WasapiSessionMixer` | Enumerar sesiones por app, leer VU y ajustar volumen/mute (`IAudioSessionManager2`). |
| `DspBridge` (trait) + `SharedMemoryDspBridge` | Traducir modelos de dominio a `DspParametersSnapshot` y publicarlos en IPC. |
| `SpectrumAnalyzer` | Consumir muestras del ring buffer (o loopback) y calcular bandas FFT suavizadas. |
| `PresetRepository` (trait) + `JsonPresetRepository` | Persistencia, carga, importación y exportación de presets y Super Presets. |
| `AutoEqCatalog` | Indexación y búsqueda rápida de perfiles de auriculares AutoEQ. |
| `EqController` | Fachada ligera que coordina los servicios anteriores para exponer comandos a Tauri. |

### 2.5. Frontend (`app/src` — TypeScript + React)

Separación estricta entre **modelos/servicios POO en TypeScript** y **componentes visuales puros** en React:

| Clase / Módulo | Responsabilidad única |
| :--- | :--- |
| `EqBandModel` / `EqProfileModel` | Encapsulan validación de frecuencia, ganancia, Q y conversión entre modos (3 bandas / 10 bandas / Paramétrico). |
| `FrequencyResponseCalculator` | Clase pura reutilizable que calcula la curva de magnitud combinada (20 Hz – 20 kHz) para el Canvas. |
| `CanvasPlotRenderer` | Renderizador reutilizable de rejilla logarítmica, espectro FFT y curva EQ a 60 fps. |
| `TauriAudioGateway` | Implementa `IAudioGateway` encapsulando las llamadas IPC de Tauri (permite *mocking* fácil en tests y Storybook/preview). |
| Componentes React pequeños | Cada control (`BandSlider`, `DeviceSelector`, `AppVolumeRow`, `SpectrumCanvas`) recibe props tipadas y no contiene lógica de negocio pesada. |

---

## 3. Reglas de revisión (Definition of Done por PR)

Antes de dar por terminada cualquier funcionalidad:

1. **Ninguna clase monolítica:** revisar si alguna clase creció por encima de una responsabilidad y extraer colaboradores.
2. **Inyección de dependencias verificada:** las clases de negocio/DSP deben poder instanciarse en tests unitarios sin depender de Windows Audio ni de Tauri.
3. **Contratos explícitos:** toda clase reutilizable tiene interfaz/contrato tipado y tests unitarios de sus casos límite.
4. **Cero duplicación:** si un cálculo (ej. dB ↔ lineal, mapeo logarítmico de frecuencia, validación de banda) se usa en dos lugares, se extrae a una clase/utilidad compartida.
