// Tests for lib/*.js, run with: node tests/lib.test.cjs
// The libraries are QML JavaScript (".pragma library", ".import"), so a tiny
// loader evaluates each one in its own context the way QML would.
"use strict"
const fs = require("fs")
const path = require("path")
const vm = require("vm")
const assert = require("assert")

const LIB = path.join(__dirname, "..", "lib")
const loaded = {}

function load(name) {
  if (loaded[name]) return loaded[name]
  const context = vm.createContext({ console })
  let source = fs.readFileSync(path.join(LIB, name), "utf8")
  source = source.replace(/^\.pragma library\s*$/m, "")
  source = source.replace(/^\.import "([^"]+)" as (\w+)\s*$/gm, (_, file, alias) => {
    context[alias] = load(file)
    return ""
  })
  vm.runInContext(source, context, { filename: name })
  loaded[name] = context
  return context
}

const Format = load("Format.js")
const Prefs = load("Prefs.js")
const Hardware = load("Hardware.js")
const Palette = load("Palette.js")
const Graph = load("Graph.js")

let passed = 0
function test(name, body) {
  try { body(); passed++ } catch (error) { console.error("FAIL " + name + "\n  " + error.message); process.exitCode = 1 }
}
const same = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b)

// ------------------------------------------------------------- Format

test("sizes keep four characters", () => {
  same(Format.size(0), { value: "0", unit: "B" })
  same(Format.size(24 * 1024), { value: "24", unit: "KB" })
  same(Format.size(48.3 * 1048576), { value: "48.3", unit: "MB" })
  same(Format.size(929 * 1073741824), { value: "929", unit: "GB" })
  same(Format.size(1023.7 * 1048576), { value: "1.0", unit: "GB" })
  same(Format.size(null), { value: "0", unit: "B" })
  assert.strictEqual(Format.sizePair(6.4 * 1073741824, 20 * 1073741824), "6.4 / 20.0 GB")
  assert.strictEqual(Format.sizePair(512 * 1048576, 2 * 1073741824), "512 MB / 2.0 GB")
})

test("rates and tiny rates", () => {
  assert.strictEqual(Format.rateText(1536), "2 KB/s")
  assert.strictEqual(Format.rateTiny(100), "0")
  assert.strictEqual(Format.rateTiny(48 * 1024), "48K")
  assert.strictEqual(Format.rateTiny(1.2 * 1048576), "1.2M")
  assert.strictEqual(Format.rateOrDash(0), "–")
})

test("percent, share, degrees, clocks, watts, time", () => {
  assert.strictEqual(Format.percent(6.4), "6%")
  assert.strictEqual(Format.percent(140), "100%")
  assert.strictEqual(Format.share(0.34), "0.3%")
  assert.strictEqual(Format.share(12.6), "13%")
  assert.strictEqual(Format.degrees(63.4, "Celsius"), "63°")
  assert.strictEqual(Format.degrees(100, "Fahrenheit"), "212°")
  assert.strictEqual(Format.degrees(null, "Celsius"), "–")
  assert.strictEqual(Format.clockText(4160), "4.16 GHz")
  assert.strictEqual(Format.clockText(227), "227 MHz")
  assert.strictEqual(Format.clockTiny(2500), "2.5G")
  assert.strictEqual(Format.wattsText(57), "57 W")
  assert.strictEqual(Format.wattsText(4.25), "4.3 W")
  assert.strictEqual(Format.wattsText(null), "")
  assert.strictEqual(Format.duration(3 * 3600 + 31 * 60), "3h 31m")
  assert.strictEqual(Format.duration(2 * 86400 + 5 * 3600), "2d 5h")
  assert.strictEqual(Format.hoursMinutes(95), "1:35")
  assert.strictEqual(Format.span(240), "4 min")
  assert.strictEqual(Format.span(3600), "1 h")
  assert.strictEqual(Format.loadText === undefined, true)
  assert.strictEqual(Format.loadAverage([6.164, 5.15, 4.5]), "6.16  5.15  4.50")
})

