using UnityEngine;

namespace ReflexLab.Runtime
{
    /// <summary>Editor and non-WebGL fallback: logs the exact payload React would receive.</summary>
    public sealed class EditorEventSink : IGameEventSink
    {
        public void Emit(string type, string payloadJson) =>
            Debug.Log($"[ReflexBridge] {type} {payloadJson}");
    }
}
