import {Unzip, UnzipInflate} from "fflate";
import {mergeChats, parseConversations} from "./chatgpt.js";

const MAX_JSON = 192 * 1024 * 1024;
const MAX_BATCH = 512 * 1024 * 1024;
const candidates = /(?:^|[\\/])conversations(?:[-_ ]?\d+)?\.json$/i;
const decoder = new TextDecoder("utf-8", {fatal: true});

async function readZip(file, parse) {
  let expanded = 0;
  let found = 0;
  const archive = new Unzip((entry) => {
    if (!candidates.test(entry.name)) return;
    if (entry.originalSize > MAX_JSON) throw new Error("یکی از بخش‌های گفتگو بزرگ‌تر از سقف ۱۹۲ مگابایت است.");
    found += 1;
    let size = 0;
    const chunks = [];
    entry.ondata = (error, chunk, final) => {
      if (error) throw error;
      size += chunk.length;
      expanded += chunk.length;
      if (size > MAX_JSON || expanded > MAX_BATCH) throw new Error("اندازهٔ گفتگوهای بازشده از سقف پردازش بیشتر است.");
      chunks.push(chunk);
      if (final) {
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
        parse(decoder.decode(bytes));
        chunks.length = 0;
      }
    };
    entry.start();
  });
  archive.register(UnzipInflate);
  for (let offset = 0; offset < file.size; offset += 64 * 1024) {
    const end = Math.min(file.size, offset + 64 * 1024);
    archive.push(new Uint8Array(await file.slice(offset, end).arrayBuffer()), end === file.size);
  }
  if (!found) throw new Error("فایل conversations.json یا بخش‌های شماره‌دار آن داخل ZIP پیدا نشد.");
}

self.onmessage = async ({data: files}) => {
  try {
    if (files.reduce((size, file) => size + file.size, 0) > MAX_BATCH) {
      throw new Error("مجموع فایل‌های انتخاب‌شده بیشتر از ۵۱۲ مگابایت است.");
    }
    let chats = [];
    let skipped = 0;
    const parse = (text) => {
      let parsed;
      try { parsed = JSON.parse(text); }
      catch { throw new Error("یکی از فایل‌های گفتگو JSON معتبر نیست."); }
      const result = parseConversations(parsed);
      chats = mergeChats(chats, result.chats);
      skipped += result.skipped;
      self.postMessage({progress: chats.length});
    };
    for (const file of files) {
      if (/\.zip$/i.test(file.name)) await readZip(file, parse);
      else if (/\.json$/i.test(file.name) && file.size <= MAX_JSON) parse(decoder.decode(await file.arrayBuffer()));
      else throw new Error("فایل ZIP رسمی یا JSON گفتگو با حجم حداکثر ۱۹۲ مگابایت انتخاب کن.");
    }
    if (!chats.length) throw new Error("گفتگویی با ساختار قابل‌خواندن در فایل پیدا نشد.");
    self.postMessage({chats, skipped});
  } catch (error) {
    self.postMessage({error: error.message || "خواندن فایل انجام نشد."});
  }
};
