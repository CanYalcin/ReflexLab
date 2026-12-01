using System.Collections.Generic;
using ReflexLab.Core;

namespace ReflexLab.Tests
{
    /// <summary>Manually advanced clock (seconds).</summary>
    internal sealed class FakeClock : IClock
    {
        public double Now { get; set; } = 100.0;

        public void AdvanceMs(double milliseconds) => Now += milliseconds / 1000.0;
    }

    /// <summary>Returns queued values (or the minimum) and records every requested range.</summary>
    internal sealed class FakeRandom : IRandomSource
    {
        private readonly Queue<int> _values = new Queue<int>();

        public List<(int Min, int Max)> Requests { get; } = new List<(int, int)>();

        public FakeRandom(params int[] values)
        {
            foreach (var value in values) _values.Enqueue(value);
        }

        public int RangeInclusive(int minInclusive, int maxInclusive)
        {
            Requests.Add((minInclusive, maxInclusive));
            return _values.Count > 0 ? _values.Dequeue() : minInclusive;
        }
    }
}
