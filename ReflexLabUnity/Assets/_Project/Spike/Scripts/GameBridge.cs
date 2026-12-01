using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;

namespace ReflexLab.Spike
{
    /// <summary>
    /// M1 integration spike (throwaway; replaced in M3). Lives on a GameObject named "GameBridge"
    /// so React can call SendMessage("GameBridge", ...).
    ///
    /// Behaviour:
    ///  - Emits "ready" once input is set up, then starts attempt 1.
    ///  - Every press (pointer/touch or Space) ends the active attempt, records a timing sample and
    ///    emits a spike-only "probeSample" event.
    ///  - After 5 attempts it emits a contract-shaped but FAKE "sessionCompleted" payload and ignores
    ///    input until StartNewSession arrives.
    ///  - PauseGame (React hides the game): input off, frame rate throttled, and an active attempt is
    ///    discarded. ResumeGame restores both and restarts that attempt (same rule as focus loss).
    /// </summary>
    public sealed class GameBridge : MonoBehaviour
    {
        private const int AttemptsPerSession = 5;
        private const int PausedFrameRate = 1;

        private static readonly Color IdleColor = new(0.12f, 0.14f, 0.18f);
        private static readonly Color PressColor = new(0.09f, 0.64f, 0.29f);
        private static readonly Color CompletedColor = new(0.20f, 0.30f, 0.55f);

        private IGameEventSink _sink;
        private InputAction _press;
        private Camera _camera;
        private int _completedAttempts;
        private bool _completed;
        private bool _paused;
        private int _discardedAttempt;            // attempt number discarded by the last pause, 0 if none
        private int _frameRateBeforePause;
        private int _vSyncBeforePause;
        private double _attemptStartedAt;          // Time.realtimeSinceStartupAsDouble
        private float _flashUntil;

        // Offset between the browser clock (performance.now, ms) and Unity's realtime clock (ms),
        // sampled once per frame. Its spread shows whether both clocks share one timebase.
        private double _clockOffsetMs = double.NaN;
        private double _clockOffsetMinMs = double.PositiveInfinity;
        private double _clockOffsetMaxMs = double.NegativeInfinity;
        private readonly List<float> _frameDeltasMs = new(4096);

        private int CurrentAttempt => _completedAttempts + 1;

        private void Awake()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            // Unity only takes keystrokes while its canvas has focus; React inputs keep working.
            WebGLInput.captureAllKeyboardInput = false;
#endif
            _sink = GameEventSinks.CreateDefault();
            _camera = Camera.main;
            SetColor(IdleColor);
        }

        private void OnEnable()
        {
            BrowserProbe.Install();
            _press = new InputAction("Press", InputActionType.Button);
            _press.AddBinding("<Pointer>/press");
            _press.AddBinding("<Keyboard>/space");
            _press.performed += OnPress;
            if (!_paused) _press.Enable();
        }

        private void OnDisable()
        {
            _press.performed -= OnPress;
            _press.Disable();
            _press.Dispose();
        }

        private void Start()
        {
            BeginAttempt();
            _sink.Emit("ready", string.Empty);
        }

        private void Update()
        {
            _frameDeltasMs.Add(Time.unscaledDeltaTime * 1000f);

            if (BrowserProbe.Available)
            {
                var offset = BrowserProbe.NowMs() - Time.realtimeSinceStartupAsDouble * 1000.0;
                _clockOffsetMs = offset;
                if (offset < _clockOffsetMinMs) _clockOffsetMinMs = offset;
                if (offset > _clockOffsetMaxMs) _clockOffsetMaxMs = offset;
            }

            if (!_completed && _flashUntil > 0f && Time.unscaledTime > _flashUntil)
            {
                _flashUntil = 0f;
                SetColor(IdleColor);
            }
        }

        // ---- React -> Unity messages (SendMessage("GameBridge", ...)) --------------------------

        public void StartNewSession()
        {
            _completedAttempts = 0;
            _completed = false;
            _discardedAttempt = 0;
            _flashUntil = 0f;
            SetColor(IdleColor);
            BeginAttempt();
            Debug.Log("[Spike] StartNewSession received");
        }

        /// <summary>The host page hid the game: stop accepting input and stop spending frames.</summary>
        public void PauseGame()
        {
            if (_paused) return;
            _paused = true;
            _press.Disable();

            if (!_completed)
            {
                // An attempt cannot continue unseen: discard it; it is restarted on resume.
                _discardedAttempt = CurrentAttempt;
                _sink.Emit("attemptDiscarded", "{\"attempt\":" + _discardedAttempt + ",\"reason\":\"hidden\"}");
            }

            // targetFrameRate is ignored while vSync is on, so both are switched while hidden.
            _frameRateBeforePause = Application.targetFrameRate;
            _vSyncBeforePause = QualitySettings.vSyncCount;
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = PausedFrameRate;
            Debug.Log($"[Spike] PauseGame (frame {Time.frameCount})");
        }

