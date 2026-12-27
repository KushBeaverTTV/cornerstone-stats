import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "../../lib/Graph.js" as Graph

// Two histories on one axis: `up` rises from the middle line, `down` hangs
// from it, each scaled to the shared peak in view. Upload over download, read
// over write. Bars are Rectangles on whole device pixels, as in Bars. The
// peaks are published for the legend.
Item {
  id: mirror

  property var up: []
  property var down: []
  property int revision: 0
  property color upColor: Commons.Color.accent
  property color downColor: Commons.Color.accent
  property real floor: 10240       // bytes/s: below this the graph stays low
  property int barWidth: 2
  property int gap: 1
  property color midline: Util.alpha(Commons.Color.popups.text, 0.18)
  property real headroom: 1.06

  property real peakUp: 0
  property real peakDown: 0
  // { mid, rects } from Graph.mirrorRects; cells is one entry per bar and
  // direction, so the Repeater keeps its delegates as samples arrive.
  property var shape: ({ mid: 0, rects: [] })
  property var cells: []

  readonly property real deviceScale: Graph.deviceScale(mirror.QsWindow.window)
  readonly property var layout: Graph.barLayout(width, barWidth, gap, deviceScale)

  function rebuild() {
    peakUp = Graph.peak(up, layout.capacity)
    peakDown = Graph.peak(down, layout.capacity)
    if (!(width > 0) || !(height > 0)) { shape = { mid: 0, rects: [] }; cells = []; return }
    var next = Graph.mirrorRects(up, down, layout, height, Math.max(Number(floor) || 1, peakUp, peakDown) * headroom)
    shape = next
    var out = new Array(layout.capacity * 2)
    for (var i = 0; i < next.rects.length; i++) out[next.rects[i].bar * 2 + next.rects[i].series] = next.rects[i]
    cells = out
  }

  onRevisionChanged: rebuild()
  onUpChanged: rebuild()
  onDownChanged: rebuild()
  onFloorChanged: rebuild()
  onHeadroomChanged: rebuild()
  onLayoutChanged: rebuild()
  onWidthChanged: rebuild()
  onHeightChanged: rebuild()
  onVisibleChanged: if (visible) rebuild()
  Component.onCompleted: rebuild()

  Repeater {
    model: mirror.cells.length

    Rectangle {
      required property int index
      readonly property var cell: mirror.cells[index] || null
      visible: !!cell
      x: cell ? cell.x : 0
      y: cell ? cell.y : 0
      width: cell ? cell.width : 0
      height: cell ? cell.height : 0
      antialiasing: false
      color: index % 2 === 0 ? mirror.upColor : mirror.downColor
    }
  }

  Rectangle {
    x: 0
    y: mirror.shape.mid
    width: mirror.width
    height: mirror.layout.line
    antialiasing: false
    color: mirror.midline
  }
}
