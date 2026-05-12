# All targets delegate to the workspace root so there is exactly ONE target/
# directory and no stale per-package builds.
WORKSPACE_ROOT := $(shell cd .. && pwd)
CARGO          := cargo
BINARY         := voime
INSTALL_DIR    := $(HOME)/.local/bin

.PHONY: build install dev test clean check run enroll list-speakers transcribe help

## Build release binary (output: <workspace>/target/release/voime)
build:
	cd $(WORKSPACE_ROOT) && $(CARGO) build -p $(BINARY) --release
	@echo "Binary: $(WORKSPACE_ROOT)/target/release/$(BINARY)"

## Build debug binary
dev:
	cd $(WORKSPACE_ROOT) && $(CARGO) build -p $(BINARY)
	@echo "Binary: $(WORKSPACE_ROOT)/target/debug/$(BINARY)"

## Install release binary to ~/.local/bin
install: build
	@mkdir -p $(INSTALL_DIR)
	cp $(WORKSPACE_ROOT)/target/release/$(BINARY) $(INSTALL_DIR)/$(BINARY)
	@echo "Installed to $(INSTALL_DIR)/$(BINARY)"

## Run all tests
test:
	cd $(WORKSPACE_ROOT) && $(CARGO) test -p $(BINARY)

## Check compilation without linking
check:
	cd $(WORKSPACE_ROOT) && $(CARGO) check -p $(BINARY)

## Clean build artifacts
clean:
	cd $(WORKSPACE_ROOT) && $(CARGO) clean -p $(BINARY)

## Run with microphone capture (debug build)
run:
	cd $(WORKSPACE_ROOT) && $(CARGO) run -p $(BINARY) -- --output json

## Enroll a speaker (usage: make enroll NAME=Alice)
enroll:
	cd $(WORKSPACE_ROOT) && $(CARGO) run -p $(BINARY) -- --enroll "$(NAME)"

## List enrolled speakers
list-speakers:
	cd $(WORKSPACE_ROOT) && $(CARGO) run -p $(BINARY) -- --speakers

## Transcribe a WAV file (usage: make transcribe WAV=/path/to/file.wav)
transcribe:
	cd $(WORKSPACE_ROOT) && $(CARGO) run -p $(BINARY) -- --transcribe "$(WAV)" --output json

## Show help
help:
	cd $(WORKSPACE_ROOT) && $(CARGO) run -p $(BINARY) -- --help
