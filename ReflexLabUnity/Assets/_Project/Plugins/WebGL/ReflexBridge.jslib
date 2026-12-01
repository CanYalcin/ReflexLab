mergeInto(LibraryManager.library, {
  // Bridge (docs/api-contract.md section 6): dispatch a "reflexlab" CustomEvent on this
  // instance's own canvas, so events are scoped to the element React is listening on.
  ReflexBridge_Emit: function (typePtr, payloadPtr) {
    var detail = { type: UTF8ToString(typePtr), payload: UTF8ToString(payloadPtr) };
    Module['canvas'].dispatchEvent(new CustomEvent('reflexlab', { detail: detail }));
  }
});
