import { Alert, Button, Input } from "antd";
import { useRef, useState } from "react";
import type { Contact } from "@research-agent-platform/contracts";
import type { OverlayVisibleHandle } from "@/hooks/useOverlayVisible";

import { ResearchUserCard } from "./ResearchUserCard";
import OIMAvatar from "./ResearchAvatar";
import { researchApi } from "./api";
import { useResearchStore } from "./store";
import { usePersonalOperation } from "./usePersonalOperation";

export function PersonalAssistantProfile({
  contact,
  onChanged,
}: {
  contact: Contact;
  onChanged: () => Promise<void>;
}) {
  const operation = usePersonalOperation(true, `assistant-profile:${contact.id}`);
  const card = useRef<OverlayVisibleHandle>(null);
  const pending = useRef(false);
  const [draft, setDraft] = useState<{ name: string; base: Contact }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const canEdit = contact.allowedActions.includes("edit_profile");
  const name = draft?.name ?? contact.displayName;
  const dirty = !!draft && name.trim() !== draft.base.displayName;

  const save = async () => {
    if (!draft || !name.trim() || !dirty || !canEdit || pending.current) return;
    const { isCurrent } = operation.capture();
    if (!isCurrent()) return;
    pending.current = true;
    setBusy(true);
    setFailure("");
    setNotice("");
    const { introduction, capabilityDescription, personality, version } =
      draft.base.profile;
    try {
      await researchApi("updateContactProfile", {
        params: { id: contact.id },
        body: {
          displayName: name.trim(),
          introduction,
          capabilityDescription,
          personality,
          expectedVersion: version,
        },
      });
      if (!isCurrent()) return;
      setDraft(undefined);
      setNotice("助理名称已保存。");
      await Promise.all([onChanged(), useResearchStore.getState().refresh()]);
    } catch (error) {
      if (isCurrent()) {
        setFailure(error instanceof Error ? error.message : "资料未保存，请重试。");
        await onChanged();
      }
    } finally {
      pending.current = false;
      if (isCurrent()) setBusy(false);
    }
  };

  return (
    <>
      <form
        className="assistant-settings-profile assistant-settings-list assistant-settings-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="assistant-settings-identity">
          <OIMAvatar contact={contact} text={contact.displayName} size={52} />
          <div>
            <strong>{contact.displayName}</strong>
            {contact.profile.introduction && <p>{contact.profile.introduction}</p>}
          </div>
        </div>
        {failure && <Alert type="error" message={failure} />}
        {notice && (
          <p role="status" className="my-saved-notice">
            {notice}
          </p>
        )}
        <label>
          助理名称
          <Input
            value={name}
            disabled={busy || !canEdit}
            maxLength={200}
            onChange={(event) => {
              setNotice("");
              setDraft({ name: event.target.value, base: draft?.base ?? contact });
            }}
          />
        </label>
        <footer>
          <Button disabled={busy || dirty} onClick={() => card.current?.openOverlay()}>
            查看助理名片
          </Button>
          {canEdit && (
            <>
              {dirty && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setDraft(undefined);
                    setFailure("");
                  }}
                >
                  取消修改
                </Button>
              )}
              <Button
                type="primary"
                htmlType="submit"
                loading={busy}
                disabled={!dirty || !name.trim()}
              >
                保存资料
              </Button>
            </>
          )}
        </footer>
      </form>
      <ResearchUserCard
        contactId={contact.id}
        ref={card}
        onClose={() => void onChanged()}
      />
    </>
  );
}
