# Cornerstone Stats

![Cornerstone Stats](assets/banner.png)

System stats, a task manager and a services manager in one Omarchy bar widget. The
bar shows live readouts for CPU, GPU, memory, disks, network, sensors and battery.
Click one to open a panel with history graphs, the apps that are open, and the
background services.

## Screenshots

<img src="assets/screenshots/cpu.png" alt="The CPU tab of Cornerstone Stats" width="640">

CPU tab

<img src="assets/screenshots/gpu.png" alt="The GPU tab of Cornerstone Stats" width="640">

GPU tab

<img src="assets/screenshots/memory.png" alt="The Memory tab of Cornerstone Stats" width="640">

Memory tab

These are real numbers from the author's PC, so the process names are his.

## What it shows

In the bar, one readout per module. Each is a mini graph, a ring, a figure, or a
picture and a figure. Labels are stacked letters, the short name on one line, or a
glyph. Click a readout to open its tab. Right click opens btop. Middle click refreshes.

The panel's tabs:

- **Apps**: open apps grouped by the program that owns them, with that program's CPU
  and memory (child processes included). Bring here, Close, End task, Force kill.
  Below, every process, sortable by CPU, memory or disk, and searchable.
- **CPU, GPU, Memory, Disks, Network, Sensors, Power**: history graphs, per-core rings,
  VRAM and board power, memory pressure, volumes with TRIM checks and one-click fixes,
  per-program disk and network traffic, every temperature and fan, and the battery.
- **Services**: your own user units, Desktop units and System units. Start, stop,
  restart and read logs. System actions ask for your password.
- **Settings**: every option below, saved into the widget's entry in
  `~/.config/omarchy/shell.json`.

Keys in the panel: Left and Right (or h and l) change tab, 1 to 9 jump to a tab, Up
and Down scroll, `/` searches processes, `r` refreshes, `s` opens Settings, Esc closes.

From a script: `omarchy-shell cornerstone.stats show apps` (or `toggle TAB`, `hide`,
`status`, `refresh`).

## Install

Needs an Omarchy shell with plugin support, and systemd. The collector reads `/proc`
and `/sys` directly. Some features use other tools, and they are only used when they
are there:

- `hyprctl` for Bring here and Close on the Apps tab (Hyprland).
- `journalctl` and `systemctl` for the Services tab.
- `curl` for the public IP lookup (see Privacy).
- `nvidia-smi` for NVIDIA GPU figures.
- `btop` for the right-click action on a readout.
- `taskman-end` for End task and Force kill (see Troubleshooting).

```sh
omarchy plugin add https://github.com/KushBeaverTTV/cornerstone-stats.git --enable
```

## Configure

Everything is in the Settings tab. Under the hood these keys are saved in the widget's
entry in `shell.json`. The most useful ones:

| Key | Default | What it does |
|---|---|---|
| `modules` | `cpu,memory,network,gpu,disks` | which readouts the bar shows, in order |
| `tabs` | all tabs | which tabs the panel shows |
| `style` | `both` | how each bar readout is drawn |
| `refreshSeconds` | `1` | how often the readouts update |
| `historySeconds` | `240` | how far back the graphs reach |
| `temperatureUnit` | `Celsius` | Celsius or Fahrenheit |
| `publicIp` | `true` | see Privacy below |
| `showProcesses` | `true` | list the busiest processes on every page |

### Privacy: public IP lookup

`publicIp` is on by default. While the Network page is open, the widget asks
`api.ipify.org` for your public address. Turn it off in Settings if you do not want
that request.

## Troubleshooting

- **End task or Force kill does nothing and shows "Needs taskman-end".** Those buttons
  call `~/.local/bin/taskman-end`. That helper is not part of this repository. It is
  part of the Cornerstone desktop. Without it, the buttons show a message and nothing
  is ended. Every other feature works without it.
- **A readout is missing from the bar.** It is listed in `modules`. Battery and GPU
  readouts appear only when the machine has that hardware.
- **The collector does not start.** Check that `bin/collector` is executable, and that
  `bin/cornerstone-stats-collector-x86_64` (or `-aarch64`) matches its `.sha256` file:
  `sha256sum -c bin/cornerstone-stats-collector-x86_64.sha256`. If it does not match,
  rebuild it (see below).

## Building the collector

The prebuilt binaries are in `bin/`. To rebuild the x86_64 one:

    cd collector
    cargo build --release
    cp target/release/cornerstone-stats-collector ../bin/cornerstone-stats-collector-x86_64
    cd ../bin && sha256sum cornerstone-stats-collector-x86_64 > cornerstone-stats-collector-x86_64.sha256

For ARM64 (static, runs on any aarch64 Linux):

    rustup target add aarch64-unknown-linux-musl
    cargo build --release --target aarch64-unknown-linux-musl
    cp target/aarch64-unknown-linux-musl/release/cornerstone-stats-collector ../bin/cornerstone-stats-collector-aarch64
    cd ../bin && sha256sum cornerstone-stats-collector-aarch64 > cornerstone-stats-collector-aarch64.sha256

The collector's wire format is described in `collector/PROTOCOL.md`.

## Tests

    node tests/lib.test.cjs        # formatting, settings, frame reading, colours
    python3 tests/qml_check.py     # QML parses, plain text, no bare Color
    (cd collector && cargo test)   # collector parsers

## How it is built

- `bin/collector` starts the binary for your CPU (x86_64 or aarch64). The collector is
  written in Rust (`collector/`). It reads `/proc` and `/sys` directly and streams one
  JSON line per tick. It also runs the panel's actions: end a process, close a window,
  and start, stop or restart a user unit.
- `Service.qml` runs one collector for the whole shell and keeps the histories.
  `BarWidget.qml` is the bar strip and the panel.
- `lib/` holds the logic with no Qt in it (formatting, settings, reading a frame,
  theme colours). `ui/kit` holds the drawing pieces. `ui/pages` holds the tabs.

## Where this came from

Cornerstone Stats began as a fork of **OmaStats 1.8.1** by Carmine Paolino, released
under the MIT licence. It was rewritten from scratch in version 3. OmaStats was the
reference for ideas. The licence file lists both copyright holders.

The collector is a separate Rust program in this repository. The x86_64 binary was
rebuilt from the source here and matches the committed file byte for byte.

## Not finished

- The aarch64 collector binary was not rebuilt or run in this pass. The toolchain here
  can build the target but has no linker for it.
- The End buttons need `taskman-end` from the Cornerstone desktop (see Troubleshooting).
- The TRIM fix for an encrypted volume (Disks tab) was not run against a real encrypted
  volume. Its shell script was checked for syntax only.

## Licence

MIT. See [LICENSE](LICENSE). Carmine Paolino's copyright line is kept above the
Cornerstone line.
