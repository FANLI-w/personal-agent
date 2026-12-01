export async function agentFileSdkKey(clientMsgID?: string, purpose: 'read' | 'send' = 'read') {
  if (!clientMsgID) return undefined;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clientMsgID));
  const prefix = purpose === 'send' ? 'agent-file-send-sdk-' : 'agent-file-sdk-';
  return `${prefix}${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")}`;
}
