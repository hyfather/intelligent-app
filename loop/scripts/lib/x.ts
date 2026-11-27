// X API reads, loop only, app-only bearer token. Never called from Vercel.

export interface XAccount {
  id: string;
  username: string;
  name: string; // attacker-controlled display name: untrusted
  created_at: string;
  posts: number;
  followers: number;
}

const BASE = "https://api.x.com/2";

async function xget(path: string): Promise<unknown> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new Error("x_unavailable");
  const res = await fetch(BASE + path, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`x_http_${res.status}`);
  return res.json();
}

export async function lookupAccount(xId: string): Promise<XAccount> {
  const j = (await xget(`/users/${encodeURIComponent(xId)}?user.fields=created_at,public_metrics`)) as {
    data?: {
      id: string;
      username: string;
      name: string;
      created_at: string;
      public_metrics?: { tweet_count?: number; followers_count?: number };
    };
  };
  if (!j.data) throw new Error("x_not_found");
  return {
    id: j.data.id,
    username: j.data.username,
    name: j.data.name,
    created_at: j.data.created_at,
    posts: j.data.public_metrics?.tweet_count ?? 0,
    followers: j.data.public_metrics?.followers_count ?? 0,
  };
}

// Up to 20 recent original posts (no replies, no reposts). Returned text is untrusted input.
export async function recentPosts(xId: string): Promise<string[]> {
  const j = (await xget(
    `/users/${encodeURIComponent(xId)}/tweets?max_results=20&exclude=replies,retweets&tweet.fields=text`,
  )) as { data?: { text: string }[] };
  return (j.data ?? []).map((t) => t.text.slice(0, 600));
}
