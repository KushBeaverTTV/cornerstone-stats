import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "../../lib/Graph.js" as Graph

// A history drawn as upright bars, newest on the right; several series stack
// in the order given (user under system). The arrays are the service's own,
// updated in place, so `revision` says when to rebuild. Each bar is a plain
// Rectangle with its edges on whole device pixels (Graph.historyRects): a
// Canvas is a texture the scene graph resamples at a fractional scale, which
// blurs the gaps between bars, and bars laid out in logical pixels round to
// uneven widths.
Item {
  id: bars

  property var series: []          // [[number|null]]
  property var colors: []          // one per series
  property int revision: 0
  property real ceiling: 0         // fixed top, or 0 to fit the visible samples
  property real floor: 1           // lowest automatic top, keeps idle noise flat
  property int barWidth: 2
  property int gap: 1
  property var grader: null        // percent -> colour, or null: one colour per series
  property real secondFade: 0.62   // later series under a grader keep their place
  property color baseColor: Util.alpha(Commons.Color.popups.text, 0.14)
  property real headroom: 1.06
  property bool showBaseline: true

  // Bars snap to the window's device pixels; Screen's ratio is a whole number
  // on a fractional-scale output, between them.
  readonly property real deviceScale: Graph.deviceScale(bars.QsWindow.window)
  readonly property var layout: Graph.barLayout(width, barWidth, gap, deviceScale)
  readonly property int seriesCount: Math.max(1, Array.isArray(series) ? series.length : 0)
  // One cell per bar and series, each { x, y, width, height, color, fade }.
  property var cells: []

  function rebuild() {
    if (!(width > 0) || !(height > 0)) { cells = []; return }
    var list = Array.isArray(series) ? series : []
    var rects = Graph.historyRects(list, layout, height, showBaseline, ceiling, floor, headroom)
    var out = new Array(layout.capacity * seriesCount)
    // Grader colours follow the bar's total, the same for every series in it.
    var totals = {}
    if (grader) {
      for (var i = 0; i < rects.length; i++) {
        if (totals[rects[i].index] !== undefined) continue
        var sum = 0
        for (var k = 0; k < list.length; k++) sum += Number(list[k] ? list[k][rects[i].index] : 0) || 0
        totals[rects[i].index] = grader(sum)
      }
    }
    for (var r = 0; r < rects.length; r++) {
      var rect = rects[r]
      var graded = grader ? totals[rect.index] : null
      out[rect.bar * seriesCount + rect.series] = {
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        color: graded || colors[rect.series] || Commons.Color.accent,
        fade: graded && rect.series > 0 ? secondFade : 1
      }
    }
    cells = out
  }

  onRevisionChanged: rebuild()
  onSeriesChanged: rebuild()
  onColorsChanged: rebuild()
  onGraderChanged: rebuild()
  onCeilingChanged: rebuild()
  onFloorChanged: rebuild()
  onHeadroomChanged: rebuild()
  onLayoutChanged: rebuild()
  onWidthChanged: rebuild()
  onHeightChanged: rebuild()
  onShowBaselineChanged: rebuild()
  onVisibleChanged: if (visible) rebuild()
  Component.onCompleted: rebuild()

  Repeater {
    model: bars.cells.length

    Rectangle {
      required property int index
      readonly property var cell: bars.cells[index] || null
      visible: !!cell
      x: cell ? cell.x : 0
      y: cell ? cell.y : 0
      width: cell ? cell.width : 0
      height: cell ? cell.height : 0
      antialiasing: false
      color: cell ? cell.color : "transparent"
      opacity: cell ? cell.fade : 1
    }
  }

  Rectangle {
    visible: bars.showBaseline
    x: 0
    y: bars.height - bars.layout.line
    width: bars.width
    height: bars.layout.line
    antialiasing: false
    color: bars.baseColor
  }
}