// -------------------------------------------------------------- Prefs

// This machine's entry in shell.json, as written there.
const KUSH = { barGpus: "none", barLabels: "inline", cpuStyle: "text", memoryStyle: "text",
  modules: "cpu,memory", showGpuMemory: "false", style: "text", utilizationColors: "false" }

test("this machine's bar entry reads as CPU and memory figures, inline", () => {
  same(Prefs.barModules(KUSH), ["cpu", "memory"])
  assert.strictEqual(Prefs.labelMode(KUSH), "inline")
  assert.strictEqual(Prefs.lookOf(KUSH, "cpu"), "text")
  assert.strictEqual(Prefs.lookOf(KUSH, "memory"), "text")
  assert.strictEqual(Prefs.lookOf(KUSH, "gpu"), "text")
  assert.strictEqual(Prefs.flag(KUSH, "showGpuMemory"), false)
  assert.strictEqual(Prefs.flag(KUSH, "utilizationColors"), false)
  assert.strictEqual(Prefs.flag(KUSH, "publicIp"), true)
  same(Prefs.parts("cpu", Prefs.lookOf(KUSH, "cpu")), { graph: false, ring: false, figure: true })
})

test("defaults give each module its own look", () => {
  assert.strictEqual(Prefs.lookOf({}, "cpu"), "graph")
  assert.strictEqual(Prefs.lookOf({}, "memory"), "ring")
  assert.strictEqual(Prefs.lookOf({}, "network"), "both")
  assert.strictEqual(Prefs.lookOf({ style: "ring-text" }, "network"), "ring-text")
  same(Prefs.parts("network", "ring-text"), { graph: false, ring: false, figure: true })
  same(Prefs.parts("sensors", "graph"), { graph: false, ring: false, figure: true })
  assert.strictEqual(Prefs.lookOf({ cpuStyle: "Graph+Text" }, "cpu"), "both")
  assert.strictEqual(Prefs.lookOf({ gpuStyle: "ring" }, "vram"), "ring")
})

test("modules and tabs accept nicknames and keep order", () => {
  same(Prefs.barModules({ modules: "mem, net;cpu bogus cpu" }), ["memory", "network", "cpu"])
  same(Prefs.tabs({}, true), ["apps", "cpu", "gpu", "memory", "disks", "network", "sensors", "power", "services"])
  same(Prefs.tabs({}, false).indexOf("gpu"), -1)
  same(Prefs.tabs({ tabs: "battery,cpu" }, true), ["cpu", "power"])
  same(Prefs.tabs({ tabs: "nonsense" }, true), ["cpu"])
  assert.strictEqual(Prefs.tabOf("battery"), "power")
  assert.strictEqual(Prefs.tabOf("vram"), "gpu")
})

test("bar disks parse ids with colons and fall back to disksSource", () => {
  same(Prefs.barDisks({ barDisks: "all:speed,usb-Stick_0:0:both,nvme0n1" }),
    [{ disk: "all", show: "speed" }, { disk: "usb-Stick_0:0", show: "both" }, { disk: "nvme0n1", show: "speed" }])
  same(Prefs.barDisks({ barDisks: "none" }), [])
  same(Prefs.barDisks({}), [{ disk: "all", show: "used" }])
  same(Prefs.barDisks({ style: "graph" }), [{ disk: "all", show: "speed" }])
  assert.strictEqual(Prefs.barDisksText([{ disk: "a", show: "used" }]), "a:used")
})

test("utilization grades and colours", () => {
  assert.strictEqual(Prefs.grade(24.4), 0)
  assert.strictEqual(Prefs.grade(59), 1)
  assert.strictEqual(Prefs.grade(84.6), 3)
  assert.strictEqual(Prefs.grade(null), -1)
  assert.strictEqual(Prefs.grader({}, false), null)
  const g = Prefs.grader({ utilizationColors: "true", utilizationCriticalColor: "#123456" }, false)
  assert.strictEqual(g(10), "#72ca9b")
  assert.strictEqual(g(99), "#123456")
  assert.strictEqual(g(null), null)
})

