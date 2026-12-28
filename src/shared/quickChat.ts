export interface QuickChatItem {
  key: string; // e.g. "greet.hello"
  label: string;
  category: "Greet" | "Help" | "Attack" | "Warnings";
}

export const QUICK_CHAT_ITEMS: readonly QuickChatItem[] = [
  { key: "greet.hello", label: "Hello!", category: "Greet" },
  { key: "greet.good_luck", label: "Good luck!", category: "Greet" },
  { key: "greet.have_fun", label: "Have fun!", category: "Greet" },
  { key: "greet.gg", label: "GG!", category: "Greet" },
  { key: "greet.thanks", label: "Thanks!", category: "Greet" },
  { key: "greet.oops", label: "Oops!", category: "Greet" },
  { key: "greet.trust_me", label: "Trust me", category: "Greet" },
  { key: "greet.why_attack", label: "Why attack?", category: "Greet" },
  { key: "help.troops", label: "Need troops!", category: "Help" },
  { key: "help.gold", label: "Need gold!", category: "Help" },
  { key: "help.no_attack", label: "Please don't attack", category: "Help" },
  { key: "help.alliance", label: "Want an alliance?", category: "Help" },
  { key: "help.renew_alliance", label: "Renew alliance?", category: "Help" },
  { key: "help.trade_partners", label: "Trade partners?", category: "Help" },
  { key: "attack.build_warships", label: "Build warships!", category: "Attack" },
  { key: "attack.build_sams", label: "Build SAMs!", category: "Attack" },
  { key: "attack.crown", label: "Go for the crown!", category: "Attack" },
  { key: "attack.spend_gold", label: "Spend your gold!", category: "Attack" },
  { key: "defend.build_posts", label: "Build Defense Posts!", category: "Warnings" },
  { key: "warnings.stalemate", label: "Stalemate!", category: "Warnings" },
  { key: "warnings.nuke_threat", label: "Nuke threat!", category: "Warnings" },
  { key: "warnings.stop_war", label: "Stop the war!", category: "Warnings" },
  { key: "warnings.stop_trading_enemies", label: "Stop trading with enemies!", category: "Warnings" },
];

const LABEL_BY_KEY = new Map<string, string>(
  QUICK_CHAT_ITEMS.map((item) => [item.key, item.label]),
);

export function formatQuickChatKey(fullKey: string): string {
  const known = LABEL_BY_KEY.get(fullKey);
  if (known) return known;
  const tail = fullKey.includes(".") ? fullKey.split(".").pop()! : fullKey;
  return tail.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
