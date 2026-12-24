/// Base contract for real-time, zero-allocation audio processing stages.
pub trait AudioProcessor: Send {
    /// Prepares internal coefficients and states for a new stream format.
    fn prepare(&mut self, sample_rate: f64, channels: usize);

    /// Clears all internal filter/envelope state without reallocating memory.
    fn reset(&mut self);

    /// Processes an interleaved float32 audio block in-place on the real-time thread.
    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize);

    /// Enables or disables this processing stage.
    fn set_enabled(&mut self, enabled: bool);

    /// Reports whether this processing stage is currently enabled.
    fn is_enabled(&self) -> bool;
}
