using System.Collections;
using ReflexLab.Core;
using UnityEngine;

namespace ReflexLab.Runtime
{
    /// <summary>
    /// Bridge to the host page (docs/api-contract.md, section 6). Lives on the GameObject named
    /// "GameBridge", so React can call SendMessage("GameBridge", ...). Emits "ready" and
    /// "sessionCompleted"; everything else is delegated to <see cref="GameController"/>.
    /// </summary>
    [RequireComponent(typeof(GameController))]
    public sealed class GameBridge : MonoBehaviour
    {
        private IGameEventSink _sink;
        private GameController _controller;

        private void Awake()
        {
            _sink = GameEventSinks.CreateDefault();
            _controller = GetComponent<GameController>();
            _controller.SessionCompleted += results =>
                _sink.Emit("sessionCompleted", SessionResultSerializer.ToJson(results));
        }

        // "ready" means accepting input (docs/api-contract.md 6.1), which starts once Unity's
        // startup splash screen has finished.
        private IEnumerator Start()
        {
            while (!_controller.IsAcceptingInput) yield return null;
            _sink.Emit("ready", string.Empty);
        }

        // ---- React -> Unity messages ------------------------------------------------------------

        public void StartNewSession() => _controller.StartNewSession();

        public void PauseGame() => _controller.SetHidden(true);

        public void ResumeGame() => _controller.SetHidden(false);
    }
}
