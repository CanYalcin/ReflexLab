using System;

namespace ReflexLab.Core
{
    public enum AttemptOutcome
    {
        Valid,
        FalseStart,
        Timeout,
    }

    /// <summary>Outcome of one attempt. <see cref="ReactionMs"/> is set only for valid attempts.</summary>
    public readonly struct AttemptResult
    {
        public AttemptResult(int index, AttemptOutcome outcome, int? reactionMs, int delayMs)
        {
            if ((outcome == AttemptOutcome.Valid) != reactionMs.HasValue)
                throw new ArgumentException("reactionMs must be set exactly when the outcome is Valid.");
            Index = index;
            Outcome = outcome;
            ReactionMs = reactionMs;
            DelayMs = delayMs;
        }

        /// <summary>1-based position in the session.</summary>
        public int Index { get; }
        public AttemptOutcome Outcome { get; }
        public int? ReactionMs { get; }
        public int DelayMs { get; }
    }
}
