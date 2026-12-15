/** Shared conflict resolution for server and local task consumers. Candidates
 * cannot override a saved preference; revocations remain authoritative. */
export function preferenceTopicKey(topic: string) {
  const normalized = topic
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
  switch (normalized) {
    case "回答方式":
    case "回复风格":
    case "回答风格":
      return "回复方式";
    case "名字":
      return "称呼";
    default:
      return normalized;
  }
}

export function effectivePersonalPreferences<
  T extends { topic: string; status: string; updatedAt: string }
>(legacy: T[], assistant: T[]) {
  const effective = new Map<string, T>();
  // Equal timestamps retain the legacy authority, matching persisted server context.
  for (const value of [...assistant, ...legacy]) {
    if (value.status === "candidate") continue;
    const topic = preferenceTopicKey(value.topic),
      previous = effective.get(topic);
    if (!previous || value.updatedAt >= previous.updatedAt)
      effective.set(topic, value);
  }
  return [...effective.values()];
}
