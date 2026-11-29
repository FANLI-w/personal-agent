import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const filename = new URL(
  "../src/research/useOwnAssistantConversation.ts",
  import.meta.url,
);
const { outputText } = ts.transpileModule(await readFile(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function fixture() {
  const conversation = {
    conversationID: "assistant-im-a",
    userID: "assistant-a",
    conversationType: 1,
  };
  const mapping = {
    kind: "personal",
    transportStatus: "ready",
    researchConversationId: "assistant-chat-a",
    imConversationID: conversation.conversationID,
    peerUserID: conversation.userID,
  };
  const research = {
    generation: 1,
    actor: { member: { id: "member-a" } },
    sessionActorId: "member-a",
    session: { status: "available", user: { userID: "im-a" }, coordinator: mapping },
    mappings: [mapping],
  };
  const user = {
    selfInfo: { userID: "im-a" },
    isLogining: false,
    connectState: "success",
    syncState: "success",
  };
  const authority = {
    id: mapping.researchConversationId,
    kind: "personal",
    ownerMemberId: "member-a",
  };
  const history = { currentConversation: undefined };
  const drafts = new Map();
  const navigations = [];
  const requests = [];
  let authorize = async () => authority;
  const imports = {
    "@openim/wasm-client-sdk": { SessionType: { Single: 1 } },
    react: { useRef: (current) => ({ current }) },
    "react-router-dom": { useNavigate: () => (path) => navigations.push(path) },
    "@/components/CKEditor/utils": {
      getCleanText: (html) => html.replace(/<[^>]*>/g, ""),
    },
    "@/store": {
      useConversationStore: {
        getState: () => ({
          ...history,
          updateCurrentConversation: async (value, _refresh, isCurrent) => {
            if (isCurrent()) history.currentConversation = value;
          },
        }),
      },
      useUserStore: { getState: () => user },
    },
    "@/utils/common": { feedbackToast() {} },
    "./api": {
      researchApi: async (route, { params }) => {
        requests.push([route, params.id]);
        return { data: await authorize() };
      },
    },
    "./bridge": { ensureResearchConversation: async () => conversation },
    "./chat-outbox": {
      chatDrafts: drafts,
      saveChatDraft: (id, html) => drafts.set(id, html),
    },
    "./store": { useResearchStore: { getState: () => research } },
    "./usePersonalOperation": {
      usePersonalOperation: () => ({
        actorId: "member-a",
        capture: () => ({ isCurrent: () => research.generation === 1 }),
      }),
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    exports: module.exports,
    require: (name) => {
      if (!Object.hasOwn(imports, name)) throw new Error(`Unmocked import ${name}`);
      return imports[name];
    },
  });
  return {
    open: module.exports.useOwnAssistantConversation(),
    drafts,
    navigations,
    requests,
    conversation,
    research,
    authority,
    delayAuthority: (callback) => {
      authorize = callback;
    },
  };
}

test("an object hint is editable with the handoff draft in the authenticated private chat", async () => {
  const { open, drafts, requests, navigations, conversation } = fixture();
  drafts.set(conversation.conversationID, "<p>原来的草稿</p>");
  assert.equal(await open("这个能用吗？", "当前查看 · 资料 · A < B.pdf"), true);
  assert.equal(
    drafts.get(conversation.conversationID),
    "<p>原来的草稿</p><p>这个能用吗？<br><br>当前查看 · 资料 · A &lt; B.pdf</p>",
  );
  assert.deepEqual(navigations, ["/chat/assistant-im-a"]);
  assert.deepEqual(requests, [["chatConversation", "assistant-chat-a"]]);
});

test("the same chat opens without creating a draft from context alone", async () => {
  const { open, drafts, navigations } = fixture();
  assert.equal(await open("", "当前查看 · 资料 · synthetic.pdf"), true);
  assert.equal(drafts.size, 0);
  assert.deepEqual(navigations, ["/chat/assistant-im-a"]);
});

test("account change during authorization prevents the old draft and hint from following", async () => {
  const { open, drafts, navigations, delayAuthority, authority, research } = fixture();
  let finish;
  delayAuthority(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const opening = open("A 的草稿", "当前查看 · A 的论文");
  research.generation++;
  finish(authority);
  assert.equal(await opening, false);
  assert.equal(drafts.size, 0);
  assert.deepEqual(navigations, []);
});
