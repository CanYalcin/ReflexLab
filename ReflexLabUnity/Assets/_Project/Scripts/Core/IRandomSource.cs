using System;

namespace ReflexLab.Core
{
    /// <summary>Source of the random pre-signal delays (test seam).</summary>
    public interface IRandomSource
    {
        /// <summary>Uniform integer in [<paramref name="minInclusive"/>, <paramref name="maxInclusive"/>].</summary>
        int RangeInclusive(int minInclusive, int maxInclusive);
    }

    public sealed class SystemRandomSource : IRandomSource
    {
        private readonly Random _random;

        public SystemRandomSource() : this(new Random()) { }

        public SystemRandomSource(int seed) : this(new Random(seed)) { }

        private SystemRandomSource(Random random) => _random = random;

        public int RangeInclusive(int minInclusive, int maxInclusive) =>
            _random.Next(minInclusive, maxInclusive + 1);
    }
}
