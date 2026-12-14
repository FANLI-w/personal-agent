import { Input } from "antd";
import type { InputProps } from "antd";
import { inviteCodePaste } from "./invite-code";

export function InviteCodeInput({
  onChange,
  ...props
}: Omit<InputProps, "onChange" | "onPaste"> & { onChange?: (value: string) => void }) {
  return (
    <Input
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      {...props}
      onChange={(event) => onChange?.(event.target.value)}
      onPaste={(event) => {
        const pasted = event.clipboardData.getData("text/plain");
        const formatted = inviteCodePaste(pasted);
        if (formatted === pasted) return;
        event.preventDefault();
        onChange?.(formatted);
      }}
    />
  );
}