test("nearest step and list moves", () => {
  assert.strictEqual(Prefs.nearestStep(1, Prefs.REFRESH_STEPS), 3)
  assert.strictEqual(Prefs.nearestStep(0.4, Prefs.REFRESH_STEPS), 2)
  assert.strictEqual(Prefs.nearestStep(250, Prefs.HISTORY_STEPS), 3)
  same(Prefs.moved(["a", "b", "c"], "c", -1), ["a", "c", "b"])
  same(Prefs.moved(["a", "b"], "a", -1), ["a", "b"])
  same(Prefs.withValue({ id: "x", a: 1 }, "b", 2), { a: 1, b: 2 })
})

// ----------------------------------------------------------- Hardware

const FRAME = {
  cpu: { temp: 56.3, watts: null, mhz: 3700 },
  gpus: [
    { id: "0000:0c:00.0", vendor: "amd", name: "Radeon RX 7900 XT/7900 XTX/7900 GRE/7900M", integrated: false, load: 14, temp: 40,
      watts: 57, wattsCap: 265, vramUsed: 6.4e9, vramTotal: 20e9 },
    { id: "0000:10:00.0", vendor: "amd", name: "AMD Radeon Graphics", integrated: true, load: null, temp: 45 }
  ],
  disks: {
    read: 10, write: 20, stall: { some: 0, full: 0 },
    drives: { nvme0n1: { id: "nvme-WDC_X_1", model: "WDC X", read: 1, write: 2, busy: 95, latency: 30 }, sda: { id: "ata-MK_2", read: 0, write: 0 } },
    volumes: [
      { key: "nvme0n1", mount: "/", drive: "nvme0n1", kind: "internal", size: 1000, used: 240, checks: [] },
      { key: "nvme0n1", mount: "/boot", drive: "nvme0n1", kind: "internal", size: 2, used: 0.2, checks: [{ id: "trim-off", fix: "enable-fstrim", args: [] }] },
      { key: "sda", mount: "/mnt/games", drive: "sda", kind: "internal", size: 900, used: 450, checks: [] },
      { key: "nas:/share", mount: "/mnt/nas", drive: "", kind: "network", size: 5000, used: 4000, checks: [] }
    ]
  },
  sensors: {
    temps: [{ id: "acpitz/temp1", group: "ACPI", label: "ACPI 1", celsius: 17 }, { id: "k10temp/temp1", group: "CPU", label: "Tctl", celsius: 63 }],
    fans: [{ id: "amdgpu@0000:0c:00.0/fan1", group: "GPU", label: "Fan 1", rpm: 923, percent: null }, { id: "nct/fan2", group: "Board", label: "Fan 2", rpm: 0 }]
  },
  power: { rapl: { package: null }, psu: null, raplHint: true },
  battery: null,
  network: { ifaces: [{ name: "wlp5s0", up: false, kind: "wifi" }, { name: "enp6s0", up: true, isDefault: true, kind: "ethernet", speed: 1000 }] }
}

test("GPU choice for the bar", () => {
  same(Hardware.barGpus(FRAME, "discrete").map(g => g.id), ["0000:0c:00.0"])
  same(Hardware.barGpus(FRAME, "all").length, 2)
  same(Hardware.barGpus(FRAME, "none"), [])
  same(Hardware.barGpus(FRAME, "0000:10:00.0").map(g => g.id), ["0000:10:00.0"])
  same(Hardware.barGpus(FRAME, "0000:99:00.0").map(g => g.id), ["0000:0c:00.0"])
  assert.strictEqual(Hardware.gpuName(FRAME.gpus[0]), "AMD RX 7900 XT/7900 XTX/7900 GRE/7900M")
  assert.strictEqual(Hardware.gpuName(FRAME.gpus[1]), "AMD Radeon Graphics")
  assert.strictEqual(Hardware.gpuName({ name: "NVIDIA GeForce RTX 4090", vendor: "nvidia" }), "NVIDIA RTX 4090")
  assert.strictEqual(Math.round(Hardware.vramPercent(FRAME.gpus[0])), 32)
  assert.strictEqual(Hardware.vramPercent(FRAME.gpus[1]), null)
  assert.strictEqual(Hardware.gpuHasLoad(FRAME.gpus[1]), false)
})

