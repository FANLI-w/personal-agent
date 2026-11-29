import { SessionType } from "@openim/wasm-client-sdk";
import type { ResponseFor } from "@research-agent-platform/contracts";
import { useRef } from "react";
import { useNavigate } from "react-router-dom";

import { getCleanText } from "@/components/CKEditor/utils";
import { useConversationStore, useUserStore } from "@/store";
import { feedbackToast } from "@/utils/common";
import { researchApi } from "./api";
import { ensureResearchConversation } from "./bridge";
import { chatDrafts, saveChatDraft } from "./chat-outbox";
import { useResearchStore } from "./store";
import { usePersonalOperation } from "./usePersonalOperation";

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type CoordinatorMapping = ResponseFor<"imSession">["data"]["coordinator"];

function samePersonalMapping(left: CoordinatorMapping, right: CoordinatorMapping) {
  return (
    left?.kind === "personal" &&
    right?.kind === "personal" &&
    left.researchConversationId === right.researchConversationId &&
    left.imConversationID === right.imConversationID &&
    !!left.peerUserID &&
    left.peerUserID === right.peerUserID
  );
}

/** Capture the account's own coordinator independently of the active chat pane. */
export function captureOwnAssistantConversation() {
  const research = useResearchStore.getState();
  const imUserId = useUserStore.getState().selfInfo.userID;
  const actorId = research.actor?.member.id;
  const coordinator = research.session?.coordinator;
  const mapping =
    research.mappings.find((item) => samePersonalMapping(coordinator ?? null, item)) ??
    coordinator;
  if (!actorId || mapping?.kind !== "personal" || !mapping.peerUserID)
    throw new Error("个人助理会话暂不可用，请等待聊天连接后重试。");
  const isCurrent = () => {
    const state = useResearchStore.getState();
    const user = useUserStore.getState();
    return (
      state.generation === research.generation &&
      state.actor?.member.id === actorId &&
      state.sessionActorId === actorId &&
      state.session?.status === "available" &&
      state.session.user?.userID === imUserId &&
      !!imUserId &&
      user.selfInfo.userID === imUserId &&
      samePersonalMapping(state.session.coordinator, mapping) &&
      !user.isLogining
    );
  };
  if (!isCurrent()) throw new Error("个人助理会话暂不可用，请等待聊天连接后重试。");
  const read = async (signal?: AbortSignal) => {
    if (!isCurrent()) throw new Error("登录账号已变化，请返回个人助理后重试。");
    const { data } = await researchApi("chatConversation", {
      params: { id: mapping.researchConversationId },
      signal,
    });
    if (
      !isCurrent() ||
      data.id !== mapping.researchConversationId ||
      data.kind !== "personal" ||
      data.ownerMemberId !== actorId
    )
      throw new Error("个人助理会话已变化，请重新打开。");
    return data;
  };
  return { mapping, generation: research.generation, isCurrent, read };
}

/** Open the pinned personal conversation for this login and stage editable text. */
export function useOwnAssistantConversation() {
  const navigate = useNavigate();
  const operation = usePersonalOperation(true, "own-assistant-conversation");
  const opening = useRef(false);

  return async (draft?: string, draftHint?: string): Promise<boolean> => {
    if (opening.current) return false;
    const { isCurrent } = operation.capture();
    const actorId = operation.actorId;
    const transportReady = () => {
      const user = useUserStore.getState();
      return user.connectState === "success" && user.syncState === "success";
    };

    opening.current = true;
    try {
      const target = captureOwnAssistantConversation();
      const { mapping } = target;
      const currentSession = () => target.isCurrent() && transportReady();
      const canCommit = () => isCurrent() && currentSession();
      if (!canCommit()) throw new Error("个人助理会话暂不可用，请等待聊天连接后重试。");

      const [, conversation] = await Promise.all([
        target.read(),
        ensureResearchConversation(mapping),
      ]);
      if (!canCommit()) return false;
      if (
        !useResearchStore
          .getState()
          .mappings.some(
            (item) =>
              samePersonalMapping(item, mapping) && item.transportStatus === "ready",
          )
      ) {
        await useResearchStore.getState().refresh();
        if (!canCommit()) return false;
      }
      if (
        conversation.conversationID !== mapping.imConversationID ||
        conversation.userID !== mapping.peerUserID ||
        conversation.conversationType !== SessionType.Single
      )
        throw new Error("个人助理会话已变化，请重新打开。");

      const text = draft?.trim();
      const existingDraft = text
        ? chatDrafts.get(conversation.conversationID) || ""
        : "";
      const draftLength = text ? getCleanText(existingDraft).length + text.length : 0;
      if (draftLength > 7998)
        throw new Error("个人助理聊天已有较长草稿，请先处理后再带入这段内容。");

      // Single-conversation selection commits synchronously. Route and draft
      // are updated together so the newly mounted composer sees the saved text.
      const store = useConversationStore.getState();
      const selection = store.updateCurrentConversation(
        { ...conversation },
        false,
        canCommit,
      );
      if (
        !currentSession() ||
        useConversationStore.getState().currentConversation?.conversationID !==
          conversation.conversationID
      ) {
        await selection;
        return false;
      }
      if (text) {
        const hint = draftHint?.trim();
        const staged =
          hint && draftLength + hint.length + 2 <= 7998 ? `${text}\n\n${hint}` : text;
        const paragraph = `<p>${escapeText(staged).replace(/\r\n?|\n/g, "<br>")}</p>`;
        saveChatDraft(conversation.conversationID, existingDraft + paragraph);
      }
      navigate(`/chat/${conversation.conversationID}`);
      await selection;
      return true;
    } catch (error) {
      if (isCurrent() || !actorId) feedbackToast({ error });
      return false;
    } finally {
      opening.current = false;
    }
  };
}
