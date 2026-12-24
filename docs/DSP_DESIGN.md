# Diseño del Motor DSP — eqWinMusic

Especificación técnica del procesamiento digital de señal (DSP) ejecutado dentro del APO nativo (`native/eqwin-apo`).

---

## 1. Formato de audio interno

Windows Audio Engine entrega los buffers al APO en formato **IEEE 754 float de 32 bits** (`WAVE_FORMAT_IEEE_FLOAT`), normalmente a 44.1 kHz, 48 kHz o 96 kHz, en disposición intercalada (*interleaved*) para 2 o más canales (estéreo y multicanal).

El procesamiento interno de coeficientes y estados de filtros utiliza **`double` (64 bits)** para evitar errores de cuantización y ruido de piso en frecuencias graves (20–80 Hz) con factores $Q$ altos, convirtiendo de vuelta a `float` (32 bits) al escribir la salida.

---

## 2. Cadena de procesamiento (Signal Chain)

Por cada bloque de muestras recibido en `APOProcess()`:

```text
Entrada (float32)
   │
   ▼
[1] Pre-amp / Volume Booster (ganancia lineal suavizada)
   │
   ▼
[2] Cascada de Filtros Biquad IIR (EQ Básico / 10 bandas / Paramétrico)
    • Soporta modo vinculado (L+R) o independiente (L / R)
   │
   ▼
[3] Balance L/R (atenuación suave por canal)
   │
   ▼
[4] Protección Anti-Clipping (Soft-Clipper / Lookahead Limiter opcional)
   │
   ▼
[5] Tap de Telemetría (copia lock-free al SPSC Ring Buffer para FFT/VU)
   │
   ▼
Salida (float32)
```

---

## 3. Filtros Biquad IIR

Se implementan según las fórmulas clásicas del **RBJ Audio EQ Cookbook** utilizando topología **Transposed Direct Form II (TDF-II)** por su excelente estabilidad numérica con coeficientes de punto flotante:

$$y[n] = b_0 x[n] + s_1$$
$$s_1 = b_1 x[n] - a_1 y[n] + s_2$$
$$s_2 = b_2 x[n] - a_2 y[n]$$

### Tipos de filtro soportados
- **Peaking EQ** (bandas paramétricas y bandas de EQ gráfico)
- **Low Shelf** y **High Shelf** (graves y agudos en modo Básico y Experto)
- **Low Pass** y **High Pass** (12 dB/oct por biquad; 24 dB/oct en cascada)
- **Notch** y **Band Pass**
- **All Pass** (reservado para ajustes de fase avanzados)

### Modos de usuario mapeados al mismo motor
- **Básico (3 bandas):** Low Shelf (100 Hz), Peaking (1 kHz), High Shelf (8 kHz).
- **Avanzado (10 bandas):** 10 filtros Peaking ISO estándar: `32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz` con $Q \approx 1.41$.
- **Experto (Paramétrico):** hasta 32–64 bandas configurables libremente (`freq`, `gain_db`, `q`, `type`, `channel_mask`, `enabled`).

---

## 4. Suavizado de parámetros (Anti-Zipper Noise)

Al mover sliders en tiempo real desde la UI, cambiar los coeficientes bruscamente genera chasquidos audibles. Estrategia adoptada:

- **Ganancia (Pre-amp / Balance):** rampa lineal o exponencial de ~10 ms por muestra (`one-pole smoother`).
- **Parámetros de Biquad:** recálculo seguro fuera de cambios abruptos o interpolación suave por bloque pequeño (sub-bloques de 32–64 muestras) y protección ante `NaN`/`Inf` (*denormal flushing* con `FTZ/DAZ`).
- **Bypass sin clics:** crossfade rápido (~5–10 ms) entre señal seca (*dry*) y procesada (*wet*) al activar o desactivar el ecualizador.

---

## 5. Protección Anti-Clipping

Al habilitar el **Volume Booster (>100 %)** o aplicar ganancias positivas fuertes en el EQ, las muestras pueden exceder el rango $[-1.0, +1.0]$.

- **Fase 1:** *Auto-preamp* sugerido (compensación negativa opcional basada en el pico máximo de la curva) + **soft clipper** suave tipo $\tanh$ a partir de $-0.5\text{ dBFS}$ con techo en $-0.1\text{ dBFS}$.
- **Fase 2:** limitador transparente de techo fijo (*brickwall peak limiter*) con ataque rápido y liberación adaptable.

---

## 6. Reglas de oro de audio en tiempo real

1. **Zero allocations** en el hilo de audio.
2. **Zero blocking locks** (`std::mutex` prohibido; solo `std::atomic` con `memory_order_acquire/release`).
3. **Zero exceptions** propagándose hacia `audiodg.exe` (compilar el núcleo DSP con manejo seguro y `noexcept`).
4. **Tests unitarios deterministas:** verificar respuesta en frecuencia (magnitud/fase con impulso unitario + FFT), estabilidad ante cambios rápidos de parámetros y ausencia de `NaN`/denormals antes de cargar cualquier versión en Windows Audio Engine.
