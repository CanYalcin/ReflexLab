namespace ReflexLab.Runtime
{
    /// <summary>
    /// Outbound channel from the game to its host page. Unity never talks to the API;
    /// it only emits events that React interprets (docs/api-contract.md, section 6).
    /// </summary>
    public interface IGameEventSink
    {
        /// <param name="type">Event type, e.g. "ready" or "sessionCompleted".</param>
        /// <param name="payloadJson">JSON payload, or an empty string when there is none.</param>
        void Emit(string type, string payloadJson);
    }

    public static class GameEventSinks
    {
        /// <summary>WebGL player: jslib bridge. Editor and other platforms: console log.</summary>
        public static IGameEventSink CreateDefault()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            return new WebGLEventSink();
#else
            return new EditorEventSink();
#endif
        }
    }
}
