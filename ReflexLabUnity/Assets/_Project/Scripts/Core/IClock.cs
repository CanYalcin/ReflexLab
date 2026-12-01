namespace ReflexLab.Core
{
    /// <summary>
    /// Time source for the game, in seconds. Must share its timebase with the input timestamps passed
    /// to <see cref="ReactionTest.Press"/> (in Unity: Time.realtimeSinceStartupAsDouble).
    /// </summary>
    public interface IClock
    {
        double Now { get; }
    }
}
