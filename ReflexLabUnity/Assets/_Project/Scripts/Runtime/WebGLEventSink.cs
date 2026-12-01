#if UNITY_WEBGL && !UNITY_EDITOR
using System.Runtime.InteropServices;

namespace ReflexLab.Runtime
{
    /// <summary>Dispatches a "reflexlab" CustomEvent on the Unity canvas via ReflexBridge.jslib.</summary>
    public sealed class WebGLEventSink : IGameEventSink
    {
        [DllImport("__Internal")]
        private static extern void ReflexBridge_Emit(string type, string payloadJson);

        public void Emit(string type, string payloadJson) => ReflexBridge_Emit(type, payloadJson ?? string.Empty);
    }
}
#endif
