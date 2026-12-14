import { chatImageFilename, chatImageFormat } from "../../electron/utils/chatImageFormat";
import { imagePasteLimits } from "@/types/imageClipboard";
import { firstPartyFile, sameOriginObjectFile } from "./firstPartyFile";

export type ChatImageSource =
  | { file: File }
  | { url: string; expectedBytes: number; filename: string };

async function readOriginal(
  source: Exclude<ChatImageSource, { file: File }>,
  isCurrent: () => boolean,
) {
  const sourceUrl = source.url.trim();
  if (!sourceUrl)
    throw new Error("这条消息没有可取回的原图，请对方重新发送图片。");
  const request = {
    sourceUrl,
    filename: source.filename,
    expectedBytes: source.expectedBytes,
    mediaType: "application/octet-stream",
    isCurrent,
  };
  const unavailable = "原图暂时无法取回，请重试。如果图片已失效，请对方重新发送。";
  if (/^blob:/i.test(sourceUrl)) {
    return sameOriginObjectFile(request).catch(() => {
      throw new Error("本机原图已不可用，请对方重新发送图片。");
    });
  }
  const readDesktopOriginal = globalThis.window?.electronAPI?.readChatImageOriginal;
  if (readDesktopOriginal) {
    const result = await readDesktopOriginal(sourceUrl, source.expectedBytes).catch(() => {
      throw new Error(unavailable);
    });
    if ("error" in result) throw new Error(result.error);
    return new File([result.bytes], source.filename);
  }
  return firstPartyFile(request).catch(() => { throw new Error(unavailable); });
}

/** Only the original is accepted for saving, copying or recognizing. */
export async function readChatImage(source: ChatImageSource, isCurrent: () => boolean) {
  if (!isCurrent()) throw new Error("当前会话已变化，请重新操作。");
  if (!("file" in source) && source.expectedBytes > imagePasteLimits.bytes)
    throw new Error("原图超过 10 MB，无法处理。");
  const file = "file" in source ? source.file : await readOriginal(source, isCurrent);
  if (!isCurrent()) throw new Error("当前会话已变化，请重新操作。");
  if (!file.size || file.size > imagePasteLimits.bytes)
    throw new Error("每张图片不能超过 10 MB，且不能是空文件。");
  if (!("file" in source) && source.expectedBytes > 0 && file.size !== source.expectedBytes)
    throw new Error("取回的图片大小与原图不一致，请对方重新发送。");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isCurrent()) throw new Error("当前会话已变化，请重新操作。");
  const format = chatImageFormat(bytes);
  return new File([bytes], chatImageFilename(file.name, format.extension), {
    type: format.type,
  });
}

/** Windows clipboard and OCR receive decoded PNG pixels, including GIF/WebP/BMP. */
export async function chatImagePng(file: File) {
  const image = await createImageBitmap(file);
  try {
    if (
      !image.width ||
      !image.height ||
      image.width * image.height > 30000000 ||
      image.width > 40000 ||
      image.height > 40000
    )
      throw new Error("图片尺寸过大，请裁剪或分批处理。");
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法复制图片，请先另存为。");
    context.drawImage(image, 0, 0);
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error("图片转换失败，请先另存为。")),
        "image/png",
      ),
    );
    if (png.size > imagePasteLimits.bytes)
      throw new Error("转换后的图片超过 10 MB，请先另存为或裁剪。");
    return png;
  } finally {
    image.close();
  }
}
