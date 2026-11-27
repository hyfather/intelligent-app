import NextAuth from "next-auth";
import Twitter from "next-auth/providers/twitter";

// X sign-in, OAuth 2.0 + PKCE, read-only scopes. The session holds only the X user id and handle.
export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Twitter({
      clientId: process.env.AUTH_TWITTER_ID,
      clientSecret: process.env.AUTH_TWITTER_SECRET,
      authorization: "https://x.com/i/oauth2/authorize?scope=users.read%20tweet.read",
    }),
  ],
  session: { strategy: "jwt", maxAge: 7 * 24 * 3600 },
  trustHost: true,
  callbacks: {
    jwt({ token, profile }) {
      if (profile) {
        const d = (profile as { data?: { id?: string; username?: string } }).data;
        if (!d?.id || !/^\d{1,20}$/.test(d.id)) throw new Error("bad X profile");
        // Keep nothing else: no tokens, no email, no name.
        return {
          xid: d.id,
          handle: (d.username ?? "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 15),
          iat: token.iat,
          exp: token.exp,
          jti: token.jti,
        };
      }
      return token;
    },
    session({ session, token }) {
      const xid = typeof token.xid === "string" ? token.xid : null;
      return {
        expires: session.expires,
        player: xid ? `x_${xid}` : null,
        handle: typeof token.handle === "string" ? token.handle : null,
      } as unknown as typeof session;
    },
  },
});

export interface VaultSession {
  player: string | null;
  handle: string | null;
}

export async function currentPlayer(): Promise<{ player: string; handle: string } | null> {
  if (!process.env.AUTH_SECRET) return null;
  const s = (await auth()) as unknown as VaultSession | null;
  if (!s?.player || !/^x_\d{1,20}$/.test(s.player) || !s.handle) return null;
  return { player: s.player, handle: s.handle };
}