test("drives resolve by id or kernel name", () => {
  assert.strictEqual(Hardware.resolveDrive(FRAME, "nvme-WDC_X_1"), "nvme0n1")
  assert.strictEqual(Hardware.resolveDrive(FRAME, "sda"), "sda")
  assert.strictEqual(Hardware.resolveDrive(FRAME, "gone"), "")
  assert.strictEqual(Hardware.resolveDrive(FRAME, ""), "all")
  assert.strictEqual(Hardware.driveKey(FRAME, "sda"), "ata-MK_2")
  same(Hardware.barDisksHere(FRAME, [{ disk: "gone", show: "used" }]), [{ disk: "all", show: "used" }])
  same(Hardware.barDisksHere(FRAME, [{ disk: "nvme-WDC_X_1", show: "both" }]), [{ disk: "nvme0n1", show: "both" }])
  assert.strictEqual(Hardware.driveTag("nvme1n1"), "NV1")
  assert.strictEqual(Hardware.driveTag("sdb"), "SDB")
})

test("space used counts local volumes only", () => {
  same(Hardware.spaceUsed(FRAME, "all"), { used: 690.2, size: 1902, fraction: 690.2 / 1902 })
  same(Hardware.spaceUsed(FRAME, "sda").fraction, 0.5)
  same(Hardware.volumeGroups(FRAME.disks.volumes).map(g => g.title), ["Internal", "Network"])
  assert.strictEqual(Hardware.volumeName("/boot/efi"), "Boot")
  assert.strictEqual(Hardware.volumeName("/mnt/games"), "games")
})

test("drive strain and checks", () => {
  assert.strictEqual(Hardware.driveStrain(FRAME.disks.drives.nvme0n1, 25, false).level, "danger")
  assert.strictEqual(Hardware.driveStrain(FRAME.disks.drives.nvme0n1, 0, false).level, "warn")
  assert.strictEqual(Hardware.driveStrain({ busy: 10 }, 0, false).level, "")
  assert.strictEqual(Hardware.checksFor(FRAME.disks.volumes, "all").length, 1)
  assert.strictEqual(Hardware.checksFor(FRAME.disks.volumes, "sda").length, 0)
  const argv = Hardware.fixCommand({ id: "trim-off", fix: "enable-fstrim", args: [] })
  assert.strictEqual(argv[0], "xdg-terminal-exec")
  assert.strictEqual(argv[4], "cornerstone-stats-fix")
  assert.strictEqual(Hardware.fixCommand({ fix: "allow-discards", args: ["/dev/mapper/x; rm -rf ~"] }), null)
  assert.strictEqual(Hardware.fixCommand({ fix: "allow-discards", args: ["../x"] }), null)
  assert.ok(Hardware.fixCommand({ fix: "allow-discards", args: ["/dev/mapper/root"] }))
  assert.ok(!/–/.test(Hardware.problem({ id: "fat-flush", fix: "udisks-no-flush", flags: ["flush"] }).detail))
})

