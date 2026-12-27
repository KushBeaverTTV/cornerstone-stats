.pragma library

// Omarchy hands a plugin's service only to widgets on its built-in bar. On a
// replacement or cloned bar, bar.shell.serviceFor() always answers null, so
// the Service publishes itself here and the widget reads it from here when
// the shell has none for it. Both sit in the same directory and share this
// one copy.
var active = null

function publish(service) { active = service }
function current() { return active }
// A service that is going away must not clear one that has taken its place.
function clear(service) { if (active === service) active = null }
