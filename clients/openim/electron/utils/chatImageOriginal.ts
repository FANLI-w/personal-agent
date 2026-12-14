import { net, session } from "electron";
import { imagePasteLimits } from "./imagePasteLimits";

const unavailable = "暂时无法取回原图，请重试。如果图片已失效，请对方重新发送。";
const tooLarge = "原图超过 10 MB，无法处理。";

function imageUrl(value: string) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username || url.password || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
  ) throw new Error(unavailable);
  return url;
}

export async function downloadChatImageOriginal(
  sourceUrl: string,
  expectedBytes: number,
  service: string,
  fileOrigin: string,
) {
  if (expectedBytes > imagePasteLimits.bytes) throw new Error(tooLarge);
  let original: URL, media: URL, gateway: boolean;
  try {
    original = imageUrl(sourceUrl);
    media = imageUrl(fileOrigin);
    if (media.pathname !== "/" || media.search) throw new Error(unavailable);
    const pathname = decodeURIComponent(original.pathname);
    gateway = original.origin === imageUrl(service).origin &&
      pathname.startsWith("/im-api/object/") &&
      !pathname.includes("\\") && !pathname.includes("%") &&
      !pathname.split("/").some((part) => part === "." || part === "..");
    if (!gateway && original.origin !== media.origin) throw new Error(unavailable);
  } catch {
    throw new Error(unavailable);
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    const request = net.request({
      url: original.href,
      method: "GET",
      session: session.fromPartition("acceptcat-chat-image-transport", { cache: false }),
      useSessionCookies: false,
      redirect: "manual",
    });
    const fail = (message = unavailable) => {
      clearTimeout(timeout);
      reject(new Error(message));
      request.abort();
    };
    const timeout = setTimeout(fail, 30000);
    let redirected = false;
    request.on("redirect", (_status, method, target) => {
      try {
        if (!gateway || redirected || method !== "GET" || imageUrl(target).origin !== media.origin)
          return fail();
        redirected = true;
        request.followRedirect();
      } catch {
        fail();
      }
    });
    request.on("login", (_info, callback) => callback());
    request.on("error", () => fail());
    request.on("response", (response) => {
      if (response.statusCode !== 200) return fail();
      if (Number(response.headers["content-length"]) > imagePasteLimits.bytes)
        return fail(tooLarge);
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("aborted", () => fail());
      response.on("error", () => fail());
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > imagePasteLimits.bytes) return fail(tooLarge);
        chunks.push(chunk);
      });
      response.on("end", () => {
        if (!size) return fail();
        if (expectedBytes > 0 && size !== expectedBytes)
          return fail("取回的图片大小与原图不一致，请对方重新发送。");
        clearTimeout(timeout);
        resolve(new Uint8Array(Buffer.concat(chunks, size)));
      });
    });
    request.end();
  });
}