test("sensors: names, order, readings", () => {
  same(Hardware.sortedTemps(FRAME).map(Hardware.sensorName), ["CPU Tctl", "ACPI 1"])
  assert.strictEqual(Hardware.sensorReading(FRAME, "cpu", "Celsius").text, "56°")
  assert.strictEqual(Hardware.sensorReading(FRAME, "gpu", "Celsius").label, "AMD RX 7900 XT/7900 XTX/7900 GRE/7900M")
  assert.strictEqual(Hardware.sensorReading(FRAME, "k10temp/temp1", "Celsius").text, "63°")
  same(Hardware.sensorReading(FRAME, "amdgpu@0000:0c:00.0/fan1", "Celsius").text, "923")
  assert.strictEqual(Hardware.sensorReading(FRAME, "nothing", "Celsius"), null)
  same(Hardware.fanSummary(FRAME), { count: 2, on: 1, average: 923 })
  same(Hardware.fanReading({ rpm: 0 }), { value: "Off", unit: "" })
  same(Hardware.fanReading({ rpm: null, percent: 30 }), { value: "30", unit: "%" })
  assert.ok(Hardware.sensorChoices(FRAME).some(c => c.value === "gpu:0000:10:00.0"))
})

test("power adds what it can and says so", () => {
  const p = Hardware.powerSummary(FRAME)
  assert.strictEqual(p.total, 57)
  assert.strictEqual(p.source, "sum")
  assert.strictEqual(p.note, "Graphics cards only")
  assert.strictEqual(p.raplHint, true)
  same(p.rows.map(r => r.id), ["gpu:0000:0c:00.0"])
  const laptop = { cpu: { watts: 5 }, gpus: [], power: { rapl: { psys: 11 } }, battery: { present: true, status: "Discharging", watts: 12, acOnline: false } }
  const q = Hardware.powerSummary(laptop)
  assert.strictEqual(q.total, 12)
  assert.strictEqual(q.source, "battery")
  assert.strictEqual(q.onAc, false)
  // An Apple silicon SMC's total comes before the battery's draw, after a PSU.
  const mac = { cpu: { watts: 5 }, gpus: [], power: { rapl: {}, system: 23.4 }, battery: { present: true, status: "Discharging", watts: 12, acOnline: false } }
  const m = Hardware.powerSummary(mac)
  assert.strictEqual(m.total, 23.4)
  assert.strictEqual(m.source, "system")
  assert.strictEqual(m.note, "Whole machine, measured by the SMC")
  mac.power.psu = 30
  assert.strictEqual(Hardware.powerSummary(mac).source, "psu")
  mac.power.system = null
  assert.strictEqual(Hardware.powerSummary(mac).total, 30)
})

test("network and processes", () => {
  assert.strictEqual(Hardware.mainIface(FRAME).name, "enp6s0")
  assert.strictEqual(Hardware.linkSpeed(FRAME.network.ifaces[1]), "1 Gb/s")
  const rows = [{ name: "b", cpu: 1, read: 5, write: 0 }, { name: "a", cpu: 1, read: 0, write: 9 }, { name: "chrome", cpu: 3 }]
  same(Hardware.processRows(rows, "", "cpu").map(r => r.name), ["chrome", "a", "b"])
  same(Hardware.processRows(rows, "", "io").map(r => r.name), ["a", "b", "chrome"])
  same(Hardware.processRows(rows, "CHR", "cpu").map(r => r.name), ["chrome"])
  same(Hardware.processRows(rows, "", "name").map(r => r.name), ["a", "b", "chrome"])
})

// ------------------------------------------------------------ Palette

test("palette keeps two series apart", () => {
  const theme = Palette.parseToml('accent = "#f3e600"\nblue = "#00b7ff"\nmagenta = \'#ff2a6d\'\nred = "#ff003c"\ngreen = "#00ff9f"\nyellow="#f3e600"\n')
  assert.strictEqual(theme.blue, "#00b7ff")
  const p = Palette.pick(theme, "#f3e600", "#0b0b0b", "#ff0000")
  assert.strictEqual(p.series1, "#f3e600")
  assert.strictEqual(p.series2, "#00b7ff")
  assert.notStrictEqual(p.series3, p.series2)
  assert.strictEqual(p.danger, "#ff003c")
  const bare = Palette.pick({}, "#f3e600", "#000000", "#ff0000")
  assert.ok(Palette.hueGap(Palette.hsl(bare.series2).h, Palette.hsl("#f3e600").h) > 150)
  assert.strictEqual(Palette.hsl("#ff0000ff".replace("#ff", "#")).h, Palette.hsl("#0000ff").h)
})

