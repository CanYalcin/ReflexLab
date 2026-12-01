using System;
using System.Collections.Generic;

namespace ReflexLab.Core
{
    public enum GamePhase
    {
        Idle,
        Waiting,
        Signal,
        Feedback,
        Completed,
    }

    [Flags]
    public enum PauseReason
    {
        None = 0,
        Hidden = 1,     // the host page hid the game (React: PauseGame)
        FocusLost = 2,  // the window or tab lost focus
    }

    /// <summary>
    /// Reaction test rules (docs/architecture.md, section 5) as a plain state machine.
    /// Idle -> Waiting(delay) -> Signal -> Feedback -> (next attempt | Completed).
    ///
    /// Time only advances through <see cref="Tick"/>, which reads the injected clock; input arrives
    /// through <see cref="Press"/> with the input event's own timestamp. Both use seconds on the same
    /// timebase, so the logic is deterministic under a fake clock.
    /// </summary>
    public sealed class ReactionTest
    {
        public const int AttemptsPerSession = 5;
        public const int MinDelayMs = 1000;
        public const int MaxDelayMs = 3500;
        public const int MinValidReactionMs = 100;
        public const int TimeoutMs = 2000;
        public const int FeedbackMs = 1200;

        // Guards against binary floating-point error when seconds are converted to milliseconds
        // (e.g. 10.243 - 10.0 = 0.24299999999999855).
        private const double EpsilonMs = 1e-6;

        private readonly IClock _clock;
        private readonly IRandomSource _random;
        private readonly List<AttemptResult> _results = new List<AttemptResult>(AttemptsPerSession);
        private double _phaseStartedAt;
        private double _signalShownAt;
        private PauseReason _pauseReasons;
        private bool _attemptDiscarded;

        public ReactionTest(IClock clock, IRandomSource random)
        {
            _clock = clock ?? throw new ArgumentNullException(nameof(clock));
            _random = random ?? throw new ArgumentNullException(nameof(random));
        }

        public GamePhase Phase { get; private set; } = GamePhase.Idle;

        /// <summary>Delay (ms) of the attempt in progress, or of the last finished attempt.</summary>
        public int CurrentDelayMs { get; private set; }

        public IReadOnlyList<AttemptResult> Results => _results;

        public AttemptResult? LastResult => _results.Count > 0 ? _results[_results.Count - 1] : (AttemptResult?)null;

        /// <summary>1-based attempt being played (Waiting/Signal) or just finished (Feedback/Completed); 0 in Idle.</summary>
        public int AttemptNumber =>
            Phase == GamePhase.Waiting || Phase == GamePhase.Signal ? _results.Count + 1 : _results.Count;

        public bool IsPaused => _pauseReasons != PauseReason.None;

        /// <summary>Raised once, after the last attempt's feedback, with all results.</summary>
        public event Action<IReadOnlyList<AttemptResult>> SessionCompleted;

        /// <summary>Raised when pausing discards an active attempt (argument: attempt number).</summary>
        public event Action<int> AttemptDiscarded;

        /// <summary>Raised when resuming restarts a discarded attempt (argument: attempt number).</summary>
        public event Action<int> AttemptRestarted;

        /// <summary>Click, tap or Space. <paramref name="inputTime"/> is the input event's timestamp (seconds).</summary>
        public void Press(double inputTime)
        {
            if (IsPaused) return;
            switch (Phase)
            {
                case GamePhase.Idle:
                    BeginAttempt();
                    break;
                case GamePhase.Waiting:
                    Record(AttemptOutcome.FalseStart, null);
                    break;
                case GamePhase.Signal:
                    var elapsedMs = Math.Floor((inputTime - _signalShownAt) * 1000.0 + EpsilonMs);
                    if (elapsedMs < MinValidReactionMs) Record(AttemptOutcome.FalseStart, null); // includes input before the signal
                    else if (elapsedMs >= TimeoutMs) Record(AttemptOutcome.Timeout, null);
                    else Record(AttemptOutcome.Valid, (int)elapsedMs);
                    break;
                // Feedback and Completed ignore input.
            }
        }

        /// <summary>Advance time-based transitions. Call once per frame, before rendering.</summary>
        public void Tick()
        {
            if (IsPaused) return;
            var now = _clock.Now;
            switch (Phase)
            {
                case GamePhase.Waiting when Elapsed(now, CurrentDelayMs):
                    Phase = GamePhase.Signal;
                    // The caller renders this frame next, so this is the time the signal becomes visible.
                    _signalShownAt = now;
                    _phaseStartedAt = now;
                    break;
                case GamePhase.Signal when Elapsed(now, TimeoutMs):
                    Record(AttemptOutcome.Timeout, null);
                    break;
                case GamePhase.Feedback when Elapsed(now, FeedbackMs):
                    if (_results.Count >= AttemptsPerSession)
                    {
                        Phase = GamePhase.Completed;
                        SessionCompleted?.Invoke(_results);
                    }
                    else
                    {
                        BeginAttempt();
                    }
                    break;
            }
        }

        /// <summary>Reset everything to Idle (React: StartNewSession). Pause state is external and is kept.</summary>
        public void StartNewSession()
        {
            _results.Clear();
            _attemptDiscarded = false;
            CurrentDelayMs = 0;
            Phase = GamePhase.Idle;
        }

        /// <summary>
        /// Pause for <paramref name="reason"/>. An attempt in Waiting or Signal is discarded (never
        /// recorded) and restarted with a new delay once every pause reason has been cleared.
        /// </summary>
        public void Pause(PauseReason reason)
        {
            if (reason == PauseReason.None) return;
            var wasPaused = IsPaused;
            _pauseReasons |= reason;
            if (wasPaused) return;

            if (Phase == GamePhase.Waiting || Phase == GamePhase.Signal)
            {
                _attemptDiscarded = true;
                AttemptDiscarded?.Invoke(AttemptNumber);
            }
        }

        public void Resume(PauseReason reason)
        {
            if ((_pauseReasons & reason) == PauseReason.None) return;
            _pauseReasons &= ~reason;
            if (IsPaused) return;

            if (_attemptDiscarded)
            {
                _attemptDiscarded = false;
                BeginAttempt();
                AttemptRestarted?.Invoke(AttemptNumber);
            }
            else if (Phase == GamePhase.Feedback)
            {
                _phaseStartedAt = _clock.Now; // show the feedback again for its full duration
            }
        }

        private void BeginAttempt()
        {
            CurrentDelayMs = _random.RangeInclusive(MinDelayMs, MaxDelayMs);
            Phase = GamePhase.Waiting;
            _phaseStartedAt = _clock.Now;
        }

        private void Record(AttemptOutcome outcome, int? reactionMs)
        {
            _results.Add(new AttemptResult(_results.Count + 1, outcome, reactionMs, CurrentDelayMs));
            Phase = GamePhase.Feedback;
            _phaseStartedAt = _clock.Now;
        }

        private bool Elapsed(double now, int durationMs) => (now - _phaseStartedAt) * 1000.0 + EpsilonMs >= durationMs;
    }
}
