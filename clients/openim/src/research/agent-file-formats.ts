import { agentWordMediaType } from "@research-agent-platform/contracts";

const mediaTypes = {
  pdf: "application/pdf",
  docx: agentWordMediaType,
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  html: "text/html",
  htm: "text/html",
} as const;

export function agentFileMediaType(filename: string) {
  const extension = /\.([^.]+)$/.exec(filename)?.[1]?.toLowerCase();
  if (extension && Object.hasOwn(mediaTypes, extension))
    return mediaTypes[extension as keyof typeof mediaTypes];
}
