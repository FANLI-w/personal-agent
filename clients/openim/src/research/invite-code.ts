import { RegistrationCode } from "@research-agent-platform/contracts";

const inviteLabel = /^(?:DeepChat\s*)?(?:(?:课题组|实验室|团队)\s*)?(?:邀请码|invite\s+code|invitation\s+code)\s*[:：]\s*/iu;
const lineBreak = /[\r\n\u2028\u2029]+/u;

export function normalizeInviteCode(value: string): string {
  const original = value.trim();
  const visible = original.replace(/[\u200B-\u200D\u2060\uFEFF]/gu, "").trim();
  const code = visible.replace(inviteLabel, "");
  const lines = code.split(lineBreak).map((line) => line.trim());
  if (lines.length > 1 && (
    (code === visible && !code.startsWith("RAP-")) ||
    lines.slice(1).some((line) => /^RAP-/i.test(line))
  )) return original;

  const parsed = RegistrationCode.safeParse(lines.join(""));
  return parsed.success ? parsed.data : original;
}

export function inviteCodePaste(value: string): string {
  // A single-line input would silently join any remaining multiline content.
  return normalizeInviteCode(value).replace(/[\r\n\u2028\u2029]+/gu, " ");
}
