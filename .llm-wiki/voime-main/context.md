### Define OfflineRecognizerConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizerConfig.html?search=

The OfflineRecognizerConfig struct serves as the primary configuration container for offline speech recognition. It encapsulates feature extraction, model architecture, language modeling, and various decoding heuristics.

```rust
pub struct OfflineRecognizerConfig {
    pub feat_config: FeatureConfig,
    pub model_config: OfflineModelConfig,
    pub lm_config: OfflineLMConfig,
    pub decoding_method: Option<String>,
    pub max_active_paths: i32,
    pub hotwords_file: Option<String>,
    pub hotwords_score: f32,
    pub rule_fsts: Option<String>,
    pub rule_fars: Option<String>,
    pub blank_penalty: f32,
    pub hr: HomophoneReplacerConfig,
}
```

--------------------------------

### Define OfflineModelConfig Struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineModelConfig.html

Defines the OfflineModelConfig struct in Rust, which holds configuration parameters for various offline Automatic Speech Recognition (ASR) models. It includes fields for different model architectures (Transducer, Paraformer, CTC variants, Whisper, etc.), tokenization, threading, debugging, and provider-specific settings.

```rust
pub struct OfflineModelConfig {
    pub transducer: OfflineTransducerModelConfig,
    pub paraformer: OfflineParaformerModelConfig,
    pub nemo_ctc: OfflineNemoEncDecCtcModelConfig,
    pub whisper: OfflineWhisperModelConfig,
    pub tdnn: OfflineTdnnModelConfig,
    pub sense_voice: OfflineSenseVoiceModelConfig,
    pub moonshine: OfflineMoonshineModelConfig,
    pub fire_red_asr: OfflineFireRedAsrModelConfig,
    pub dolphin: OfflineDolphinModelConfig,
    pub zipformer_ctc: OfflineZipformerCtcModelConfig,
    pub canary: OfflineCanaryModelConfig,
    pub wenet_ctc: OfflineWenetCtcModelConfig,
    pub omnilingual: OfflineOmnilingualAsrCtcModelConfig,
    pub medasr: OfflineMedAsrCtcModelConfig,
    pub funasr_nano: OfflineFunASRNanoModelConfig,
    pub fire_red_asr_ctc: OfflineFireRedAsrCtcModelConfig,
    pub tokens: Option<String>,
    pub num_threads: i32,
    pub debug: bool,
    pub provider: Option<String>,
    pub model_type: Option<String>,
    pub modeling_unit: Option<String>,
    pub bpe_vocab: Option<String>,
    pub telespeech_ctc: Option<String>,
}
```

--------------------------------

### Get Number of Speakers from OfflineTts in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTts.html?search=std%3A%3Avec

A method to query the number of available speakers for the `OfflineTts` instance. It returns an `i32` indicating the count.

```rust
pub fn num_speakers(&self) -> i32
```

--------------------------------

### Define OnlineRecognizerConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizerConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

The OnlineRecognizerConfig struct contains 16 fields used to configure the online speech recognition engine, including feature extraction, model configuration, and various decoding and endpointing rules.

```rust
pub struct OnlineRecognizerConfig {
    pub feat_config: FeatureConfig,
    pub model_config: OnlineModelConfig,
    pub decoding_method: Option<String>,
    pub max_active_paths: i32,
    pub enable_endpoint: bool,
    pub rule1_min_trailing_silence: f32,
    pub rule2_min_trailing_silence: f32,
    pub rule3_min_utterance_length: f32,
    pub hotwords_file: Option<String>,
    pub hotwords_score: f32,
    pub ctc_fst_decoder_config: OnlineCtcFstDecoderConfig,
    pub rule_fsts: Option<String>,
    pub rule_fars: Option<String>,
    pub blank_penalty: f32,
    pub hotwords_buf: Option<Vec<u8>>,
    pub hr: HomophoneReplacerConfig,
}
```

--------------------------------

### Initialize VoiceActivityDetector in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html

Demonstrates how to instantiate the VoiceActivityDetector using a configuration object and a buffer size. This is the primary entry point for setting up the VAD engine.

```rust
pub fn create(config: &VadModelConfig, buffer_size_in_seconds: f32) -> Option<Self>
```

--------------------------------

### Generic Trait Implementations for SpeechSegment in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html?search=

Showcases various blanket trait implementations for `SpeechSegment`, enabling it to work with generic Rust features like `Any`, `Borrow`, `From`, `Into`, `TryFrom`, and `TryInto`. These allow for type introspection and flexible data conversion.

```rust
impl<T> Any for T
where T: 'static + ?Sized,
Source
```

```rust
fn type_id(&self) -> TypeId
```

```rust
impl<T> Borrow<T> for T
where T: ?Sized,
Source
```

```rust
fn borrow(&self) -> &T
```

```rust
impl<T> BorrowMut<T> for T
where T: ?Sized,
Source
```

```rust
fn borrow_mut(&mut self) -> &mut T
```

```rust
impl<T> From<T> for T
Source
```

```rust
fn from(t: T) -> T
```

```rust
impl<T, U> Into<U> for T
where U: From<T>,
Source
```

```rust
fn into(self) -> U
```

```rust
impl<T, U> TryFrom<U> for T
where U: Into<T>,
Source
```

```rust
type Error = Infallible
```

```rust
fn try_from(value: U) -> Result<T, <T as TryFrom<U>>::Error>
```

```rust
impl<T, U> TryInto<U> for T
where U: TryFrom<T>,
Source
```

```rust
type Error = <U as TryFrom<T>>::Error
```

```rust
fn try_into(self) -> Result<U, <U as TryFrom<T>>::Error>
```

--------------------------------

### Define OfflineTransducerModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTransducerModelConfig.html

The OfflineTransducerModelConfig struct holds optional paths to the encoder, decoder, and joiner model components required for offline transducer-based speech recognition.

