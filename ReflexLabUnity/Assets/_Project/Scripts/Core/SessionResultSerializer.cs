using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace ReflexLab.Core
{
    /// <summary>
    /// Serialises a finished session as the versioned SessionResult (docs/api-contract.md, 6.1).
    /// Hand-written because JsonUtility cannot emit null for value types; avoids a JSON dependency.
    /// </summary>
    public static class SessionResultSerializer
    {
        public const int SchemaVersion = 1;

        public static string ToJson(IReadOnlyList<AttemptResult> attempts)
        {
            if (attempts == null) throw new ArgumentNullException(nameof(attempts));
            var json = new StringBuilder(64 + attempts.Count * 80);
            json.Append("{\"schemaVersion\":").Append(SchemaVersion.ToString(CultureInfo.InvariantCulture)).Append(",\"attempts\":[");
            for (var i = 0; i < attempts.Count; i++)
            {
                var attempt = attempts[i];
                if (i > 0) json.Append(',');
                json.Append("{\"index\":").Append(attempt.Index.ToString(CultureInfo.InvariantCulture))
                    .Append(",\"outcome\":\"").Append(OutcomeName(attempt.Outcome)).Append('"')
                    .Append(",\"reactionMs\":")
                    .Append(attempt.ReactionMs.HasValue ? attempt.ReactionMs.Value.ToString(CultureInfo.InvariantCulture) : "null")
                    .Append(",\"delayMs\":").Append(attempt.DelayMs.ToString(CultureInfo.InvariantCulture))
                    .Append('}');
            }
            return json.Append("]}").ToString();
        }

        public static string OutcomeName(AttemptOutcome outcome)
        {
            switch (outcome)
            {
                case AttemptOutcome.Valid: return "valid";
                case AttemptOutcome.FalseStart: return "false_start";
                case AttemptOutcome.Timeout: return "timeout";
                default: throw new ArgumentOutOfRangeException(nameof(outcome), outcome, null);
            }
        }
    }
}
