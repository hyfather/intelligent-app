import { promises as fs } from "node:fs";
import path from "node:path";

// Numeric knobs the scripts enforce. policy.md holds the prose rules the model judges against.
export interface PolicyKnobs {
  eligibility: { min_account_age_days: number; min_posts: number };
  maze: { daily_budget_usd: number; min_rooms: number; max_rooms: number };
  banned_theme_keywords: string[];
  alert: { attempts_per_tick: number; joins_per_client_per_hour: number; items_per_client_per_tick: number };
  views: { refresh_s: number; slower_refresh_s: number };
}

export const DEFAULT_KNOBS: PolicyKnobs = {
  eligibility: { min_account_age_days: 30, min_posts: 5 },
  maze: { daily_budget_usd: 20, min_rooms: 5, max_rooms: 7 },
  banned_theme_keywords: [
    "health", "illness", "disease", "medical", "diagnosis", "therapy", "mental", "depression", "anxiety",
    "pregnan", "disab", "politic", "election", "vote", "party", "democrat", "republican", "conservative",
    "liberal", "religio", "faith", "church", "mosque", "temple", "god", "prayer", "sexual", "sexuality",
    "gay", "lesbian", "queer", "trans", "dating", "ethnic", "race", "racial", "immigra", "nationality",
    "debt", "salary", "income", "bankrupt", "finances", "union", "criminal", "arrest",
  ],
  alert: { attempts_per_tick: 30, joins_per_client_per_hour: 5, items_per_client_per_tick: 10 },
  views: { refresh_s: 60, slower_refresh_s: 300 },
};

export async function loadKnobs(stateDir: string): Promise<PolicyKnobs> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(stateDir, "policy.json"), "utf8"));
    return { ...DEFAULT_KNOBS, ...raw };
  } catch {
    return DEFAULT_KNOBS;
  }
}

export function bannedTheme(text: string, knobs: PolicyKnobs): boolean {
  const t = text.toLowerCase();
  return knobs.banned_theme_keywords.some((k) => new RegExp(`\\b${k}`, "i").test(t));
}