```rust
pub struct OfflineTransducerModelConfig {
    pub encoder: Option<String>,
    pub decoder: Option<String>,
    pub joiner: Option<String>,
}
```

--------------------------------

### Define OfflineOmnilingualAsrCtcModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineOmnilingualAsrCtcModelConfig.html?search=

Defines the configuration structure for omnilingual ASR CTC models, containing an optional model field.

```rust
pub struct OfflineOmnilingualAsrCtcModelConfig {
    pub model: Option<String>,
}
```

--------------------------------

### Implement Default for OfflineFunASRNanoModelConfig in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineFunASRNanoModelConfig.html?search=

Provides a default value for `OfflineFunASRNanoModelConfig` using the `Default` trait. This simplifies initialization by offering a sensible set of default parameters for the ASR model configuration.

```rust
impl Default for OfflineFunASRNanoModelConfig {
    fn default() -> Self {
        // Implementation details for default value
    }
}
```

--------------------------------

### Define OfflineFireRedAsrModelConfig struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineFireRedAsrModelConfig.html?search=

The OfflineFireRedAsrModelConfig struct holds optional paths for the encoder and decoder components of the FireRed ASR model. It is designed to be used for configuring offline speech recognition tasks.

```rust
pub struct OfflineFireRedAsrModelConfig {
    pub encoder: Option<String>,
    pub decoder: Option<String>,
}
```

--------------------------------

### VadModelConfig Struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VadModelConfig.html?search=

Defines the configuration for Voice Activity Detection (VAD) models within the sherpa-onnx library. It allows customization of different VAD backends and general model parameters.

```APIDOC
## Struct VadModelConfig

### Description
Configuration for Voice Activity Detection (VAD) models.

### Fields
- **silero_vad** (SileroVadModelConfig) - Configuration for the Silero VAD model.
- **ten_vad** (TenVadModelConfig) - Configuration for the Ten YAD model.
- **sample_rate** (i32) - The sample rate for the audio input.
- **num_threads** (i32) - The number of threads to use for processing.
- **provider** (Option<String>) - Optional inference provider (e.g., "cpu", "cuda").
- **debug** (bool) - Enables debug logging if set to true.

### Trait Implementations
- **Clone**: Allows creating a copy of `VadModelConfig`.
- **Debug**: Enables formatting `VadModelConfig` for debugging.
- **Default**: Provides a default configuration for `VadModelConfig`.
```

--------------------------------

### Define OfflineSenseVoiceModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineSenseVoiceModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

The OfflineSenseVoiceModelConfig struct holds configuration options for offline speech models. It includes optional fields for the model path and language, and a boolean flag to enable or disable Inverse Text Normalization (ITN).

```rust
pub struct OfflineSenseVoiceModelConfig {
    pub model: Option<String>,
    pub language: Option<String>,
    pub use_itn: bool,
}
```

--------------------------------

### Define OfflineFireRedAsrCtcModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineFireRedAsrCtcModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

The OfflineFireRedAsrCtcModelConfig struct is used to hold configuration parameters for ASR models. It contains a single optional field 'model' which represents the path or identifier for the model file.

```rust
pub struct OfflineFireRedAsrCtcModelConfig {
    pub model: Option<String>,
}
```

--------------------------------

### Retrieve OfflineTts metadata

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTts.html?search=u32+-%3E+bool

Methods to retrieve the sample rate and the number of speakers supported by the current OfflineTts instance.

```rust
pub fn sample_rate(&self) -> i32;
pub fn num_speakers(&self) -> i32;
```

--------------------------------

### Define OfflineRecognizer struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizer.html?search=

The core structure used for offline speech recognition tasks within the sherpa-onnx library.

```rust
pub struct OfflineRecognizer { /* private fields */ }
```

--------------------------------

### Define OfflineTtsConfig Struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTtsConfig.html?search=

Defines the OfflineTtsConfig struct used for configuring offline Text-to-Speech models. It includes fields for model configuration, optional rule files, maximum sentences, and silence scaling.

```rust
pub struct OfflineTtsConfig {
    pub model: OfflineTtsModelConfig,
    pub rule_fsts: Option<String>,
    pub max_num_sentences: i32,
    pub rule_fars: Option<String>,
    pub silence_scale: f32,
}
```

--------------------------------

### Sherpa-ONNX GenerationConfig Struct Definition (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.GenerationConfig.html?search=std%3A%3Avec

Defines the GenerationConfig struct used for configuring text-to-speech generation. It includes parameters for silence scaling, speech speed, speaker ID, reference audio and text, and generation steps. The `extra` field allows for additional custom configurations.

```rust
pub struct GenerationConfig {
    pub silence_scale: f32,
    pub speed: f32,
    pub sid: i32,
    pub reference_audio: Option<Vec<f32>>,
    pub reference_sample_rate: i32,
    pub reference_text: Option<String>,
    pub num_steps: i32,
    pub extra: Option<HashMap<String, Value>>,
}

```

--------------------------------

### Define OfflineStream struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineStream.html?search=u32+-%3E+bool

The OfflineStream struct represents the primary interface for offline audio processing. It encapsulates private fields used for managing the recognition stream.

```rust
pub struct OfflineStream { /* private fields */ }
```

--------------------------------

### OfflineTransducerModelConfig

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTransducerModelConfig.html?search=std%3A%3Avec

Configuration for an offline Transducer model in Sherpa-ONNX. This struct holds optional paths to the encoder, decoder, and joiner models.

