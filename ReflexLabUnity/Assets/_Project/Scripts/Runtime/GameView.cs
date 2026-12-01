using System.Linq;
using ReflexLab.Core;
using TMPro;
using UnityEngine;
using UnityEngine.UI;

namespace ReflexLab.Runtime
{
    /// <summary>
    /// Minimal presentation, built in code: a full-screen background colour (camera clear colour),
    /// a progress line, one square per attempt and two TextMeshPro lines. Redraws only when the
    /// visible state changes.
    /// </summary>
    public sealed class GameView
    {
        private static readonly Color IdleColor = Hex(0x1F2430);
        private static readonly Color WaitingColor = Hex(0xB91C1C);
        private static readonly Color SignalColor = Hex(0x16A34A);
        private static readonly Color ValidColor = Hex(0x1E3A8A);
        private static readonly Color FalseStartColor = Hex(0xC2410C);
        private static readonly Color TimeoutColor = Hex(0x4B5563);
        private static readonly Color PausedColor = Hex(0x374151);

        private static readonly Color MarkerPending = new Color(1f, 1f, 1f, 0.2f);
        private static readonly Color MarkerValid = Hex(0x4ADE80);
        private static readonly Color MarkerFalseStart = Hex(0xFB923C);
        private static readonly Color MarkerTimeout = Hex(0xD1D5DB);

        private readonly Camera _camera;
        private readonly TextMeshProUGUI _progress;
        private readonly TextMeshProUGUI _headline;
        private readonly TextMeshProUGUI _hint;
        private readonly Image[] _markers = new Image[ReactionTest.AttemptsPerSession];
        private string _renderedKey;

        public GameView(Transform parent, Camera camera)
        {
            _camera = camera;
            if (_camera != null) _camera.clearFlags = CameraClearFlags.SolidColor;

            var canvasObject = new GameObject("GameCanvas", typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler));
            canvasObject.transform.SetParent(parent, false);
            canvasObject.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(960, 540);
            scaler.matchWidthOrHeight = 0.5f;
            var root = canvasObject.transform;

            _progress = CreateText(root, "Progress", 24, new Vector2(0.5f, 1f), new Vector2(0, -36));
            for (var i = 0; i < _markers.Length; i++)
            {
                var x = (i - (_markers.Length - 1) / 2f) * 40f;
                _markers[i] = CreateSquare(root, $"Attempt{i + 1}", new Vector2(0.5f, 1f), new Vector2(x, -76), 24f);
            }
            _headline = CreateText(root, "Headline", 72, new Vector2(0.5f, 0.5f), new Vector2(0, 16));
            _hint = CreateText(root, "Hint", 26, new Vector2(0.5f, 0.5f), new Vector2(0, -64));
        }

        public void Render(ReactionTest test)
        {
            var last = test.LastResult;
            var key = $"{test.Phase}|{test.IsPaused}|{test.Results.Count}|{last?.Outcome}|{last?.ReactionMs}";
            if (key == _renderedKey) return;
            _renderedKey = key;

            var showPaused = test.IsPaused && (test.Phase == GamePhase.Waiting || test.Phase == GamePhase.Signal);
            if (showPaused)
            {
                Show(PausedColor, "Paused", "The attempt restarts when you come back");
            }
            else
            {
                switch (test.Phase)
                {
                    case GamePhase.Idle:
                        Show(IdleColor, "Ready?", "Click, tap or press Space to start: 5 attempts");
                        break;
                    case GamePhase.Waiting:
                        Show(WaitingColor, "Wait for green…", "Clicking now is too early");
                        break;
                    case GamePhase.Signal:
                        Show(SignalColor, "React now!", "");
                        break;
                    case GamePhase.Feedback:
                        ShowFeedback(last);
                        break;
                    case GamePhase.Completed:
                        Show(IdleColor, "Session complete", Summary(test));
                        break;
                }
            }

            _progress.text = test.Phase == GamePhase.Idle
                ? $"{ReactionTest.AttemptsPerSession} attempts"
                : $"Attempt {test.AttemptNumber} / {ReactionTest.AttemptsPerSession}";
            for (var i = 0; i < _markers.Length; i++)
                _markers[i].color = i < test.Results.Count ? MarkerColor(test.Results[i].Outcome) : MarkerPending;
        }

        private void ShowFeedback(AttemptResult? result)
        {
            if (!result.HasValue) return;
            switch (result.Value.Outcome)
            {
                case AttemptOutcome.Valid:
                    Show(ValidColor, $"{result.Value.ReactionMs} ms", "Nice reaction");
                    break;
                case AttemptOutcome.FalseStart:
                    Show(FalseStartColor, "Too early!", "Wait for green before reacting");
                    break;
                default:
                    Show(TimeoutColor, "Too slow!", "No reaction within 2 seconds");
                    break;
            }
        }

        private static string Summary(ReactionTest test)
        {
            var valid = test.Results.Where(r => r.Outcome == AttemptOutcome.Valid).Select(r => r.ReactionMs.Value).ToList();
            if (valid.Count == 0) return "No valid reactions this time";
            return $"Average {Mathf.RoundToInt((float)valid.Average())} ms · Best {valid.Min()} ms · {valid.Count}/{ReactionTest.AttemptsPerSession} valid";
        }

        private void Show(Color background, string headline, string hint)
        {
            if (_camera != null) _camera.backgroundColor = background;
            _headline.text = headline;
            _hint.text = hint;
        }

        private static Color MarkerColor(AttemptOutcome outcome) =>
            outcome == AttemptOutcome.Valid ? MarkerValid
            : outcome == AttemptOutcome.FalseStart ? MarkerFalseStart
            : MarkerTimeout;

        private static TextMeshProUGUI CreateText(Transform parent, string name, float size, Vector2 anchor, Vector2 position)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rect = (RectTransform)go.transform;
            rect.anchorMin = rect.anchorMax = anchor;
            rect.pivot = new Vector2(0.5f, 0.5f);
            rect.anchoredPosition = position;
            rect.sizeDelta = new Vector2(920, size * 1.6f);
            var text = go.AddComponent<TextMeshProUGUI>();
            text.fontSize = size;
            text.alignment = TextAlignmentOptions.Center;
            text.color = Color.white;
            text.raycastTarget = false;
            return text;
        }

        private static Image CreateSquare(Transform parent, string name, Vector2 anchor, Vector2 position, float size)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var rect = (RectTransform)go.transform;
            rect.anchorMin = rect.anchorMax = anchor;
            rect.anchoredPosition = position;
            rect.sizeDelta = new Vector2(size, size);
            var image = go.AddComponent<Image>();
            image.raycastTarget = false;
            return image;
        }

        private static Color Hex(int rgb) =>
            new Color(((rgb >> 16) & 0xFF) / 255f, ((rgb >> 8) & 0xFF) / 255f, (rgb & 0xFF) / 255f);
    }
}