// ------------------------------------------------------- pressure, power, looks

test("pressure colours follow stalls, latency, load and link use", () => {
  same(Hardware.labelSignal("cpu", { cpu: { stall: { some: 5, full: 0 } } }), { level: 0, text: "Stall time (10 s) 5.0%" })
  assert.strictEqual(Hardware.labelSignal("cpu", { cpu: { stall: { some: 12.5, full: 0 } } }).level, 1)
  assert.strictEqual(Hardware.labelSignal("memory", { memory: { stall: { some: 45, full: 0 } } }).level, 2)
  assert.strictEqual(Hardware.labelSignal("cpu", {}), null)
  assert.strictEqual(Hardware.labelSignal("gpu", {}, { load: 90, asleep: false }).level, 1)
  assert.strictEqual(Hardware.labelSignal("gpu", {}, { load: 96, asleep: false }).level, 2)
  assert.strictEqual(Hardware.labelSignal("gpu", {}, { load: 96, asleep: true }), null)
  assert.strictEqual(Hardware.labelSignal("vram", {}, { vramUsed: 97, vramTotal: 100, asleep: false }).level, 2)
  const net = (rx) => ({ network: { defaultIface: "enp6s0", ifaces: [{ name: "enp6s0", up: true, speed: 1000, rx: rx, tx: 0 }] } })
  assert.strictEqual(Hardware.labelSignal("network", net(50000000)).level, 0)   // 40%
  assert.strictEqual(Hardware.labelSignal("network", net(105000000)).level, 1)  // 84%
  assert.strictEqual(Hardware.labelSignal("network", net(125000000)).level, 2)  // 100%
  const disk = (latency, rotational) => ({ disks: { drives: { nvme0n1: { latency: latency } }, volumes: [{ drive: "nvme0n1", rotational: rotational }] } })
  assert.strictEqual(Hardware.labelSignal("disks", disk(5, false), null, "all").level, 0)
  assert.strictEqual(Hardware.labelSignal("disks", disk(25, false), null, "all").level, 1)
  assert.strictEqual(Hardware.labelSignal("disks", disk(90, false), null, "all").level, 2)
  assert.strictEqual(Hardware.labelSignal("disks", disk(90, true), null, "all").level, 0)   // 100 ms warn on spinning disks
  assert.strictEqual(Hardware.labelSignal("disks", disk(150, true), null, "all").level, 1)
  const two = { disks: { drives: { sda: { latency: 12 }, sdb: { latency: 30 } }, volumes: [] } }
  assert.strictEqual(Hardware.labelSignal("disks", two, null, "all").text.startsWith("sdb"), true)
  assert.strictEqual(Hardware.labelSignal("disks", two, null, "sda").level, 0)
})

test("wattage grading uses the device's power limit", () => {
  assert.strictEqual(Hardware.cpuPowerLimit({ model: "AMD Ryzen 9 5950X 16-Core Processor" }), 170)
  assert.strictEqual(Hardware.cpuPowerLimit({ model: "AMD Ryzen 7 7840U w/ Radeon 780M Graphics" }), 28)
  assert.strictEqual(Hardware.cpuPowerLimit({ model: "AMD Ryzen 9 5950X", powerLimit: 142 }), 142)
  assert.strictEqual(Hardware.cpuPowerLimit({}), 0)
  assert.strictEqual(Hardware.powerPercent(85, 170), 50)
  assert.strictEqual(Hardware.powerPercent(170, 170), 100)
  assert.strictEqual(Hardware.powerPercent(null, 170), null)
  assert.strictEqual(Hardware.powerPercent(50, 0), null)
  assert.strictEqual(Format.compactWatts(4.26), "4.3W")
  assert.strictEqual(Format.compactWatts(132.4), "132W")
  assert.strictEqual(Format.compactWatts(0), "0W")
  assert.strictEqual(Format.compactWatts(null), "–")
})