        /// <summary>The host page shows the game again.</summary>
        public void ResumeGame()
        {
            if (!_paused) return;
            _paused = false;
            QualitySettings.vSyncCount = _vSyncBeforePause;
            Application.targetFrameRate = _frameRateBeforePause;

            if (!_completed && _discardedAttempt > 0)
            {
                BeginAttempt();
                _sink.Emit("attemptRestarted", "{\"attempt\":" + _discardedAttempt + ",\"reason\":\"hidden\"}");
                _discardedAttempt = 0;
            }

            _press.Enable();
            Debug.Log($"[Spike] ResumeGame (frame {Time.frameCount})");
        }

        // ---- Game flow ----------------------------------------------------------------------------

        private void BeginAttempt()
        {
            _attemptStartedAt = Time.realtimeSinceStartupAsDouble;
        }

        private void OnPress(InputAction.CallbackContext context)
        {
            if (_completed || _paused) return;

            // Same-timebase measurements (Input System clock):
            var inputNow = InputState.currentTime;           // "now", Input System timeline (s)
            var eventTime = context.time;                    // timestamp assigned to the press (s)
            var realtimeNow = Time.realtimeSinceStartupAsDouble;

            // Map the Input System timestamp onto Unity realtime, then onto the browser clock.
            var inputToRealtime = realtimeNow - inputNow;
            var eventRealtimeMs = (eventTime + inputToRealtime) * 1000.0;
            var browserEventMs = BrowserProbe.LastInputTimeStampMs();

            var attempt = CurrentAttempt;
            _completedAttempts++;
            var sample = new StringBuilder(320)
                .Append('{')
                .Append("\"index\":").Append(attempt)
                .Append(",\"control\":\"").Append(context.control.path).Append('"')
                .Append(",\"frame\":").Append(Time.frameCount)
                .Append(",\"attemptMs\":").Append(Num((eventRealtimeMs / 1000.0 - _attemptStartedAt) * 1000.0))
                .Append(",\"handlingDelayMs\":").Append(Num((inputNow - eventTime) * 1000.0))
                .Append(",\"inputClockToRealtimeMs\":").Append(Num(inputToRealtime * 1000.0))
                .Append(",\"eventMinusBrowserMs\":").Append(Num(eventRealtimeMs + _clockOffsetMs - browserEventMs))
                .Append(",\"handledMinusBrowserMs\":").Append(Num(realtimeNow * 1000.0 + _clockOffsetMs - browserEventMs))
                .Append(",\"clockOffsetSpreadMs\":").Append(Num(_clockOffsetMaxMs - _clockOffsetMinMs))
                .Append(",\"frameDelta\":").Append(FrameStats())
                .Append('}')
                .ToString();
            _sink.Emit("probeSample", sample);
            Debug.Log("[Spike] probeSample " + sample);

            SetColor(PressColor);
            _flashUntil = Time.unscaledTime + 0.15f;

            if (_completedAttempts >= AttemptsPerSession) CompleteSession();
            else BeginAttempt();
        }

        private void CompleteSession()
        {
            _completed = true;
            _flashUntil = 0f;
            SetColor(CompletedColor);

            // Contract-shaped (schemaVersion 1) but fake values: the spike tests transport only.
            var payload = new StringBuilder("{\"schemaVersion\":1,\"attempts\":[");
            for (var i = 1; i <= AttemptsPerSession; i++)
            {
                if (i > 1) payload.Append(',');
                var falseStart = i == 2;
                payload.Append("{\"index\":").Append(i)
                    .Append(",\"outcome\":\"").Append(falseStart ? "false_start" : "valid").Append('"')
                    .Append(",\"reactionMs\":").Append(falseStart ? "null" : (200 + i * 10).ToString(CultureInfo.InvariantCulture))
                    .Append(",\"delayMs\":").Append(1000 + i * 500)
                    .Append('}');
            }
            payload.Append("]}");
            _sink.Emit("sessionCompleted", payload.ToString());
        }

        private string FrameStats()
        {
            if (_frameDeltasMs.Count < 2) return "null";
            var sorted = new List<float>(_frameDeltasMs);
            sorted.RemoveAt(0); // first frame includes startup
            sorted.Sort();
            float sum = 0f;
            foreach (var d in sorted) sum += d;
            float P(double q) => sorted[(int)System.Math.Min(sorted.Count - 1, System.Math.Floor(q * sorted.Count))];
            return "{\"n\":" + sorted.Count +
                   ",\"meanMs\":" + Num(sum / sorted.Count) +
                   ",\"p50Ms\":" + Num(P(0.5)) +
                   ",\"p95Ms\":" + Num(P(0.95)) +
                   ",\"maxMs\":" + Num(sorted[sorted.Count - 1]) + "}";
        }

        private static string Num(double value) =>
            double.IsNaN(value) || double.IsInfinity(value)
                ? "null"
                : value.ToString("0.###", CultureInfo.InvariantCulture);

        private void SetColor(Color color)
        {
            if (_camera != null) _camera.backgroundColor = color;
        }

        private void OnGUI()
        {
            var text = _completed
                ? "Session complete (fake). Waiting for StartNewSession from React."
                : $"Reflex Lab spike: click, tap or press Space (attempt {CurrentAttempt}/{AttemptsPerSession})";
            GUI.Label(new Rect(16, 16, 900, 40), text);
        }
    }
}
