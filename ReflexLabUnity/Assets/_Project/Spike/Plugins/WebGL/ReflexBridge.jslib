mergeInto(LibraryManager.library, {
  // Bridge (docs/api-contract.md section 6): dispatch a "reflexlab" CustomEvent on this
  // instance's own canvas, so events are scoped to the element React is listening on.
  ReflexBridge_Emit: function (typePtr, payloadPtr) {
    var detail = { type: UTF8ToString(typePtr), payload: UTF8ToString(payloadPtr) };
    Module['canvas'].dispatchEvent(new CustomEvent('reflexlab', { detail: detail }));
  },

  // ---- Timing probe (spike only) ----------------------------------------------------
  // Records event.timeStamp (performance.now() timebase) of DOM input events on the canvas,
  // so C# can compare it with the timestamp the Unity Input System assigns to the same press.
  ReflexProbe_Install: function () {
    var canvas = Module['canvas'];
    if (canvas.reflexProbe) return;
    var probe = { lastInputTimeStamp: -1 };
    var record = function (event) { probe.lastInputTimeStamp = event.timeStamp; };
    canvas.addEventListener('pointerdown', record, { capture: true, passive: true });
    canvas.addEventListener('keydown', record, { capture: true, passive: true });
    canvas.reflexProbe = probe;
  },

  ReflexProbe_LastInputTimeStamp: function () {
    var probe = Module['canvas'].reflexProbe;
    return probe ? probe.lastInputTimeStamp : -1;
  },

  ReflexProbe_Now: function () {
    return performance.now();
  }
});
