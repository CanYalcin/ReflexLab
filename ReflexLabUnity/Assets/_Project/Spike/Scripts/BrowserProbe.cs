#if UNITY_WEBGL && !UNITY_EDITOR
using System.Runtime.InteropServices;
#endif

namespace ReflexLab.Spike
{
    /// <summary>
    /// Spike-only access to the browser clock and to the timeStamp of the last DOM input event
    /// seen on the Unity canvas. Both use the performance.now() timebase (milliseconds).
    /// Outside a WebGL player every value is NaN.
    /// </summary>
    public static class BrowserProbe
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] private static extern void ReflexProbe_Install();
        [DllImport("__Internal")] private static extern double ReflexProbe_Now();
        [DllImport("__Internal")] private static extern double ReflexProbe_LastInputTimeStamp();

        public static bool Available => true;
        public static void Install() => ReflexProbe_Install();
        public static double NowMs() => ReflexProbe_Now();
        public static double LastInputTimeStampMs() => ReflexProbe_LastInputTimeStamp();
#else
        public static bool Available => false;
        public static void Install() { }
        public static double NowMs() => double.NaN;
        public static double LastInputTimeStampMs() => double.NaN;
#endif
    }
}