test("wattage looks fold onto what each module can draw", () => {
  assert.strictEqual(Prefs.lookOf({ cpuStyle: "watts" }, "cpu"), "watts")
  assert.strictEqual(Prefs.lookOf({ style: "graph-watts" }, "gpu"), "graph-watts")
  assert.strictEqual(Prefs.lookOf({ style: "graph-watts" }, "memory"), "both")
  assert.strictEqual(Prefs.lookOf({ style: "watts" }, "memory"), "text")
  assert.strictEqual(Prefs.wattLook({ cpuStyle: "watts" }, "cpu"), true)
  assert.strictEqual(Prefs.wattLook({ cpuStyle: "watts" }, "vram"), false)
  assert.strictEqual(Prefs.wattLook({ gpuStyle: "graph-watts" }, "gpu"), true)
  same(Prefs.parts("cpu", "graph-watts"), { graph: true, ring: false, figure: true })
  same(Prefs.parts("cpu", "watts"), { graph: false, ring: false, figure: true })
  assert.ok(Prefs.looksFor("cpu").some(o => o.value === "graph-watts"))
  assert.ok(!Prefs.looksFor("memory").some(o => o.value === "watts"))
  assert.strictEqual(Prefs.DEFAULTS.pressureLabels, true)
  assert.strictEqual(Prefs.flag({ pressureLabels: false }, "pressureLabels"), false)
  assert.strictEqual(Prefs.flag({}, "pressureLabels"), true)
})

// ---------------------------------------------------------------- Graph

test("bars are placed on whole device pixels", () => {
  const layout = Graph.barLayout(36, 2, 1, 1.25)
  // 36 * 1.25 = 45 device px; bars 2.5 -> 3, gaps 1.25 -> 1; pitch 4; 11 bars.
  assert.strictEqual(layout.capacity, 11)
  assert.strictEqual(layout.scale, 1.25)
  assert.strictEqual(layout.line, 0.8)
  const a = layout.slot(0), b = layout.slot(1)
  assert.strictEqual(a.width, 2.4)
  assert.ok(Math.abs(b.x - a.x - 3.2) < 1e-9)
  for (let i = 0; i < layout.capacity; i++) {
    const slot = layout.slot(i)
    assert.strictEqual(Math.round(slot.x * 1.25) / 1.25, slot.x)
    assert.strictEqual(Math.round(slot.width * 1.25) / 1.25, slot.width)
  }
  assert.strictEqual(layout.slot(layout.capacity - 1).x + layout.slot(layout.capacity - 1).width, 36)
})

test("history rectangles stack, snap and show a pixel for tiny values", () => {
  const layout = Graph.barLayout(10, 2, 1, 1)       // 3 bars of 2px, 1px gaps: pitch 3, capacity 3
  assert.strictEqual(layout.capacity, 3)
  const user = [0, 50, 10, 20]
  const system = [0, 50, 0, 0]
  const rects = Graph.historyRects([user, system], layout, 20, true, 100, 1, 1.06)
  const newest = rects.filter(r => r.index === 3)
  assert.strictEqual(newest.length, 1)
  assert.strictEqual(newest[0].series, 0)
  assert.strictEqual(newest[0].y, 15)              // 20 - 1 baseline - 3.8 -> snapped
  assert.strictEqual(newest[0].height, 4)
  assert.strictEqual(newest[0].x, 8)
  assert.strictEqual(newest[0].width, 2)
  const stacked = rects.filter(r => r.index === 1)
  assert.strictEqual(stacked.length, 2)
  assert.strictEqual(stacked[0].y, stacked[1].y + stacked[1].height)  // system sits on user
  assert.strictEqual(stacked[1].y, 1)              // 100% reaches the top
  const tiny = Graph.historyRects([[0, 0.001, 0, 0]], layout, 20, false, 100, 1, 1.06)
  assert.strictEqual(tiny[0].height, 1)            // at least one device pixel
  // Auto scale: floor and headroom, no fixed ceiling.
  const auto = Graph.historyRects([[10, 20]], layout, 20, false, 0, 10, 1.06)
  assert.strictEqual(auto[0].y, 11)                // 10/21.2 * 20 = 9.43 -> snapped
  assert.strictEqual(auto[1].y, 1)                 // top sample = 20 * 1.06 -> 21.2; 20/21.2 * 20 = 18.87 -> snapped
})

