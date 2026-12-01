using System;
using System.Globalization;
using System.Threading;
using NUnit.Framework;
using ReflexLab.Core;

namespace ReflexLab.Tests
{
    public sealed class SessionResultSerializerTests
    {
        private static readonly AttemptResult[] ContractExample =
        {
            new AttemptResult(1, AttemptOutcome.Valid, 241, 2310),
            new AttemptResult(2, AttemptOutcome.FalseStart, null, 1875),
            new AttemptResult(3, AttemptOutcome.Valid, 263, 3120),
            new AttemptResult(4, AttemptOutcome.Timeout, null, 1450),
            new AttemptResult(5, AttemptOutcome.Valid, 228, 2790),
        };

        private const string ContractExampleJson =
            "{\"schemaVersion\":1,\"attempts\":[" +
            "{\"index\":1,\"outcome\":\"valid\",\"reactionMs\":241,\"delayMs\":2310}," +
            "{\"index\":2,\"outcome\":\"false_start\",\"reactionMs\":null,\"delayMs\":1875}," +
            "{\"index\":3,\"outcome\":\"valid\",\"reactionMs\":263,\"delayMs\":3120}," +
            "{\"index\":4,\"outcome\":\"timeout\",\"reactionMs\":null,\"delayMs\":1450}," +
            "{\"index\":5,\"outcome\":\"valid\",\"reactionMs\":228,\"delayMs\":2790}]}";

        [Test]
        public void SerialisesTheContractExampleExactlyIncludingNulls()
        {
            Assert.That(SessionResultSerializer.ToJson(ContractExample), Is.EqualTo(ContractExampleJson));
        }

        [Test]
        public void OutputDoesNotDependOnTheCurrentCulture()
        {
            var original = Thread.CurrentThread.CurrentCulture;
            try
            {
                Thread.CurrentThread.CurrentCulture = new CultureInfo("ar-SA"); // non-Latin digits, other separators
                Assert.That(SessionResultSerializer.ToJson(ContractExample), Is.EqualTo(ContractExampleJson));
            }
            finally
            {
                Thread.CurrentThread.CurrentCulture = original;
            }
        }

        [Test]
        public void OutcomeNamesMatchTheContract()
        {
            Assert.That(SessionResultSerializer.OutcomeName(AttemptOutcome.Valid), Is.EqualTo("valid"));
            Assert.That(SessionResultSerializer.OutcomeName(AttemptOutcome.FalseStart), Is.EqualTo("false_start"));
            Assert.That(SessionResultSerializer.OutcomeName(AttemptOutcome.Timeout), Is.EqualTo("timeout"));
        }

        [Test]
        public void SerialisesAResultProducedByTheStateMachine()
        {
            var clock = new FakeClock();
            var test = new ReactionTest(clock, new FakeRandom(1000, 1000, 1000, 1000, 1000));
            string json = null;
            test.SessionCompleted += results => json = SessionResultSerializer.ToJson(results);

            test.Press(clock.Now);                       // start
            for (var i = 0; i < ReactionTest.AttemptsPerSession; i++)
            {
                clock.AdvanceMs(1000); test.Tick();        // signal
                clock.AdvanceMs(300); test.Press(clock.Now);
                clock.AdvanceMs(1200); test.Tick();        // feedback done
            }

            Assert.That(json, Does.StartWith("{\"schemaVersion\":1,\"attempts\":[{\"index\":1,\"outcome\":\"valid\",\"reactionMs\":300,\"delayMs\":1000}"));
            Assert.That(json, Does.EndWith("{\"index\":5,\"outcome\":\"valid\",\"reactionMs\":300,\"delayMs\":1000}]}"));
        }

        [Test]
        public void AttemptResultRejectsInconsistentReactionValues()
        {
            Assert.Throws<ArgumentException>(() => new AttemptResult(1, AttemptOutcome.Valid, null, 1000));
            Assert.Throws<ArgumentException>(() => new AttemptResult(1, AttemptOutcome.Timeout, 500, 1000));
            Assert.Throws<ArgumentException>(() => new AttemptResult(1, AttemptOutcome.FalseStart, 50, 1000));
        }
    }
}
