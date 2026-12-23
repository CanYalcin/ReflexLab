import { usePageTitle } from '../shell/pageTitle'

/** Describes what the app really stores: update it together with the data model, cookies or hosts. */
export function PrivacyPage() {
  usePageTitle('Privacy')
  return (
    <section className="privacy-page">
      <h1>Privacy</h1>
      <p className="page-subtitle">Last updated: 23 December 2026</p>
      <p>
        ReflexTest is a personal, non-commercial project by Muhammed Can Yalçın, who is responsible for the
        data described here. It has no ads, no analytics and no tracking, and your data is never sold.
      </p>

      <h2>Playing without an account</h2>
      <p>Your results stay in your browser. Nothing is saved on the server unless you log in.</p>

      <h2>What an account stores</h2>
      <ul>
        <li>Your email address, used only to log you in. No emails are sent to it.</li>
        <li>A hash of your password (Argon2), never the password itself.</li>
        <li>The date you registered.</li>
        <li>Your saved sessions: the date, and the outcome, reaction time and delay of each attempt.</li>
      </ul>
      <p>This data is needed to provide the account and is kept until you ask for it to be deleted.</p>

      <h2>In your browser</h2>
      <ul>
        <li>A login cookie that expires after 24 hours or when you log out.</li>
        <li>Your theme choice, if you change it.</li>
        <li>A result that is not saved yet, until it is saved or discarded or the tab is closed.</li>
      </ul>

      <h2>Where the data is processed</h2>
      <p>
        Cloudflare delivers the site, Render runs the API, and Neon hosts the database. The API and the
        database are in Frankfurt, Germany. These providers process technical data such as your IP address to
        deliver and protect the service. The app also keeps the IP address of login and registration attempts
        in memory for a short time, to limit abuse.
      </p>

      <h2>Your choices</h2>
      <p>
        You can ask to see, correct or delete your data at any time. Send the request from the email address of
        your account, using the <a href="https://canyalcin.work/#contact">contact details on canyalcin.work</a>.
        Deleting an account also deletes its saved sessions.
      </p>
    </section>
  )
}