test("mirror bars rise and fall from a one-pixel midline", () => {
  const layout = Graph.barLayout(10, 2, 1, 1)
  const shape = Graph.mirrorRects([10, 0], [0, 20], layout, 21, 21.2)
  assert.strictEqual(shape.mid, 10)
  const up = shape.rects.find(r => r.series === 0)
  const down = shape.rects.find(r => r.series === 1)
  assert.strictEqual(up.index, 0)
  assert.strictEqual(up.y + up.height, 10)         // ends on the midline
  assert.strictEqual(down.index, 1)
  assert.strictEqual(down.y, 11)                   // starts under the midline
  assert.strictEqual(down.y + down.height, 20)     // snapped to a device pixel
  assert.strictEqual(Graph.peak([5, 9, 2], 2), 9)  // only the bars in view count
})

test("stacked letters sit on whole pixels at a fractional scale", () => {
  // Whole-pixel tight bounds at ratio 1: 6.29 px capital reported as 7 tall,
  // 2 px leading above it.
  const cap = { ascent: 9, top: 2, height: 7, outlineTop: 2.9, outlineHeight: 6.29 }
  const at1 = Graph.stackRows(cap, 1)
  assert.strictEqual(at1.rowHeight, 7)
  assert.strictEqual(at1.rowStep, 8)
  assert.strictEqual(at1.shift, 7)                 // leading above the capitals
  // At 1.25 the outline is used: 6.29 -> 7.875 / 1.25 = 6.3 logical, rounded
  // up to whole device pixels; shift snaps to a device pixel.
  const at125 = Graph.stackRows(cap, 1.25)
  assert.strictEqual(at125.rowHeight, Math.ceil(6.29 * 1.25) / 1.25)
  assert.strictEqual(at125.rowHeight, 6.4)
  assert.ok(Math.abs(at125.rowStep * 1.25 - Math.round(at125.rowStep * 1.25)) < 1e-9)
  assert.strictEqual(at125.shift, 6.4)             // snapped to a device pixel
  assert.strictEqual(Graph.inkOffset(9, 12, 7), 0.5)      // more room above than below
  assert.ok(Graph.inkOffset(9, 10.5, 7) < 0)
})

// ------------------------------------------------------- fixes

test("Allow TRIM trims only the volume it names", () => {
  const check = { id: "trim-blocked", fix: "allow-discards", args: ["luks-root"], layer: "luks-root" }
  const ok = Hardware.fixCommand(check, { mount: "/" })
  assert.ok(ok)
  assert.strictEqual(ok[ok.length - 1], "/")
  const script = ok[3]
  assert.ok(script.includes('sudo fstrim -v "$2"'))
  assert.ok(!script.includes("fstrim -av"))
  // A mount point that is not a plain absolute path gets no trim at all.
  for (const bad of ["/mnt/my drive", "/mnt/a;rm", "relative", "", null]) {
    const cmd = Hardware.fixCommand(check, { mount: bad })
    assert.strictEqual(cmd[cmd.length - 1], "")
  }
  // No volume given: the fix still runs, with no trim target.
  const noVolume = Hardware.fixCommand(check)
  assert.strictEqual(noVolume[noVolume.length - 1], "")
  const other = Hardware.fixCommand({ fix: "enable-fstrim", args: [] })
  assert.strictEqual(other.length, 5)
})

console.log(passed + " passed" + (process.exitCode ? ", some FAILED" : ""))
