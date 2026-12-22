import {countTokens} from "gpt-tokenizer/encoding/o200k_base";

const options = {disallowedSpecial: new Set()};
const object = (v) => v && typeof v === "object" && !Array.isArray(v);

function branch(chat) {
  const nodes = chat.mapping;
  if (!object(nodes)) return [];
  const entries = Object.entries(nodes);
  let current = typeof chat.current_node === "string" && Object.hasOwn(nodes, chat.current_node) ? chat.current_node : null;
  if (!current) {
    const parents = new Set(entries.map(([, node]) => node?.parent));
    let latest = -Infinity;
    for (const [id, node] of entries) {
      if (parents.has(id)) continue;
      const time = Number(node?.message?.create_time) || 0;
      if (time > latest) { latest = time; current = id; }
    }
  }
  const visited = new Set();
  const messages = [];
  while (current) {
    if (visited.has(current) || !Object.hasOwn(nodes, current) || !object(nodes[current])) return [];
    visited.add(current);
    const node = nodes[current];
    if (object(node.message)) messages.push(node.message);
    current = typeof node.parent === "string" ? node.parent : null;
  }
  return messages;
}

function day(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  const stamp = new Date(value * (value > 1e11 ? 1 : 1000));
  return Number.isNaN(+stamp) ? "" : stamp.toISOString().slice(0, 10);
}

export function summarize(chat, tokenize = (text) => countTokens(text, options)) {
  if (!object(chat)) return null;
  const id = chat.conversation_id || chat.id;
  if (typeof id !== "string" || !id || id.length > 250 || !object(chat.mapping) || !Object.keys(chat.mapping).length) return null;
  const messages = branch(chat);
  if (!messages.length) return null;
  const days = new Map();
  let last = 0;
  let count = 0;
  for (const message of messages) {
    const role = message.author?.role;
    if ((role !== "user" && role !== "assistant") || message.metadata?.is_visually_hidden_from_conversation ||
        (message.recipient && message.recipient !== "all")) continue;
    const parts = Array.isArray(message.content?.parts) ? message.content.parts : [message.content?.text];
    const text = parts.filter((part) => typeof part === "string" && part.length).join("\n");
    if (!text.trim()) continue;
    const stamp = day(message.create_time) || day(chat.create_time) || "undated";
    const values = days.get(stamp) || [0, 0];
    values[role === "user" ? 0 : 1] += tokenize(text);
    days.set(stamp, values);
    if (day(message.create_time)) last = Math.max(last, message.create_time);
    count += 1;
  }
  return {id, title: typeof chat.title === "string" && chat.title.trim() ? chat.title.trim().slice(0, 300) : "چت بدون عنوان",
    updated: day(chat.update_time) ? chat.update_time : last, count, days: Object.fromEntries(days)};
}

export function mergeChats(first, second) {
  const merged = new Map(first.map((chat) => [chat.id, chat]));
  for (const chat of second) {
    const prior = merged.get(chat.id);
    if (!prior || chat.updated >= prior.updated) merged.set(chat.id, chat);
  }
  return [...merged.values()];
}

export function parseConversations(value) {
  const conversations = Array.isArray(value) ? value : Array.isArray(value?.conversations) ? value.conversations : [value];
  let skipped = 0;
  const chats = [];
  for (const item of conversations) {
    const chat = summarize(item);
    if (chat) chats.push(chat);
    else skipped += 1;
  }
  return {chats, skipped};
}
