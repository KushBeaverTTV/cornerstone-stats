.pragma library

// Geometry for the bar's pictures, with no Qt in it, so tests can check it.
// Bars are placed on whole device pixels: at a fractional scale (1.25, 1.5,
// 1.6) a bar laid out in logical pixels rounds to one or two screen pixels
// depending on where it falls, and gaps close so neighbours merge. Drawing
// them as Rectangles from these numbers keeps every bar and every gap the
// same width and their edges hard.

// The ratio to snap to device pixels with: the window's own. Screen's is a
// whole number on a fractional-scale output (2 on a 1.6 one).
function deviceScale(window) {
  var ratio = window ? Number(window.devicePixelRatio) : 0
  return ratio > 0 ? ratio : 1
}

// Where a history graph's bars go, in whole device pixels: every bar is as
// wide as every other and every gap too, at least one pixel each. Bars are
// right-aligned; slot(i) gives the left edge and width of the i-th visible
// bar (0 = oldest) in logical pixels.
function barLayout(width, barWidth, gap, scale) {
  var s = scale > 0 ? scale : 1
  var total = Math.max(0, Math.round((Number(width) || 0) * s))
  var bar = Math.max(1, Math.round((Number(barWidth) || 0) * s))
  var space = Math.max(1, Math.round((Number(gap) || 0) * s))
  var pitch = bar + space
  var capacity = Math.max(1, Math.floor((total + space) / pitch))
  return {
    capacity: capacity,
    scale: s,
    // A hairline (baseline, midline): whole device pixels, about one logical
    // pixel thick.
    line: Math.max(1, Math.round(s)) / s,
    slot: function(i) {
      return { x: (total - (capacity - i) * pitch + space) / s, width: bar / s }
    }
  }
}

function snapTo(v, s) { return Math.round(v * s) / s }

// The rectangles of a stacked bar history, newest at the right, each edge on
// a device pixel: { x, y, width, height, series, index }. A value above zero
// shows at least one device pixel. `series` is the service's own arrays,
// updated in place, so the caller rebuilds this when its revision changes.
function historyRects(series, layout, height, baseline, ceiling, floor, headroom) {
  var s = layout.scale
  var list = Array.isArray(series) ? series : []
  var n = layout.capacity
  var len = 0
  for (var k = 0; k < list.length; k++) if (list[k] && list[k].length > len) len = list[k].length
  var base = baseline ? layout.line : 0
  var usable = Math.max(1 / s, height - base)
  var max = Number(ceiling)
  if (!(max > 0)) {
    max = Math.max(0.000001, Number(floor) || 0)
    for (var i = Math.max(0, len - n); i < len; i++) {
      var sum = 0
      for (k = 0; k < list.length; k++) sum += Number(list[k] ? list[k][i] : 0) || 0
      if (sum > max) max = sum
    }
    max *= headroom > 0 ? headroom : 1
  }
  var rects = []
  for (var b = 0; b < n; b++) {
    var idx = len - n + b
    if (idx < 0) continue
    var slot = layout.slot(b)
    var y = snapTo(height - base, s)
    for (var c = 0; c < list.length; c++) {
      var v = Number(list[c] ? list[c][idx] : 0) || 0
      if (v <= 0) continue
      var bottom = y
      var top = snapTo(bottom - Math.min(usable, v / max * usable), s)
      if (bottom - top < 1 / s) top = bottom - 1 / s
      rects.push({ x: slot.x, y: top, width: slot.width, height: bottom - top, bar: b, series: c, index: idx })
      y = top
    }
  }
  return rects
}

// The rectangles of a two-way history on one shared scale: `up` grows from
// the midline upward, `down` downward. Same shape as historyRects, with
// series 0 for up and 1 for down; `mid` is the midline's top.
function mirrorRects(up, down, layout, height, max) {
  var s = layout.scale
  var n = layout.capacity
  var lists = [Array.isArray(up) ? up : [], Array.isArray(down) ? down : []]
  var len = Math.max(lists[0].length, lists[1].length)
  var mid = snapTo((height - layout.line) / 2, s)
  var below = mid + layout.line
  var room = [Math.max(1 / s, mid), Math.max(1 / s, height - below)]
  var rects = []
  for (var b = 0; b < n; b++) {
    var idx = len - n + b
    if (idx < 0) continue
    var slot = layout.slot(b)
    for (var c = 0; c < 2; c++) {
      var v = Number(lists[c][idx]) || 0
      if (v <= 0) continue
      var h = Math.max(1 / s, snapTo(Math.min(room[c], v / max * room[c]), s))
      rects.push({ x: slot.x, y: c === 0 ? mid - h : below, width: slot.width, height: h, bar: b, series: c, index: idx })
    }
  }
  return { mid: mid, rects: rects }
}

// The peak of a series over the bars in view, for the legend and the scale.
function peak(list, capacity) {
  var top = 0
  var a = Array.isArray(list) ? list : []
  var n = Math.max(1, capacity || 1)
  for (var i = Math.max(0, a.length - n); i < a.length; i++) if (Number(a[i]) > top) top = Number(a[i])
  return top
}

// A stacked label's rows, in logical pixels, from its capital's tight bounds
// measured at its size (whole pixels, rounded outward: 7 for a capital 6.29
// px tall) and at a hundred times its size (the outline). A ratio of 1 keeps
// the whole-pixel bounds, since Qt can hint glyphs to whole pixels there and
// draw them shorter than their outline; any other ratio draws the outline,
// so it uses that. Rows are whole device pixels tall with one between
// letters. The text moves up by the leading above the capitals, less half of
// what the last row is rounded up by, so the letters sit in the middle of the
// label and on the baseline of a graph as tall.
function stackRows(cap, scale) {
  var s = scale > 0 ? scale : 1
  var top = s === 1 ? cap.top : cap.outlineTop
  var height = s === 1 ? cap.height : cap.outlineHeight
  var rowHeight = Math.ceil(height * s) / s
  var leading = Math.max(0, cap.ascent - top)
  return {
    rowHeight: rowHeight,
    rowStep: (Math.ceil(rowHeight * s) + 1) / s,
    shift: Math.round((leading - (rowHeight - height) / 2) * s) / s
  }
}

// Lines with a lineHeight below 1 are trimmed only underneath, so a column of
// them has more room above its capitals (the ascent less the cap height) than
// under its last baseline. This moves it by half the difference, so the
// figures are centred rather than their line boxes.
function inkOffset(baseline, lineHeight, capHeight) {
  return ((lineHeight - baseline) - (baseline - capHeight)) / 2
}
