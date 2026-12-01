using System;
using System.Collections.Generic;
using ReflexLab.Core;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.Rendering;

namespace ReflexLab.Runtime
{
    /// <summary>
    /// Thin MonoBehaviour around <see cref="ReactionTest"/>: feeds it input timestamps and frame time,
    /// renders it, and maps hiding/focus loss onto its pause reasons. All game rules live in Core.
    /// </summary>
    public sealed class GameController : MonoBehaviour
    {
        private const int HiddenFrameRate = 1;

        private ReactionTest _test;
        private GameView _view;
        private InputAction _press;
        private bool _hidden;
        private int _frameRateBeforeHide;
        private int _vSyncBeforeHide;
        private GamePhase _loggedPhase;

        /// <summary>Raised after the fifth attempt's feedback, with all results.</summary>
        public event Action<IReadOnlyList<AttemptResult>> SessionCompleted;

        private void Awake()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            // Unity only takes keystrokes while its canvas has focus; React inputs keep working.
            WebGLInput.captureAllKeyboardInput = false;
#endif
            _test = new ReactionTest(new UnityClock(), new SystemRandomSource());
            _test.SessionCompleted += results => SessionCompleted?.Invoke(results);
            _test.AttemptDiscarded += n => DevLog($"attempt {n} discarded (paused)");
            _test.AttemptRestarted += n => DevLog($"attempt {n} restarted");
            _view = new GameView(transform, Camera.main);
            _loggedPhase = _test.Phase;
        }

        private void OnEnable()
        {
            _press = new InputAction("Press", InputActionType.Button);
            _press.AddBinding("<Pointer>/press"); // mouse button and touch
            _press.AddBinding("<Keyboard>/space");
            _press.performed += OnPress;
            if (!_hidden) _press.Enable();
        }

        private void OnDisable()
        {
            _press.performed -= OnPress;
            _press.Disable();
            _press.Dispose();
        }

        private void Update()
        {
            _test.Tick();
            _view.Render(_test);
            if (_test.Phase != _loggedPhase)
            {
                _loggedPhase = _test.Phase;
                var last = _test.LastResult;
                DevLog(_loggedPhase == GamePhase.Feedback && last.HasValue
                    ? $"phase Feedback attempt {last.Value.Index}: {SessionResultSerializer.OutcomeName(last.Value.Outcome)} {last.Value.ReactionMs?.ToString() ?? "-"} ms"
                    : $"phase {_loggedPhase} attempt {_test.AttemptNumber}");
            }
        }

        /// <summary>False while Unity's startup splash screen still covers the game.</summary>
        public bool IsAcceptingInput => SplashScreen.isFinished;

        private void OnPress(InputAction.CallbackContext context)
        {
            // A press under the splash screen would start (or false-start) an attempt the player
            // cannot see.
            if (!IsAcceptingInput) return;

            // context.time is on the Input System clock; convert it to the realtime clock used for the
            // signal timestamp (the offset was measured as 0 on WebGL in M1, but is not assumed).
            var inputTime = context.time + (Time.realtimeSinceStartupAsDouble - InputState.currentTime);
            _test.Press(inputTime);
        }

        private void OnApplicationFocus(bool hasFocus)
        {
            if (hasFocus) _test.Resume(PauseReason.FocusLost);
            else _test.Pause(PauseReason.FocusLost);
        }

        public void StartNewSession()
        {
            _test.StartNewSession();
            DevLog("StartNewSession");
        }

        /// <summary>The host page hid or showed the game (React: PauseGame / ResumeGame).</summary>
        public void SetHidden(bool hidden)
        {
            if (hidden == _hidden) return;
            _hidden = hidden;
            if (hidden)
            {
                _press.Disable();
                _test.Pause(PauseReason.Hidden);
                // Stop spending frames while hidden. targetFrameRate is ignored while vSync is on.
                _frameRateBeforeHide = Application.targetFrameRate;
                _vSyncBeforeHide = QualitySettings.vSyncCount;
                QualitySettings.vSyncCount = 0;
                Application.targetFrameRate = HiddenFrameRate;
                DevLog("PauseGame");
            }
            else
            {
                QualitySettings.vSyncCount = _vSyncBeforeHide;
                Application.targetFrameRate = _frameRateBeforeHide;
                _test.Resume(PauseReason.Hidden);
                _press.Enable();
                DevLog("ResumeGame");
            }
        }

        // State-transition logging for development builds only (used by the end-to-end checks).
        private static void DevLog(string message)
        {
            if (Debug.isDebugBuild) Debug.Log($"[ReflexLab] {message}");
        }
    }
}
