.PHONY: build install dev test clean check

BINARY = cdd-voice
INSTALL_DIR = $(HOME)/.local/bin

## Build release binary
build:
	cargo build --release
	@echo "Binary: target/release/$(BINARY)"

## Build debug binary (faster compile, slower runtime)
dev:
	cargo build
	cargo run -- --help

## Install binary to ~/.local/bin
install: build
	@mkdir -p $(INSTALL_DIR)
	cp target/release/$(BINARY) $(INSTALL_DIR)/$(BINARY)
	@echo "Installed to $(INSTALL_DIR)/$(BINARY)"

## Run tests
test:
	cargo test

## Check compilation without linking
check:
	cargo check

## Clean build artifacts
clean:
	cargo clean

## Run with microphone capture (debug build for faster iteration)
run:
	cargo run -- --output json

## Enroll a speaker (usage: make enroll NAME=Alice)
enroll:
	cargo run -- --enroll "$(NAME)"

## List enrolled speakers
list-speakers:
	cargo run -- --speakers

## Transcribe a WAV file (usage: make transcribe WAV=/path/to/file.wav)
transcribe:
	cargo run -- --transcribe "$(WAV)" --output json

## Show help
help:
	cargo run -- --help
