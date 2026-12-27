# Manual de Uso — eqWinMusic (`v0.2.0`)

Guía práctica paso a paso para instalar, configurar y aprovechar al máximo **eqWinMusic — Studio Audio Rack** en Windows 10/11.

---

## 1. Instalación rápida (2 pasos)

1. **Instala VB-Audio Virtual Cable** *(una sola vez, gratuito y firmado por Microsoft)*:
   ```powershell
   winget install VB-Audio.VirtualCable
   ```
   *(También puedes descargarlo desde [vb-audio.com/Cable](https://vb-audio.com/Cable/). Si aún no está instalado, el instalador de `eqWinMusic` te avisará automáticamente y abrirá la página oficial si lo deseas.)*

2. **Instala `eqWinMusic`:**
   - Descarga y ejecuta **`eqWinMusic_0.2.0_x64-setup.exe`** desde [GitHub Releases](https://github.com/guillermo93SV/eqWinMusic/releases/latest).
   - Si Windows SmartScreen muestra *"Windows protegió su PC"*, haz clic en **Más información → Ejecutar de todas formas**.

> **¿Cómo funciona al abrir y cerrar?**
> Al iniciar, `eqWinMusic` configura Windows para enviar el audio del sistema a `CABLE Input`, lo procesa en tiempo real a 32-bit Float y lo envía a tus bocinas o audífonos físicos. El volumen de tu teclado y la barra de tareas siguen funcionando con normalidad.
> - Pulsar **`✕`** en la ventana **oculta la app al System Tray sin cortar tu música**.
> - Para cerrar por completo (y restaurar tus bocinas físicas como predeterminadas en Windows), haz clic derecho en el icono de `eqWinMusic` en el **System Tray → Quit eqWinMusic**.

---

## 2. Barra de Ruteo `IN ──▶ DSP LIVE ──▶ OUT`

En la parte superior tienes el flujo completo de tu audio:

- **`IN` (Origen de audio + nivel RMS en dBFS):**
  - Por defecto usa **`★ CABLE Output (System)`** para procesar todo el audio de Windows (Apple Music, Spotify, YouTube, juegos, navegador).
  - Si conectas una **interfaz USB, mixer DJ o entrada *Line-In***, puedes seleccionarla directamente en `IN` para procesar esa fuente externa en vivo a través de todo el rack (manteniendo el audio normal de Windows en tus bocinas).
- **Botón central de estado (`DSP Live · Pass-Through` / `BT Sleep`):**
  - Haz clic para abrir el panel de ruteo manual, activar **Start with Windows** o encender el **Modo Baja Latencia (`~12 ms`)** recomendado para interfaces USB/mixers cableados *(para bocinas Bluetooth A2DP déjalo en modo estándar de `60 ms` para reproducción sin cortes)*.
  - **`BT Sleep`:** tras 8 segundos de silencio total, `eqWinMusic` pausa el envío al dispositivo Bluetooth para ahorrar batería y despierta al instante cuando vuelve el audio.
- **`OUT` (Salida física):**
  - Cambia entre tus bocinas, soundbar Bluetooth, audífonos o DAC USB en caliente en 1 clic. Si tienes un **Super Preset (`★`)** vinculado a ese dispositivo, se cargará automáticamente.

---

## 3. Cómo usar el Rack Vertical (4 etapas en cascada)

El audio viaja de arriba hacia abajo por los 4 módulos conectados por cables animados. Cada módulo tiene su propio **botón LED `ON/OFF`** (al apagarlo aparece un cable punteado de *bypass*) y al hacer clic sobre él se abre su editor.

> **Tip universal:** haz **doble clic sobre cualquier slider** para devolverlo instantáneamente a su valor neutro/por defecto.

### Etapa 1 · `Auto-Leveler` *(Estabilizador de volumen de entrada)*
Nivela automáticamente canciones grabadas muy bajito antes de que entren al Epicenter y al EQ.
- **`Target RMS` (`-20 .. -10 dBFS`):** volumen objetivo al que quieres igualar tus canciones (recomendado: `-14 dBFS`).
- **`Max Boost` (`0 .. +14 dB`):** límite máximo de amplificación para canciones suaves.
- **`Response Speed`:** `Gentle` (musical, sin bombeo), `Normal` o `Fast`.

### Etapa 2 · `Epicenter Bass` *(Restaurador sub-armónico purista + PFM)*
Recrea sub-bajos profundos (`27–63 Hz`) a partir de los armónicos del bajo y bombo sin distorsionar voces ni guitarras.
- **`Intensity` (`0–100%`):** cantidad de sub-bajo restaurado. El rango óptimo audiófilo (**Sweet Spot**) está entre **35% y 55%**.
- **`Sweep` (`27–63 Hz`):** frecuencia central del sub-bajo que quieres reforzar (ej. `42–53 Hz` para soundbars/subwoofers compactos).
- **`Wide` (`0.50–2.00`):** anchura del rango de bajos (`Tight`, `Balanced`, `Full`).
- **`PFM Subsonic (24 dB/oct)` (`20–40 Hz`):** filtro de protección post-EQ que corta vibraciones infrasónicas por debajo de lo que soporta físicamente tu subwoofer.
- **`Sub-Leveler ON` + `Output Ceiling` (`-12 .. 0 dB`):** techo dedicado exclusivamente al sub-bajo de Epicenter para que en canciones ya cargadas de bajos (ej. hip-hop/808) nunca sature ni dispare el `CLIP`.

### Etapa 3 · `EQ + Shelves` *(Ecualizador principal)*
Trabaja sobre la señal ya enriquecida por `Auto-Leveler` y `Epicenter`:
- **`Basic 3-Band`:** ajustes rápidos de *Bass* (`100 Hz`), *Mids* (`1 kHz`) y *Treble* (`8 kHz`).
- **`10-Band ISO`:** ecualizador gráfico de 10 bandas (`32 Hz` a `16 kHz`) con curva Butterworth suave sin picos de sierra.
- **`Expert Parametric`:** hasta 32 bandas totalmente personalizables arrastrando nodos directamente sobre el gráfico (doble clic para agregar banda, menú de filtros `Peaking`, `Low/High Shelf`, `HPF/LPF`, `Notch`, `L/R`).
- **`Low Shelf` y `High Shelf`:** elevan o atenúan todo el bloque de graves o agudos de forma uniforme bajo una curva suave (con botón **`Shelf / Cut`** por si prefieres filtro de corte puro).
- **`Flatten`:** vuelve todas las bandas a `0.0 dB` de golpe.

### Etapa 4 · `Stereo Stage` *(Escena estéreo y audífonos)*
- **`Stereo Width` (`0%–150%`):** `0%` = Mono, `100%` = Estéreo natural, `110%–135%` = Escena más abierta en bocinas/soundbars.
- **`Mono Bass Crossover` (`Off` / `40–200 Hz`):** centra los sub-bajos por debajo de la frecuencia elegida (ej. `100–125 Hz`) para mayor pegada y cero cancelación de fase, manteniendo el resto en estéreo.
- **`Headphone Crossfeed` (`0%–100%`):** mezcla suavemente un poco de frecuencias graves/medias entre L y R (`700 Hz`) para que los audífonos suenen más naturales y sin fatiga.

---

## 4. Visor `Master Output`, `Auto-Loudness` y `Master Limiter`

Concentra toda la salida final en una sola tarjeta:
- **Analizador FFT (4096 puntos a 60 fps) + Sombras por etapa:** la línea blanca es la curva neta real que sale a tus bocinas. Al pasar el mouse o seleccionar un módulo del rack, las demás capas se atenúan y ves la línea punteada **Pre-etapa** para comparar exactamente qué aporta ese módulo.
- **Medidores `L/R` en dBFS + `CLIP`:** si `CLIP` se enciende en rojo, haz clic sobre él para limpiarlo y baja un poco `Out Gain` o activa `Limiter ON`.
- **Master Volume + Balance:** sincronizado en tiempo real (`~40 ms`) con Windows y controles Bluetooth/AVRCP.
- **`Limiter ON/OFF` + Slider de techo (`-12.0 .. -0.2 dB`) + `GR`:** limitador transparente al final de toda la cadena. Fija el techo máximo real (ej. `-1.0 dB` para Bluetooth A2DP ultra limpio) y muestra en vivo la reducción de ganancia (`GR`).
- **`Out Gain` (`-18 .. +12 dB`) + `Auto -X.X dB`:** ajusta la ganancia global; cuando subes mucho el EQ aparece el botón **`Auto`** para compensar el *headroom* en 1 clic.
- **`Loudness` (`Soft / Med / Deep`):** compensación dinámica *Fletcher-Munson* que realza suavemente bajos y agudos al escuchar a volumen bajo (`< 65%`) y se aplana automáticamente al subir el volumen.

---

## 5. Presets, Comparador `A | B` e Importar/Exportar

Directamente en la barra **`PRESET`** sobre el Master Output:
- **Guardar cambios (`Save`):** si editas un preset tuyo (verás el indicador `•`), **`Save`** lo sobrescribe en **1 clic** guardando **todo el rack** (`EQ + Shelves + Auto-Leveler + Epicenter + Stereo Stage + Loudness + Limiter`).
- **Crear nuevo (`+ New` / `Save As`):** guarda la configuración actual como un preset nuevo.
- **Renombrar (`✎`) y Borrar (`🗑`):** edita el nombre en sitio o elimina con confirmación de 2 clics (`Confirm?`).
- **Super Preset por dispositivo (`★`):** vincula el preset activo a las bocinas/audífonos actuales para que se cargue automáticamente cada vez que los conectes.
- **Comparador instantáneo `A | B`:** alterna en 1 clic entre dos configuraciones en memoria sin guardar, y usa **`A→B` / `B→A`** para copiar una sobre otra antes de afinar detalles.
- **Importar / Exportar (`↑` / `↓`):** exporta tu preset completo a `.json` o importa archivos `.json` de `eqWinMusic` y perfiles paramétricos `.txt` estándar de **EqualizerAPO / AutoEq / Oratory1990**.

---

## 6. App Mixer, Modo Vertical y Atajos Globales

- **Pestaña `App Mixer`:** ajusta el volumen o silencia individualmente cualquier aplicación de Windows con medidores VU en tiempo real.
- **Modo Rack Vertical compacto:** si angostas la ventana (`< 840 px`, por ejemplo acoplándola a un costado con Windows Snap), pasa automáticamente a una sola columna donde cada módulo del rack se despliega/pliega con el botón **`Tune ▾ / Hide ▴`**.
- **Atajos Globales de Teclado** *(funcionan incluso con la ventana oculta en el System Tray)*:
  | Atajo | Acción |
  | :--- | :--- |
  | `Ctrl + Alt + E` | Activar / desactivar **Master Bypass** |
  | `Ctrl + Alt + B` | Encender / apagar **Epicenter Bass** |
  | `Ctrl + Alt + W` | Mostrar / ocultar ventana de `eqWinMusic` |

---

## 7. Actualizaciones Automáticas y Diagnóstico (`ⓘ Info`)

Haz clic en el botón **`ⓘ Info`** en la esquina inferior derecha para ver:
- Ruta activa de audio, frecuencia de muestreo (`44.1 / 48 kHz`), resolución FFT (`4096-pt`) y latencia medida en milisegundos.
- Guía rápida de atajos globales.
- Botón **`Check for Updates`:** `eqWinMusic` también verifica actualizaciones firmadas automáticamente al abrir y te avisa cuando exista una nueva versión en GitHub Releases para actualizar y reiniciar en 1 clic.