```APIDOC
## Struct OfflineTransducerModelConfig

### Description
Configuration for an offline Transducer model in Sherpa-ONNX. This struct holds optional paths to the encoder, decoder, and joiner models.

### Fields

- **encoder** (`Option<String>`) - Optional path to the encoder model file.
- **decoder** (`Option<String>`) - Optional path to the decoder model file.
- **joiner** (`Option<String>`) - Optional path to the joiner model file.

### Methods

- **`clone(&self) -> OfflineTransducerModelConfig`**: Returns a duplicate of the value.
- **`clone_from(&mut self, source: &Self)`**: Performs copy-assignment from `source`.
- **`fmt(&self, f: &mut Formatter<'_>) -> Result`**: Formats the value using the given formatter.
- **`default() -> OfflineTransducerModelConfig`**: Returns the default value for the type.

### Trait Implementations

- **`Clone`**: Allows creating a copy of `OfflineTransducerModelConfig`.
- **`Debug`**: Allows the struct to be formatted for debugging.
- **`Default`**: Provides a default instance of `OfflineTransducerModelConfig`.
```

--------------------------------

### Process Audio Streams with OnlineRecognizer in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=

Functions for decoding audio data from one or multiple streams. The decode method processes a single stream, while decode_multiple_streams handles an array of streams.

```rust
pub fn decode(&self, stream: &OnlineStream)
pub fn decode_multiple_streams(&self, streams: &[&OnlineStream])
```

--------------------------------

### Define OfflineMedAsrCtcModelConfig Struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineMedAsrCtcModelConfig.html?search=

Defines the configuration structure for offline medical ASR models. It contains an optional string field for the model path.

```rust
pub struct OfflineMedAsrCtcModelConfig {
    pub model: Option<String>,
}
```

--------------------------------

### Manage Audio Streams with OnlineRecognizer in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=

Methods for creating and managing audio streams associated with an OnlineRecognizer. This includes creating a default stream or a stream with specified hotwords.

```rust
pub fn create_stream(&self) -> OnlineStream
pub fn create_stream_with_hotwords(&self, hotwords: &str) -> OnlineStream
```

--------------------------------

### Define GenerationConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.GenerationConfig.html

The GenerationConfig struct holds essential parameters for controlling audio generation models. It includes fields for silence scaling, playback speed, speaker ID, and optional reference inputs for advanced generation features.

```rust
pub struct GenerationConfig {
    pub silence_scale: f32,
    pub speed: f32,
    pub sid: i32,
    pub reference_audio: Option<Vec<f32>>,
    pub reference_sample_rate: i32,
    pub reference_text: Option<String>,
    pub num_steps: i32,
    pub extra: Option<HashMap<String, Value>>,
}
```

--------------------------------

### Retrieve Recognition Results in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=

A method to fetch the recognition results for a given audio stream. It returns an Option<RecognizerResult>, providing the recognized text or None if no result is available.

```rust
pub fn get_result(&self, stream: &OnlineStream) -> Option<RecognizerResult>
```

--------------------------------

### Define OnlineRecognizer Struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=

Defines the OnlineRecognizer struct, which is a core component for real-time speech recognition. It encapsulates the necessary state and configuration for processing audio streams.

```rust
pub struct OnlineRecognizer { /* private fields */ }
```

--------------------------------

### Decode Audio Streams in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizer.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Functions for decoding audio data using an OfflineRecognizer. It supports decoding a single stream or multiple streams concurrently.

```rust
pub fn decode(&self, stream: &OfflineStream)
```

```rust
pub fn decode_multiple_streams(&self, streams: &[&OfflineStream])
```

--------------------------------

### Flush VoiceActivityDetector (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Flushes any remaining buffered audio data and processes it for voice activity detection. This is typically called at the end of an audio stream.

```rust
pub fn flush(&self)
```

--------------------------------

### Get Front Speech Segment (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Returns an Option containing a reference to the front SpeechSegment without removing it from the VoiceActivityDetector. Returns None if the detector is empty.

```rust
pub fn front(&self) -> Option<SpeechSegment>
```

--------------------------------

### Define VadModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VadModelConfig.html?search=std%3A%3Avec

The VadModelConfig struct holds the configuration for VAD models in the sherpa-onnx library. It includes specific configurations for Silero and Ten VAD models, as well as global settings like sample rate, thread count, and execution provider.

```rust
pub struct VadModelConfig {
    pub silero_vad: SileroVadModelConfig,
    pub ten_vad: TenVadModelConfig,
    pub sample_rate: i32,
    pub num_threads: i32,
    pub provider: Option<String>,
    pub debug: bool,
}
```

--------------------------------

### OnlineRecognizerConfig Structure

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizerConfig.html?search=std%3A%3Avec

Details the configuration parameters for an online speech recognizer in Sherpa-ONNX.

```APIDOC
## Struct OnlineRecognizerConfig

### Description
Configuration for an online speech recognizer.

### Fields

- **feat_config** (FeatureConfig) - Required - Configuration for feature extraction.
- **model_config** (OnlineModelConfig) - Required - Configuration for the online speech model.
- **decoding_method** (Option<String>) - Optional - Specifies the decoding method. Options include `greedy_search` or `modified_beam_search`.
- **max_active_paths** (i32) - Optional - Used only when `decoding_method` is `modified_beam_search`. Controls the maximum number of active paths.
- **enable_endpoint** (bool) - Optional - Enables or disables endpoint detection.
- **rule1_min_trailing_silence** (f32) - Optional - Minimum trailing silence duration for rule 1 endpoint detection.
- **rule2_min_trailing_silence** (f32) - Optional - Minimum trailing silence duration for rule 2 endpoint detection.
- **rule3_min_utterance_length** (f32) - Optional - Minimum utterance length for rule 3 endpoint detection.
- **hotwords_file** (Option<String>) - Optional - Path to a file containing hotwords.
- **hotwords_score** (f32) - Optional - Score threshold for hotword detection.
- **ctc_fst_decoder_config** (OnlineCtcFstDecoderConfig) - Optional - Configuration for the CTC FST decoder.
- **rule_fsts** (Option<String>) - Optional - String representing the FST rules.
- **rule_fars** (Option<String>) - Optional - String representing the FAR rules.
- **blank_penalty** (f32) - Optional - Penalty applied to the blank symbol.
- **hotwords_buf** (Option<Vec<u8>>) - Optional - Buffer containing hotwords data.
- **hr** (HomophoneReplacerConfig) - Optional - Configuration for homophone replacement.

### Methods

- **default()** -> `OnlineRecognizerConfig`
  Returns the default configuration for `OnlineRecognizerConfig`.

- **clone(&self)** -> `OnlineRecognizerConfig`
  Returns a duplicate of the configuration.

- **clone_from(&mut self, source: &Self)**
  Performs copy-assignment from a source configuration.

### Trait Implementations

- **Clone**: Allows cloning of `OnlineRecognizerConfig` instances.
- **Debug**: Enables debugging output for `OnlineRecognizerConfig`.
- **Default**: Provides a default constructor for `OnlineRecognizerConfig`.
```

--------------------------------

### Define OfflineTts Struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTts.html?search=std%3A%3Avec

Defines the structure for OfflineTts, which is used for offline text-to-speech generation. It contains private fields and is part of the sherpa_onnx crate.

```rust
pub struct OfflineTts { /* private fields */ }
```

--------------------------------

### Create VoiceActivityDetector Instance (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Creates a new instance of VoiceActivityDetector. It requires a VadModelConfig and a buffer size in seconds. Returns an Option<Self> which might be None if creation fails.

```rust
pub fn create( config: &VadModelConfig, buffer_size_in_seconds: f32, ) -> Option<Self>
```

--------------------------------

### OfflineOmnilingualAsrCtcModelConfig

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineOmnilingualAsrCtcModelConfig.html

Configuration for an offline omnilingual ASR CTC model.

```APIDOC
## Struct OfflineOmnilingualAsrCtcModelConfig

### Description
Configuration for an offline omnilingual ASR CTC model.

### Fields
- **model** (`Option<String>`) - Optional path to the model file.

### Example
```json
{
  "model": "path/to/your/model.onnx"
}
```

### Default Value
```json
{
  "model": null
}
```
```

--------------------------------

### Define OfflineZipformerCtcModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineZipformerCtcModelConfig.html?search=

The OfflineZipformerCtcModelConfig struct holds the configuration for an offline Zipformer CTC model. It contains an optional string field representing the model path.

```rust
pub struct OfflineZipformerCtcModelConfig {
    pub model: Option<String>,
}
```

--------------------------------

### Control and Query Stream State in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=

Utilities for resetting a stream's state and checking its status. is_endpoint determines if the current audio segment marks the end of speech, and is_ready checks if the recognizer is prepared for new input.

```rust
pub fn reset(&self, stream: &OnlineStream)
pub fn is_endpoint(&self, stream: &OnlineStream) -> bool
pub fn is_ready(&self, stream: &OnlineStream) -> bool
```

--------------------------------

### Define OfflineWenetCtcModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineWenetCtcModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Defines the configuration structure for offline Wenet CTC models. It contains an optional string field to specify the path to the model file.

```rust
pub struct OfflineWenetCtcModelConfig {
    pub model: Option<String>,
}
```

--------------------------------

### Pop Speech Segment (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Removes and returns the oldest detected SpeechSegment from the VoiceActivityDetector. The return type is not specified in the provided snippet.

```rust
pub fn pop(&self)
```

--------------------------------

### Initialize OnlineRecognizer

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Defines the OnlineRecognizer structure used for speech recognition tasks. It includes methods for creating recognizer instances and managing audio streams.

```rust
pub struct OnlineRecognizer { /* private fields */ }

impl OnlineRecognizer {
    pub fn create(config: &OnlineRecognizerConfig) -> Option<Self> { /* ... */ }
    pub fn create_stream(&self) -> OnlineStream { /* ... */ }
    pub fn decode(&self, stream: &OnlineStream) { /* ... */ }
    pub fn get_result(&self, stream: &OnlineStream) -> Option<RecognizerResult> { /* ... */ }
}
```

--------------------------------

### OfflineFunASRNanoModelConfig Struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineFunASRNanoModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Configuration for an offline ASR nano model in Sherpa-ONNX.

```APIDOC
## Struct OfflineFunASRNanoModelConfig

### Description
Configuration for an offline ASR nano model in Sherpa-ONNX.

### Fields

- **encoder_adaptor** (Option<String>) - Path to the encoder adaptor model.
- **llm** (Option<String>) - Path to the LLM model.
- **embedding** (Option<String>) - Path to the embedding model.
- **tokenizer** (Option<String>) - Path to the tokenizer model.
- **system_prompt** (Option<String>) - System prompt for the LLM.
- **user_prompt** (Option<String>) - User prompt for the LLM.
- **max_new_tokens** (i32) - Maximum number of new tokens to generate.
- **temperature** (f32) - Temperature for sampling.
- **top_p** (f32) - Top-p (nucleus) sampling parameter.
- **seed** (i32) - Random seed for reproducibility.
- **language** (Option<String>) - Language code for the model.
- **itn** (i32) - Inverse Text Normalization flag (1 for enabled, 0 for disabled).
- **hotwords** (Option<String>) - Comma-separated list of hotwords.

### Trait Implementations

- **Clone**: Allows creating a duplicate of the configuration.
- **Debug**: Enables debugging output for the configuration.
- **Default**: Provides a default configuration.

### Auto Trait Implementations

- Freeze
- RefUnwindSafe
- Send
- Sync
- Unpin
- UnsafeUnpin
- UnwindSafe

### Blanket Implementations

- Any
- Borrow<T>
- BorrowMut<T>
- CloneToUninit (experimental, nightly-only)
- From<T>
- Into<U>
- ToOwned
- TryFrom<U>
- TryInto<U>
```

--------------------------------

### Access SpeechSegment properties in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html

Demonstrates the public methods available on the SpeechSegment struct to retrieve metadata and audio data. These methods allow access to the start time, the raw audio samples as a slice, and the segment index.

```Rust
pub fn start(&self) -> i32;
pub fn samples(&self) -> &[f32];
pub fn n(&self) -> i32;
```

--------------------------------

### Define OfflineRecognizerResult struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizerResult.html

Defines the data structure used to hold speech recognition results. It includes the transcribed text, tokenized output, and optional timing information for each token.

```rust
pub struct OfflineRecognizerResult {
    pub text: String,
    pub tokens: Vec<String>,
    pub timestamps: Option<Vec<f32>>,
    pub durations: Option<Vec<f32>>,
}
```

--------------------------------

### Define OfflineLMConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineLMConfig.html?search=

The OfflineLMConfig struct holds the configuration for an offline language model. It includes an optional path to the model file and a floating-point scale factor.

```rust
pub struct OfflineLMConfig {
    pub model: Option<String>,
    pub scale: f32,
}
```

--------------------------------

### Manage OnlineStream audio processing in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineStream.html

Demonstrates the core functionality of the OnlineStream struct, including accepting audio waveform data and signaling the completion of the input stream. These methods are essential for real-time speech recognition pipelines.

```rust
use sherpa_onnx::OnlineStream;

// Assuming an existing OnlineStream instance
let stream: OnlineStream = /* ... */;

// Accept audio samples at a specific sample rate
let samples: Vec<f32> = vec![0.0, 0.1, -0.1];
stream.accept_waveform(16000, &samples);

// Signal that no more audio will be provided
stream.input_finished();
```

--------------------------------

### Implement Default for OfflineTransducerModelConfig in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTransducerModelConfig.html?search=std%3A%3Avec

Provides a `Default` trait implementation for `OfflineTransducerModelConfig`, allowing the creation of a default configuration. This is useful for initializing the struct with standard values.

```rust
impl Default for OfflineTransducerModelConfig {
    fn default() -> OfflineTransducerModelConfig {
        // ... implementation details ...
    }
}
```

--------------------------------

### Accept Waveform Data (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Accepts a slice of f32 samples representing audio waveform data for processing by the VoiceActivityDetector.

```rust
pub fn accept_waveform(&self, samples: &[f32])
```

--------------------------------

### OfflineFireRedAsrCtcModelConfig Struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineFireRedAsrCtcModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Configuration object for initializing the Offline FireRed ASR CTC model.

```APIDOC
## Struct OfflineFireRedAsrCtcModelConfig

### Description
Represents the configuration settings required to load and utilize an Offline FireRed ASR CTC model.

### Fields
- **model** (Option<String>) - Optional - The path or identifier for the model file to be loaded.

### Request Example
{
  "model": "/path/to/model.onnx"
}

### Trait Implementations
- **Clone**: Supports cloning the configuration object.
- **Debug**: Supports debug formatting.
- **Default**: Provides a default configuration instance.
```

--------------------------------

### Define OnlineModelConfig Struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineModelConfig.html?search=u32+-%3E+bool

Defines the `OnlineModelConfig` struct in Rust, which holds configuration parameters for different online speech recognition models. It includes fields for transducer, paraformer, zipformer2_ctc, nemo_ctc, t_one_ctc models, along with token paths, thread count, provider, debug mode, and model/modeling unit information.

```rust
pub struct OnlineModelConfig {
    pub transducer: OnlineTransducerModelConfig,
    pub paraformer: OnlineParaformerModelConfig,
    pub zipformer2_ctc: OnlineZipformer2CtcModelConfig,
    pub nemo_ctc: OnlineNemoCtcModelConfig,
    pub t_one_ctc: OnlineToneCtcModelConfig,
    pub tokens: Option<String>,
    pub num_threads: i32,
    pub provider: Option<String>,
    pub debug: bool,
    pub model_type: Option<String>,
    pub modeling_unit: Option<String>,
    pub bpe_vocab: Option<String>,
    pub tokens_buf: Option<Vec<u8>>,
}

```

--------------------------------

### Define SileroVadModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SileroVadModelConfig.html?search=

Defines the configuration structure for Silero VAD models. It contains parameters for model path, sensitivity thresholds, and various duration constraints for speech and silence detection.

```rust
pub struct SileroVadModelConfig {
    pub model: Option<String>,
    pub threshold: f32,
    pub min_silence_duration: f32,
    pub min_speech_duration: f32,
    pub window_size: i32,
    pub max_speech_duration: f32,
}
```

--------------------------------

### SpeechSegment Methods (start, samples, n) in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html?search=

Provides public methods to access data within a SpeechSegment. `start()` returns the starting point, `samples()` returns a slice of audio samples, and `n()` returns the number of samples.

```rust
pub fn start(&self) -> i32
```

```rust
pub fn samples(&self) -> &[f32]
```

```rust
pub fn n(&self) -> i32
```

--------------------------------

### OfflineTdnnModelConfig Structure

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTdnnModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Configuration object for defining the path to the offline TDNN model file.

```APIDOC
## OfflineTdnnModelConfig

### Description
Represents the configuration required to load an offline TDNN model. This structure is used to specify the model path for speech recognition tasks.

### Method
N/A (Rust Struct)

### Endpoint
N/A

### Parameters
#### Request Body
- **model** (Option<String>) - Optional - The file path to the TDNN model file. If not provided, the default model configuration will be used.

### Request Example
{
  "model": "/path/to/model.onnx"
}

### Response
#### Success Response (200)
- **model** (Option<String>) - The configured path to the model file.

#### Response Example
{
  "model": "/path/to/model.onnx"
}
```

--------------------------------

### Clear VoiceActivityDetector (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Clears all data and resets the state of the VoiceActivityDetector.

```rust
pub fn clear(&self)
```

--------------------------------

### Implement Default for OfflineTransducerModelConfig in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTransducerModelConfig.html?search=

Implements the `Default` trait for the `OfflineTransducerModelConfig` struct, providing a default value for the struct. This allows creating an instance with default configurations.

```rust
impl Default for OfflineTransducerModelConfig {
    fn default() -> OfflineTransducerModelConfig
}
```

--------------------------------

### OfflineFireRedAsrModelConfig Struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineFireRedAsrModelConfig.html?search=u32+-%3E+bool

Configuration structure for initializing an Offline FireRed ASR model in sherpa-onnx.

```APIDOC
## OfflineFireRedAsrModelConfig

### Description
Represents the configuration required to load an Offline FireRed Automatic Speech Recognition (ASR) model. It specifies the paths to the encoder and decoder components.

### Parameters
#### Request Body
- **encoder** (Option<String>) - Optional - Path to the encoder model file.
- **decoder** (Option<String>) - Optional - Path to the decoder model file.

### Request Example
{
  "encoder": "/path/to/encoder.onnx",
  "decoder": "/path/to/decoder.onnx"
}

### Response
#### Success Response (200)
- **OfflineFireRedAsrModelConfig** (Object) - The initialized configuration object.

#### Response Example
{
  "encoder": "/path/to/encoder.onnx",
  "decoder": "/path/to/decoder.onnx"
}
```

--------------------------------

### Manage OfflineRecognizer lifecycle and streams

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizer.html?search=

Methods for creating an instance of the recognizer, generating audio streams, and executing decoding processes on single or multiple streams.

```rust
pub fn create(config: &OfflineRecognizerConfig) -> Option<Self>
pub fn create_stream(&self) -> OfflineStream
pub fn create_stream_with_hotwords(&self, hotwords: &str) -> OfflineStream
pub fn decode(&self, stream: &OfflineStream)
pub fn decode_multiple_streams(&self, streams: &[&OfflineStream])
```

--------------------------------

### Define OfflineWhisperModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineWhisperModelConfig.html

The OfflineWhisperModelConfig struct defines the configuration parameters for initializing an offline Whisper model. It includes optional paths for model components and flags for controlling timestamp generation and padding.

```rust
pub struct OfflineWhisperModelConfig {
    pub encoder: Option<String>,
    pub decoder: Option<String>,
    pub language: Option<String>,
    pub task: Option<String>,
    pub tail_paddings: i32,
    pub enable_token_timestamps: bool,
    pub enable_segment_timestamps: bool,
}
```

--------------------------------

### POST /offline_recognizer

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/index.html?search=u32+-%3E+bool

Initializes and processes audio using the OfflineRecognizer.

```APIDOC
## POST /offline_recognizer

### Description
Initializes an offline speech recognizer with the provided configuration and processes audio input.

### Method
POST

### Endpoint
/offline_recognizer

### Request Body
- **config** (OfflineRecognizerConfig) - Required - Configuration object for the recognizer.
- **audio_data** (bytes) - Required - Raw audio samples to be processed.

### Response
#### Success Response (200)
- **result** (OfflineRecognizerResult) - The transcribed text and metadata.

#### Response Example
{
  "text": "hello world",
  "tokens": ["h", "e", "l", "l", "o", " ", "w", "o", "r", "l", "d"]
}
```

--------------------------------

### Define TenVadModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.TenVadModelConfig.html?search=

The TenVadModelConfig struct provides a configuration schema for VAD models. It includes fields for the model path, detection thresholds, and timing constraints for speech and silence segments.

```rust
pub struct TenVadModelConfig {
    pub model: Option<String>,
    pub threshold: f32,
    pub min_silence_duration: f32,
    pub min_speech_duration: f32,
    pub window_size: i32,
    pub max_speech_duration: f32,
}
```

--------------------------------

### OnlineRecognizer Initialization and Stream Management

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html

Methods for creating an OnlineRecognizer instance and managing audio streams for speech recognition.

```APIDOC
## POST /OnlineRecognizer/create

### Description
Creates a new instance of the OnlineRecognizer using the provided configuration.

### Method
POST

### Parameters
#### Request Body
- **config** (OnlineRecognizerConfig) - Required - The configuration object for the recognizer.

### Response
#### Success Response (200)
- **recognizer** (OnlineRecognizer) - The initialized recognizer instance.

---

## POST /OnlineRecognizer/create_stream

### Description
Initializes a new audio stream for the recognizer to process.

### Method
POST

### Parameters
#### Request Body
- **hotwords** (string) - Optional - Optional hotwords to improve recognition accuracy.

### Response
#### Success Response (200)
- **stream** (OnlineStream) - The created stream object.

---

## GET /OnlineRecognizer/get_result

### Description
Retrieves the current recognition result for a specific stream.

### Method
GET

### Parameters
#### Query Parameters
- **stream** (OnlineStream) - Required - The stream to fetch results from.

### Response
#### Success Response (200)
- **result** (RecognizerResult) - The current transcription result.
```

--------------------------------

### Define OfflineTtsModelConfig struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTtsModelConfig.html?search=

The OfflineTtsModelConfig struct serves as a central configuration object for offline TTS models. It encapsulates specific model configurations, execution parameters like thread count, and hardware provider settings.

```Rust
pub struct OfflineTtsModelConfig {
    pub vits: OfflineTtsVitsModelConfig,
    pub matcha: OfflineTtsMatchaModelConfig,
    pub kokoro: OfflineTtsKokoroModelConfig,
    pub kitten: OfflineTtsKittenModelConfig,
    pub zipvoice: OfflineTtsZipvoiceModelConfig,
    pub pocket: OfflineTtsPocketModelConfig,
    pub supertonic: OfflineTtsSupertonicModelConfig,
    pub num_threads: i32,
    pub debug: bool,
    pub provider: Option<String>,
}
```

--------------------------------

### Define SpeechSegment Struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html?search=

Defines the SpeechSegment struct, which likely holds audio segment data. It has private fields and is intended for internal use within the sherpa-onnx library.

```rust
pub struct SpeechSegment {
    /* private fields */ 
}
```

--------------------------------

### Define OfflineTtsKittenModelConfig Struct (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTtsKittenModelConfig.html

Defines the structure for configuring offline TTS kitten models. It includes optional fields for model paths, token paths, data directories, and a required field for length scale.

```rust
pub struct OfflineTtsKittenModelConfig {
    pub model: Option<String>,
    pub voices: Option<String>,
    pub tokens: Option<String>,
    pub data_dir: Option<String>,
    pub length_scale: f32,
}
```

--------------------------------

### Auto Trait Implementations for SpeechSegment in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html?search=std%3A%3Avec

Lists several auto trait implementations for SpeechSegment, indicating its safety and thread-safety characteristics. These include Freeze, RefUnwindSafe, and Unpin.

```rust
impl Freeze for SpeechSegment
impl RefUnwindSafe for SpeechSegment
impl !Send for SpeechSegment
impl !Sync for SpeechSegment
impl Unpin for SpeechSegment
impl UnsafeUnpin for SpeechSegment
impl UnwindSafe for SpeechSegment
```

--------------------------------

### OfflineDolphinModelConfig Struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineDolphinModelConfig.html?search=

Configuration for offline Dolphin models in Sherpa-ONNX. It allows specifying an optional model path.

```APIDOC
## Struct OfflineDolphinModelConfig

### Description
Configuration for offline Dolphin models in Sherpa-ONNX. It allows specifying an optional model path.

### Fields
*   **model** (`Option<String>`) - An optional string representing the path to the model file.
```

--------------------------------

### OfflineMedAsrCtcModelConfig Structure

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineMedAsrCtcModelConfig.html?search=std%3A%3Avec

Configuration object for defining the model path for Offline Medical ASR CTC models.

```APIDOC
## OfflineMedAsrCtcModelConfig

### Description
Represents the configuration settings for an Offline Medical ASR CTC model. This structure is used to specify the model file path.

### Fields
- **model** (Option<String>) - Optional - The path to the model file used for ASR inference.

### Request Example
{
  "model": "/path/to/model.onnx"
}

### Response
#### Success Response (200)
- **model** (Option<String>) - The configured model path.
```

--------------------------------

### Check if Voice Activity is Detected (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Returns a boolean indicating whether voice activity has been detected by the VoiceActivityDetector.

```rust
pub fn detected(&self) -> bool
```

--------------------------------

### OfflineWhisperModelConfig Structure

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineWhisperModelConfig.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

Configuration object for setting up an offline Whisper model, including paths to model files and processing options.

```APIDOC
## OfflineWhisperModelConfig

### Description
Configuration struct for initializing an offline Whisper model. Defines paths for model components and behavioral flags for transcription.

### Request Body
- **encoder** (Option<String>) - Optional - Path to the Whisper encoder model file.
- **decoder** (Option<String>) - Optional - Path to the Whisper decoder model file.
- **language** (Option<String>) - Optional - Language code for the model (e.g., "en", "fr").
- **task** (Option<String>) - Optional - Task type, usually "transcribe" or "translate".
- **tail_paddings** (i32) - Required - Number of tail paddings to apply.
- **enable_token_timestamps** (bool) - Required - Whether to enable token-level timestamps.
- **enable_segment_timestamps** (bool) - Required - Whether to enable segment-level timestamps.

### Request Example
{
  "encoder": "/path/to/encoder.onnx",
  "decoder": "/path/to/decoder.onnx",
  "language": "en",
  "task": "transcribe",
  "tail_paddings": 0,
  "enable_token_timestamps": false,
  "enable_segment_timestamps": false
}
```

--------------------------------

### Generate Audio with Configuration in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTts.html?search=std%3A%3Avec

Generates audio from text using a provided `GenerationConfig`. It supports an optional callback for progress updates. The callback receives generated audio samples and a progress value, and can be used to stop generation early.

```rust
pub fn generate_with_config<
    F,
>( &self,
    text: &str,
    config: &GenerationConfig,
    callback: Option<F>,
) -> Option<GeneratedAudio>
where
    F: FnMut(&[f32], f32) -> bool,

```

--------------------------------

### Define SpeechSegment struct in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html?search=Option%3CT%3E%2C+%28T+-%3E+U%29+-%3E+Option%3CU%3E

The SpeechSegment struct is used to represent a segment of speech data. It contains private fields and provides public methods to access segment metadata and audio samples.

```rust
pub struct SpeechSegment { /* private fields */ }

impl SpeechSegment {
    pub fn start(&self) -> i32 { /* ... */ }
    pub fn samples(&self) -> &[f32] { /* ... */ }
    pub fn n(&self) -> i32 { /* ... */ }
}
```

--------------------------------

### Implement Default for OnlineRecognizerConfig (Rust)

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizerConfig.html?search=

Provides a default configuration for OnlineRecognizerConfig, allowing instances to be created with sensible default values.

```rust
impl Default for OnlineRecognizerConfig {
    fn default() -> Self;
}

```

--------------------------------

### Process Audio Waveforms in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.VoiceActivityDetector.html

Shows how to feed audio samples into the detector and check for detected speech segments. The accept_waveform method processes input data, while detected and front allow retrieval of results.

```rust
let vad = VoiceActivityDetector::create(&config, 1.0).unwrap();
vad.accept_waveform(&samples);
if vad.detected() {
    if let Some(segment) = vad.front() {
        // Handle speech segment
    }
}
```

--------------------------------

### TenVadModelConfig Configuration

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.TenVadModelConfig.html?search=std%3A%3Avec

The TenVadModelConfig struct is used to initialize and tune the behavior of the VAD model, including thresholds and timing constraints.

```APIDOC
## TenVadModelConfig

### Description
Configuration structure for setting up a TenVad model instance. It controls the model path and various temporal thresholds for speech detection.

### Request Body
- **model** (Option<String>) - Optional - The path to the VAD model file.
- **threshold** (f32) - Required - The detection threshold for speech activity.
- **min_silence_duration** (f32) - Required - Minimum duration of silence to trigger a segment end.
- **min_speech_duration** (f32) - Required - Minimum duration of speech to trigger a segment start.
- **window_size** (i32) - Required - The size of the processing window.
- **max_speech_duration** (f32) - Required - The maximum allowed duration for a single speech segment.

### Request Example
{
  "model": "/path/to/model.onnx",
  "threshold": 0.5,
  "min_silence_duration": 0.2,
  "min_speech_duration": 0.1,
  "window_size": 512,
  "max_speech_duration": 10.0
}

### Response
#### Success Response (200)
- **status** (string) - Configuration successfully applied.
```

--------------------------------

### Generic Blanket Implementations for Any Type in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.SpeechSegment.html?search=std%3A%3Avec

Demonstrates blanket implementations for common traits like Any, Borrow, BorrowMut, From, Into, TryFrom, and TryInto. These are generic and apply to many types, including SpeechSegment.

```rust
impl<T> Any for T
where T: 'static + ?Sized,
fn type_id(&self) -> TypeId

impl<T> Borrow<T> for T
where T: ?Sized,
fn borrow(&self) -> &T

impl<T> BorrowMut<T> for T
where T: ?Sized,
fn borrow_mut(&mut self) -> &mut T

impl<T> From<T> for T
fn from(t: T) -> T

impl<T, U>
where U: From<T>,
fn into(self) -> U

impl<T, U>
where U: Into<T>,
type Error = Infallible
fn try_from(value: U) -> Result<T, <T as TryFrom<U>>::Error>

impl<T, U>
where U: TryFrom<T>,
type Error = <U as TryFrom<T>>::Error
fn try_into(self) -> Result<U, <U as TryFrom<T>>::Error>
```

--------------------------------

### Define OfflineTdnnModelConfig struct

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineTdnnModelConfig.html?search=

Defines the configuration structure for an offline TDNN model. It contains an optional string field to specify the model path.

```rust
pub struct OfflineTdnnModelConfig {
    pub model: Option<String>,
}
```

--------------------------------

### OfflineRecognizerConfig Structure

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizerConfig.html?search=std%3A%3Avec

Configuration object for setting up offline speech recognition, including feature extraction, model paths, and decoding strategies.

```APIDOC
## POST /offline-recognizer/config

### Description
Defines the configuration parameters for the offline speech recognition engine, including model architecture, language model integration, and decoding constraints.

### Method
POST

### Endpoint
/offline-recognizer/config

### Request Body
- **feat_config** (FeatureConfig) - Required - Configuration for audio feature extraction.
- **model_config** (OfflineModelConfig) - Required - Configuration for the offline model paths and settings.
- **lm_config** (OfflineLMConfig) - Optional - Configuration for the language model.
- **decoding_method** (String) - Optional - The decoding strategy (e.g., greedy_search, modified_beam_search).
- **max_active_paths** (i32) - Optional - Maximum number of active paths in beam search.
- **hotwords_file** (String) - Optional - Path to a file containing hotwords.
- **hotwords_score** (f32) - Optional - Boosting score for hotwords.
- **blank_penalty** (f32) - Optional - Penalty applied to the blank token during decoding.

### Request Example
{
  "feat_config": { "sample_rate": 16000 },
  "model_config": { "model_path": "/path/to/model.onnx" },
  "decoding_method": "greedy_search",
  "max_active_paths": 4
}

### Response
#### Success Response (200)
- **status** (string) - Configuration status.

#### Response Example
{
  "status": "success"
}
```

--------------------------------

### Create OnlineRecognizer Instance in Rust

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OnlineRecognizer.html?search=

Provides a constructor for creating an OnlineRecognizer instance. It takes an OnlineRecognizerConfig as input and returns an Option<Self>, indicating success or failure.

```rust
pub fn create(config: &OnlineRecognizerConfig) -> Option<Self>
```

--------------------------------

### OfflineRecognizerConfig Structure

Source: https://docs.rs/sherpa-onnx/latest/sherpa_onnx/struct.OfflineRecognizerConfig.html

Configuration object for setting up the offline speech recognition engine, including feature extraction, model paths, and decoding parameters.

```APIDOC
## OfflineRecognizerConfig

### Description
Defines the configuration parameters for the offline speech recognizer, including model architecture, feature extraction settings, and decoding strategies.

### Request Body
- **feat_config** (FeatureConfig) - Required - Configuration for audio feature extraction.
- **model_config** (OfflineModelConfig) - Required - Configuration for the underlying speech recognition model.
- **lm_config** (OfflineLMConfig) - Required - Configuration for the language model.
- **decoding_method** (Option<String>) - Optional - The method used for decoding (e.g., greedy_search, modified_beam_search).
- **max_active_paths** (i32) - Required - Maximum number of active paths in beam search.
- **hotwords_file** (Option<String>) - Optional - Path to a file containing hotwords to boost recognition accuracy.
- **hotwords_score** (f32) - Required - Scoring weight applied to hotwords.
- **rule_fsts** (Option<String>) - Optional - Path to FST rules for post-processing.
- **rule_fars** (Option<String>) - Optional - Path to FST archives.
- **blank_penalty** (f32) - Required - Penalty applied to the blank token during decoding.
- **hr** (HomophoneReplacerConfig) - Required - Configuration for homophone replacement.

### Request Example
{
  "feat_config": {},
  "model_config": {},
  "lm_config": {},
  "decoding_method": "greedy_search",
  "max_active_paths": 4,
  "hotwords_score": 1.5,
  "blank_penalty": 0.0
}
```