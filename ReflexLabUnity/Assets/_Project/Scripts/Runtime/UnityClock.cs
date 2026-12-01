using ReflexLab.Core;
using UnityEngine;

namespace ReflexLab.Runtime
{
    /// <summary>Real-time clock in seconds; the timebase input timestamps are converted to.</summary>
    public sealed class UnityClock : IClock
    {
        public double Now => Time.realtimeSinceStartupAsDouble;
    }
}
