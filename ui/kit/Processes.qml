import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "../../lib/Format.js" as Format
import "../../lib/Hardware.js" as Hardware

// The PROCESSES block of a page: the busiest few, one or two figures each.
// "Show all" unfolds every process, sorted by this page's figure and
// searchable; whether it is unfolded and what is searched live on the host,
// so they follow you from page to page. Hovering a row offers End.
Column {
  id: list

  property var host: null
  property var rows: []
  property var allRows: []
  property int total: 0
  // [{key, kind: "share" | "size" | "rate", title}]
  property var columns: [{ key: "cpu", kind: "share", title: "" }]
  property string sortKey: columns.length > 0 ? String(columns[0].key) : "cpu"
  property string title: "Processes"
  property string caption: ""
  property string empty: "Nothing to show yet"
  property bool expandable: true
  property bool endable: true
  // A process group row can unfold its members and their windows (Memory page).
  property bool groups: false
  property real figureWidth: Style.space(66)
  property int limit: 200

  readonly property bool open: expandable && !!host && host.processesOpen === true
  readonly property string query: host ? String(host.processQuery || "") : ""
  readonly property var shown: open ? Hardware.processRows(allRows, query, sortKey) : (Array.isArray(rows) ? rows : [])
  readonly property bool waiting: open && (!Array.isArray(allRows) || allRows.length === 0)
  // The group the collector expanded for us (stdin `group PID`), or null.
  readonly property var expanded: groups && host && host.service && host.service.frame && host.service.frame.procs
    ? host.service.frame.procs.group || null : null
  readonly property string tool: host && host.service ? host.service.collectorPath : ""

  function closeWindow(address) {
    if (!tool || !address) return
    Quickshell.execDetached([tool, "close-window", String(address)])
    if (host && host.refresh) host.refresh()
  }

  function figure(row, column) {
    var raw = row ? row[column.key] : 0
    if (column.kind === "share") return Format.share(raw)
    if (column.kind === "rate") return Format.rateOrDash(raw)
    if (column.kind === "percent") return Format.percent(raw)
    return Format.sizeText(raw)
  }

  function unfold(on) {
    if (host) host.showAllProcesses(on)
  }

  width: parent ? parent.width : implicitWidth
  spacing: Style.space(4)

  Item {
    width: parent.width
    height: Style.space(18)

    Heading {
      id: heading
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      text: list.title + (list.open && list.total > 0 ? " · " + list.total : "")
    }

    Label {
      visible: list.expandable
      anchors.left: heading.right
      anchors.leftMargin: Style.space(10)
      anchors.baseline: heading.baseline
      text: list.open ? "Show less" : "Show all"
      fade: more.containsMouse ? 0.9 : 0.5
      font.pixelSize: Style.font.caption
      font.bold: true

      MouseArea {
        id: more
        anchors.fill: parent
        anchors.margins: -Style.space(4)
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: list.unfold(!list.open)
      }
    }

    Row {
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(8)
      Repeater {
        model: list.columns
        Label {
          required property var modelData
          width: list.figureWidth
          horizontalAlignment: Text.AlignRight
          text: String(modelData.title || "")
          fade: 0.5
          font.pixelSize: Style.font.caption
          font.bold: true
        }
      }
    }
  }

  Label {
    visible: list.caption !== ""
    width: parent.width
    text: list.caption
    fade: 0.45
    font.pixelSize: Style.font.caption
    wrapMode: Text.WordWrap
  }

  Entry {
    id: search
    visible: list.open
    height: visible ? implicitHeight : 0
    placeholder: "Search processes"
    text: list.query
    onTextChanged: if (list.host && list.host.processQuery !== text) list.host.processQuery = text
    onActiveFocusChanged: if (list.host) list.host.typing = activeFocus
    // The host arrives after the page is built, so register when it does.
    function register() { if (list.host && list.expandable) list.host.searchBox = search }
    Connections { target: list; function onHostChanged() { search.register() } }
    Component.onCompleted: register()
    Component.onDestruction: if (list.host && list.host.searchBox === search) list.host.searchBox = null
  }

  Label {
    visible: list.waiting || list.shown.length === 0
    text: list.waiting ? "Collecting…" : (list.open && list.query ? "No match" : list.empty)
    fade: 0.45
    font.pixelSize: Style.font.bodySmall
  }

  Repeater {
    model: list.waiting ? 0 : Math.min(list.shown.length, list.limit)

    Column {
      id: rowWrap
      required property int index
      readonly property var proc: list.shown[index] || ({})
      readonly property var group: list.expanded && list.expanded.pid === Format.number(rowWrap.proc.pid) ? list.expanded : null
      width: list.width
      spacing: 0

      Item {
        id: row
        readonly property bool hot: hover.containsMouse || ender.asking
        readonly property bool unfoldable: list.groups

        width: list.width
        height: Style.space(20)

        MouseArea { id: hover; anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.NoButton }

        Rectangle {
          visible: row.hot && list.endable
          anchors.fill: parent
          anchors.leftMargin: -Style.space(4)
          anchors.rightMargin: -Style.space(4)
          radius: Style.space(4)
          color: Util.alpha(Commons.Color.popups.text, 0.07)
        }

        // The disclosure arrow: opens the group's members and their windows.
        Label {
          id: arrow
          visible: row.unfoldable
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(12)
          text: rowWrap.group ? "▾" : "▸"
          fade: arrowMouse.containsMouse ? 0.95 : 0.55
          font.pixelSize: Style.font.caption

          MouseArea {
            id: arrowMouse
            anchors.fill: parent
            anchors.margins: -Style.space(4)
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: if (list.host && list.host.toggleGroup) list.host.toggleGroup(Format.number(rowWrap.proc.pid))
          }
        }

        Row {
          anchors.left: arrow.visible ? arrow.right : parent.left
          anchors.leftMargin: arrow.visible ? Style.space(4) : 0
          anchors.right: ender.visible ? ender.left : figures.left
          anchors.rightMargin: Style.space(8)
          anchors.verticalCenter: parent.verticalCenter
          spacing: Style.space(6)

          Label {
            width: Math.min(implicitWidth, parent.width - (copies.visible ? copies.implicitWidth + parent.spacing : 0))
            text: String(rowWrap.proc.name || "")
            fade: 0.92
          }
          Label {
            id: copies
            visible: Format.number(rowWrap.proc.count, 1) > 1
            anchors.verticalCenter: parent.verticalCenter
            text: "×" + Format.number(rowWrap.proc.count, 1)
            fade: 0.4
            font.pixelSize: Style.font.caption
          }
        }

        Ender {
          id: ender
          anchors.right: figures.left
          anchors.rightMargin: Style.space(8)
          anchors.verticalCenter: parent.verticalCenter
          pid: Format.number(rowWrap.proc.pid)
          shown: list.endable && hover.containsMouse
          visible: list.endable && (shown || asking)
          onDone: if (list.host && list.host.refresh) list.host.refresh()
        }

        Row {
          id: figures
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          spacing: Style.space(8)
          Repeater {
            model: list.columns
            Label {
              required property var modelData
              width: list.figureWidth
              horizontalAlignment: Text.AlignRight
              text: list.figure(rowWrap.proc, modelData)
              fade: 0.9
              font.pixelSize: Style.font.bodySmall
            }
          }
        }
      }

      // The unfolded group: each process with its PID and memory, and under
      // it each window it owns with a close button.
      Column {
        id: members
        visible: !!rowWrap.group
        width: parent.width
        spacing: 0

        Repeater {
          model: rowWrap.group ? rowWrap.group.members : []

          Column {
            id: member
            required property var modelData
            readonly property bool hot: memberHover.containsMouse || memberEnd.asking

            width: members.width
            spacing: 0

            Item {
              width: parent.width
              height: Style.space(19)

              MouseArea { id: memberHover; anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.NoButton }

              Rectangle {
                visible: member.hot
                anchors.fill: parent
                anchors.leftMargin: -Style.space(4)
                anchors.rightMargin: -Style.space(4)
                radius: Style.space(4)
                color: Util.alpha(Commons.Color.popups.text, 0.05)
              }

              Label {
                anchors.left: parent.left
                anchors.leftMargin: Style.space(16)
                anchors.right: memberEnd.visible ? memberEnd.left : memberMem.left
                anchors.rightMargin: Style.space(8)
                anchors.verticalCenter: parent.verticalCenter
                text: "PID " + Format.number(member.modelData.pid)
                fade: 0.7
                font.pixelSize: Style.font.bodySmall
              }

              Ender {
                id: memberEnd
                anchors.right: memberMem.left
                anchors.rightMargin: Style.space(8)
                anchors.verticalCenter: parent.verticalCenter
                pid: Format.number(member.modelData.pid)
                shown: memberHover.containsMouse
                visible: shown || asking
                onDone: if (list.host && list.host.refresh) list.host.refresh()
              }

              Label {
                id: memberMem
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                width: list.figureWidth
                horizontalAlignment: Text.AlignRight
                text: Format.sizeText(member.modelData.mem)
                fade: 0.85
                font.pixelSize: Style.font.bodySmall
              }
            }

            Repeater {
              model: member.modelData.windows || []

              Item {
                id: win
                required property var modelData
                readonly property bool hot: winHover.containsMouse

                width: member.width
                height: Style.space(19)

                MouseArea { id: winHover; anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.NoButton }

                Rectangle {
                  visible: win.hot
                  anchors.fill: parent
                  anchors.leftMargin: -Style.space(4)
                  anchors.rightMargin: -Style.space(4)
                  radius: Style.space(4)
                  color: Util.alpha(Commons.Color.popups.text, 0.05)
                }

                Label {
                  anchors.left: parent.left
                  anchors.leftMargin: Style.space(28)
                  anchors.right: closeChip.left
                  anchors.rightMargin: Style.space(8)
                  anchors.verticalCenter: parent.verticalCenter
                  text: String(win.modelData.title || win.modelData.class || "Untitled window")
                  fade: 0.65
                  font.pixelSize: Style.font.bodySmall
                }

                Chip {
                  id: closeChip
                  visible: win.hot
                  anchors.right: parent.right
                  anchors.rightMargin: Style.space(2)
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Close window"
                  onClicked: list.closeWindow(win.modelData.address)
                }
              }
            }
          }
        }
      }
    }
  }

  Label {
    visible: list.shown.length > list.limit
    text: "and " + (list.shown.length - list.limit) + " more. Search to narrow it down."
    fade: 0.45
    font.pixelSize: Style.font.caption
  }
}
