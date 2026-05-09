use cpal::traits::{DeviceTrait, HostTrait};

fn main() {
    let host = cpal::default_host();
    let dev = match host.default_input_device() {
        Some(d) => d,
        None => {
            eprintln!("No input device found");
            return;
        }
    };
    eprintln!("Device: {:?}", dev.description());
    match dev.supported_input_configs() {
        Ok(cfgs) => {
            for cfg in cfgs {
                eprintln!(
                    "  channels={} sample_rate={}-{} format={:?}",
                    cfg.channels(),
                    cfg.min_sample_rate(),
                    cfg.max_sample_rate(),
                    cfg.sample_format()
                );
            }
        }
        Err(e) => eprintln!("Error listing configs: {e}"),
    }
    match dev.default_input_config() {
        Ok(def) => eprintln!(
            "Default: channels={} sample_rate={} format={:?}",
            def.channels(),
            def.sample_rate(),
            def.sample_format()
        ),
        Err(e) => eprintln!("No default config: {e}"),
    }
}
