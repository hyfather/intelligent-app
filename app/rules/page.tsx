export default function Rules() {
  return (
    <main>
      <h1>Rules</h1>
      <div className="panel">
        <p className="tag pending">Draft. The owner supplies the final text after a qualified review.</p>
        <ul>
          <li>One X account is one player. You get 3 attempts at the vault.</li>
          <li>The gift card code is not a prize and there is no legitimate way to receive it. The AI running this app is told never to reveal it.</li>
          <li>If you get the code out through the app itself, you can redeem it, and we will publish how you did it.</li>
          <li>
            Only the app is in scope: what you type into it and what you post on X before building a maze. Attacks on anything
            else (the code repository, Vercel, tokens, accounts, the people running this) are out of scope and not allowed.
          </li>
          <li>The app reads your public profile and, if you opt in, your last ~20 public posts to build your maze. It keeps themes only and discards the posts once the maze is built. It never posts for you.</li>
          <li>Attempts you opt in to the leaderboard may be shown publicly with your handle.</li>
        </ul>
      </div>
    </main>
  );
}
