using System.Collections.Generic;
using System.Linq;
using NUnit.Framework;
using ReflexLab.Core;

namespace ReflexLab.Tests
{
    public sealed class ReactionTestTests
    {
        private const int Delay = 2000;

        private FakeClock _clock;
        private FakeRandom _random;
        private ReactionTest _test;

        [SetUp]
        public void SetUp()
        {
            _clock = new FakeClock();
            _random = new FakeRandom(Delay, Delay, Delay, Delay, Delay, Delay, Delay, Delay, Delay, Delay);
            _test = new ReactionTest(_clock, _random);
        }

        // ---- Helpers ------------------------------------------------------------------------------

        private void Advance(double milliseconds)
        {
            _clock.AdvanceMs(milliseconds);
            _test.Tick();
        }

        private void PressNow() => _test.Press(_clock.Now);

        private void StartSession()
        {
            PressNow();
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
        }

        /// <summary>From Waiting: wait for the signal, react after <paramref name="reactionMs"/>.</summary>
        private void PlayValid(double reactionMs)
        {
            Advance(_test.CurrentDelayMs);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Signal));
            _clock.AdvanceMs(reactionMs);
            PressNow();
        }

        private void FinishFeedback() => Advance(ReactionTest.FeedbackMs);

        private void PlayFullSession()
        {
            StartSession();
            for (var i = 0; i < ReactionTest.AttemptsPerSession; i++)
            {
                PlayValid(250 + i);
                FinishFeedback();
            }
        }

        // ---- Session shape ------------------------------------------------------------------------

        [Test]
        public void StartsIdleAndFirstPressStartsTheSessionWithoutRecording()
        {
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Idle));
            Assert.That(_test.AttemptNumber, Is.EqualTo(0));

            PressNow();

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Assert.That(_test.AttemptNumber, Is.EqualTo(1));
            Assert.That(_test.Results, Is.Empty);
        }

        [Test]
        public void SessionContainsExactlyFiveAttemptsThenCompletes()
        {
            IReadOnlyList<AttemptResult> completed = null;
            var completedEvents = 0;
            _test.SessionCompleted += results => { completed = results; completedEvents++; };

            PlayFullSession();

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Completed));
            Assert.That(_test.Results.Select(r => r.Index), Is.EqualTo(new[] { 1, 2, 3, 4, 5 }));
            Assert.That(completedEvents, Is.EqualTo(1));
            Assert.That(completed.Count, Is.EqualTo(5));
        }

        [Test]
        public void EveryOutcomeCountsAsOneOfTheFiveAttempts()
        {
            StartSession();
            PressNow();                       // 1: false start (before the signal)
            FinishFeedback();
            PlayValid(240);                   // 2: valid
            FinishFeedback();
            Advance(Delay);                   // 3: timeout
            Advance(ReactionTest.TimeoutMs);
            FinishFeedback();
            PlayValid(50);                    // 4: false start (< 100 ms)
            FinishFeedback();
            PlayValid(300);                   // 5: valid
            FinishFeedback();

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Completed));
            Assert.That(_test.Results.Select(r => r.Outcome), Is.EqualTo(new[]
            {
                AttemptOutcome.FalseStart, AttemptOutcome.Valid, AttemptOutcome.Timeout,
                AttemptOutcome.FalseStart, AttemptOutcome.Valid,
            }));
        }

        // ---- Delay ----------------------------------------------------------------------------------

        [Test]
        public void EachAttemptRequestsADelayBetween1000And3500Inclusive()
        {
            PlayFullSession();

            Assert.That(_random.Requests.Count, Is.EqualTo(5));
            Assert.That(_random.Requests, Has.All.EqualTo((ReactionTest.MinDelayMs, ReactionTest.MaxDelayMs)));
            Assert.That((ReactionTest.MinDelayMs, ReactionTest.MaxDelayMs), Is.EqualTo((1000, 3500)));
        }

        [Test]
        public void SystemRandomSourceStaysWithinBoundsAndReachesBothEnds()
        {
            var source = new SystemRandomSource(seed: 12345);
            var samples = Enumerable.Range(0, 50_000)
                .Select(_ => source.RangeInclusive(ReactionTest.MinDelayMs, ReactionTest.MaxDelayMs))
                .ToList();

            Assert.That(samples.Min(), Is.EqualTo(1000));
            Assert.That(samples.Max(), Is.EqualTo(3500));
        }

        [Test]
        public void SignalAppearsExactlyWhenTheDelayHasElapsed()
        {
            _random = new FakeRandom(1234);
            _test = new ReactionTest(_clock, _random);
            StartSession();

            Advance(1233);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Advance(1);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Signal));
        }

        [Test]
        public void ResultRecordsTheAttemptDelay()
        {
            _random = new FakeRandom(1500);
            _test = new ReactionTest(_clock, _random);
            StartSession();

            PlayValid(250);

            Assert.That(_test.LastResult.Value.DelayMs, Is.EqualTo(1500));
        }

        // ---- Outcomes -------------------------------------------------------------------------------

        [Test]
        public void PressBeforeTheSignalIsAFalseStartWithNullReaction()
        {
            StartSession();
            Advance(Delay - 1);

            PressNow();

            var result = _test.LastResult.Value;
            Assert.That(result.Outcome, Is.EqualTo(AttemptOutcome.FalseStart));
            Assert.That(result.ReactionMs, Is.Null);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Feedback));
        }

        [Test]
        public void InputTimestampedBeforeTheSignalIsAFalseStartEvenIfHandledAfterIt()
        {
            StartSession();
            Advance(Delay);                                  // signal shown at clock.Now
            _test.Press(_clock.Now - 0.005);                 // event happened 5 ms before the signal

            Assert.That(_test.LastResult.Value.Outcome, Is.EqualTo(AttemptOutcome.FalseStart));
        }

        [TestCase(0)]
        [TestCase(50)]
        [TestCase(99)]
        [TestCase(99.9)]
        public void ReactionBelow100MsIsAFalseStart(double reactionMs)
        {
            StartSession();

            PlayValid(reactionMs);

            Assert.That(_test.LastResult.Value.Outcome, Is.EqualTo(AttemptOutcome.FalseStart));
            Assert.That(_test.LastResult.Value.ReactionMs, Is.Null);
        }

        [TestCase(100, 100)]
        [TestCase(243, 243)]
        [TestCase(243.7, 243)]   // truncated to whole milliseconds
        [TestCase(1999, 1999)]
        [TestCase(1999.9, 1999)]
        public void ValidReactionIsRecordedInWholeMilliseconds(double reactionMs, int expected)
        {
            StartSession();

            PlayValid(reactionMs);

            var result = _test.LastResult.Value;
            Assert.That(result.Outcome, Is.EqualTo(AttemptOutcome.Valid));
            Assert.That(result.ReactionMs, Is.EqualTo(expected));
            Assert.That(result.Index, Is.EqualTo(1));
        }

        [Test]
        public void TimeoutOccursAt2000MsWithoutInput()
        {
            StartSession();
            Advance(Delay);

            Advance(1999);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Signal));
            Advance(1);

            var result = _test.LastResult.Value;
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Feedback));
            Assert.That(result.Outcome, Is.EqualTo(AttemptOutcome.Timeout));
            Assert.That(result.ReactionMs, Is.Null);
        }

        [Test]
        public void InputTimestampedAtOrAfter2000MsIsATimeout()
        {
            StartSession();

            PlayValid(2000); // handled before the next Tick, but the event itself is too late

            Assert.That(_test.LastResult.Value.Outcome, Is.EqualTo(AttemptOutcome.Timeout));
            Assert.That(_test.LastResult.Value.ReactionMs, Is.Null);
        }

        // ---- Feedback ---------------------------------------------------------------------------------

        [Test]
        public void InputDuringFeedbackIsIgnored()
        {
            StartSession();
            PlayValid(250);

            Advance(100);
            PressNow();
            Advance(500);
            PressNow();

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Feedback));
            Assert.That(_test.Results.Count, Is.EqualTo(1));
            Assert.That(_random.Requests.Count, Is.EqualTo(1)); // no new attempt was started
        }

        [Test]
        public void NextAttemptStartsAfterAbout1200MsOfFeedback()
        {
            StartSession();
            PlayValid(250);

            Advance(ReactionTest.FeedbackMs - 1);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Feedback));
            Advance(1);

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Assert.That(_test.AttemptNumber, Is.EqualTo(2));
        }

        // ---- Completed and new sessions ---------------------------------------------------------------

        [Test]
        public void CompletedIgnoresInputAndTimeUntilStartNewSession()
        {
            PlayFullSession();
            var results = _test.Results.ToList();

            for (var i = 0; i < 5; i++)
            {
                PressNow();
                Advance(5000);
            }

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Completed));
            Assert.That(_test.Results, Is.EqualTo(results));
        }

        [Test]
        public void StartNewSessionResetsAllState()
        {
            PlayFullSession();

            _test.StartNewSession();

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Idle));
            Assert.That(_test.Results, Is.Empty);
            Assert.That(_test.LastResult, Is.Null);
            Assert.That(_test.AttemptNumber, Is.EqualTo(0));
            Assert.That(_test.CurrentDelayMs, Is.EqualTo(0));

            StartSession();
            PlayValid(222);
            Assert.That(_test.LastResult.Value.Index, Is.EqualTo(1));
            Assert.That(_test.LastResult.Value.ReactionMs, Is.EqualTo(222));
        }

        [Test]
        public void StartNewSessionMidSessionDiscardsPartialResults()
        {
            StartSession();
            PlayValid(250);
            FinishFeedback();

            _test.StartNewSession();

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Idle));
            Assert.That(_test.Results, Is.Empty);
        }

        // ---- Pause / focus loss -------------------------------------------------------------------

        [TestCase(PauseReason.FocusLost)]
        [TestCase(PauseReason.Hidden)]
        public void PauseDuringWaitingDiscardsTheAttemptAndResumeRestartsItWithANewDelay(PauseReason reason)
        {
            var discarded = new List<int>();
            var restarted = new List<int>();
            _test.AttemptDiscarded += discarded.Add;
            _test.AttemptRestarted += restarted.Add;
            StartSession();
            Advance(Delay / 2.0);

            _test.Pause(reason);
            Advance(10_000);
            PressNow();                                     // ignored while paused
            _test.Resume(reason);

            Assert.That(_test.Results, Is.Empty);           // nothing recorded for the discarded attempt
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Assert.That(_test.AttemptNumber, Is.EqualTo(1));
            Assert.That(_random.Requests.Count, Is.EqualTo(2)); // a fresh delay was drawn
            Assert.That(discarded, Is.EqualTo(new[] { 1 }));
            Assert.That(restarted, Is.EqualTo(new[] { 1 }));

            Advance(Delay - 1);                              // the delay restarts from the resume time
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Advance(1);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Signal));
        }

        [Test]
        public void PauseDuringSignalDiscardsTheAttemptInsteadOfTimingOut()
        {
            StartSession();
            PlayValid(250);
            FinishFeedback();
            Advance(Delay);                                  // attempt 2 shows its signal

            _test.Pause(PauseReason.FocusLost);
            Advance(ReactionTest.TimeoutMs * 2);
            _test.Resume(PauseReason.FocusLost);

            Assert.That(_test.Results.Count, Is.EqualTo(1));
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Assert.That(_test.AttemptNumber, Is.EqualTo(2));
        }

        [Test]
        public void AttemptRestartsOnlyWhenEveryPauseReasonHasCleared()
        {
            StartSession();
            _test.Pause(PauseReason.Hidden);
            _test.Pause(PauseReason.FocusLost);

            _test.Resume(PauseReason.FocusLost);
            Assert.That(_test.IsPaused, Is.True);
            Assert.That(_random.Requests.Count, Is.EqualTo(1));

            _test.Resume(PauseReason.Hidden);
            Assert.That(_test.IsPaused, Is.False);
            Assert.That(_random.Requests.Count, Is.EqualTo(2));
        }

        [Test]
        public void PauseDuringFeedbackKeepsTheResultAndShowsTheFeedbackAgainOnResume()
        {
            StartSession();
            PlayValid(250);
            Advance(1000);

            _test.Pause(PauseReason.Hidden);
            Advance(10_000);
            _test.Resume(PauseReason.Hidden);

            Assert.That(_test.Results.Count, Is.EqualTo(1));
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Feedback));
            Advance(ReactionTest.FeedbackMs - 1);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Feedback));
            Advance(1);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
        }

        [Test]
        public void PauseInIdleOrCompletedChangesNothing()
        {
            _test.Pause(PauseReason.Hidden);
            _test.Resume(PauseReason.Hidden);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Idle));
            Assert.That(_random.Requests, Is.Empty);

            PlayFullSession();
            _test.Pause(PauseReason.FocusLost);
            _test.Resume(PauseReason.FocusLost);
            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Completed));
            Assert.That(_test.Results.Count, Is.EqualTo(5));
        }

        [Test]
        public void ResumeWithoutPauseIsANoOp()
        {
            StartSession();

            _test.Resume(PauseReason.Hidden);

            Assert.That(_test.Phase, Is.EqualTo(GamePhase.Waiting));
            Assert.That(_random.Requests.Count, Is.EqualTo(1));
        }
    }
}
