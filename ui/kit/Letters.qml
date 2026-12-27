import QtQuick
import Quickshell
import qs.Commons
import "../../lib/Graph.js" as Graph

// A short name stacked one capital per row (C over P over U), the way iStat
// labels its menu bar readouts. Each row is exactly one capital high and
// rows are one device pixel apart, so three letters fit a 26 px bar. The
// capital is measured against the window's own pixel ratio (Screen's is a
// whole number on a fractional-scale output) and, away from 1, from a
// hundred-times-larger outline, because tight bounds come back in whole
// pixels (7 for a capital 6.29 px tall).
Item {
  id: letters

  property string text: ""
  property color color: "white"
  property string family: Style.font.family
  property real preferredSize: Style.spaceReal(10)
  property real maxHeight: 0

  readonly property int count: text.length
  readonly property real ratio: Graph.deviceScale(letters.QsWindow.window)
  // Capitals are about 0.73 of the pixel size in the bar fonts; shrink the
  // size until the stack fits the room it has.
  readonly property real pixelSize: maxHeight > 0 && count > 0
    ? Math.max(6, Math.min(preferredSize, Math.floor((maxHeight - (count - 1) / ratio) / count / 0.75)))
    : preferredSize
  readonly property int metricsScale: 100
  readonly property var geometry: Graph.stackRows({
    ascent: -capital.boundingRect.y,
    top: -capital.tightBoundingRect.y,
    height: capital.tightBoundingRect.height,
    outlineTop: -capMetrics.tightBoundingRect.y / metricsScale,
    outlineHeight: capMetrics.tightBoundingRect.height / metricsScale
  }, ratio)
  readonly property real capHeight: geometry.rowHeight
  readonly property real capShift: geometry.shift
  readonly property real step: geometry.rowStep

  implicitWidth: Math.ceil(capital.advanceWidth) + 1
  implicitHeight: count > 0 ? capHeight + (count - 1) * step : 0
  width: implicitWidth
  height: implicitHeight

  TextMetrics {
    id: capital
    font.family: letters.family
    font.pixelSize: letters.pixelSize
    font.bold: true
    text: "W"
  }

  TextMetrics {
    id: capMetrics
    font.family: letters.family
    // A pixel size is a whole number, so match the rounding the text gets.
    font.pixelSize: Math.round(letters.pixelSize) * letters.metricsScale
    font.bold: true
    text: "W"
  }

  Repeater {
    model: letters.text.split("")

    Text {
      required property string modelData
      required property int index
      y: index * letters.step - letters.capShift
      width: letters.width
      horizontalAlignment: Text.AlignHCenter
      textFormat: Text.PlainText
      text: modelData
      color: letters.color
      font.family: letters.family
      font.pixelSize: letters.pixelSize
      font.bold: true
      renderType: Text.NativeRendering
    }
  }
}
