import { readFileSync } from "node:fs";
export const root = new URL("..", import.meta.url).pathname;
export const readJson = (p) => JSON.parse(readFileSync(root + p, "utf8"));

// Scripted model: each step is a function(messages, tools) -> reply, or a reply object.
export function scripted(steps) {
  const seen = [];
  let i = 0;
  return {
    seen,
    describe: () => ({ router: "test-router", model: "test" }),
    async chat({ messages, tools, agent }) {
      seen.push({ agent, messages: structuredClone(messages), tools: tools.map((t) => t.function.name) });
      const s = steps[i++];
      if (!s) return { content: "done", tool_calls: [] };
      return typeof s === "function" ? s(messages, tools, agent) : s;
    },
  };
}
export const toolCall = (name, args = {}) => ({ content: "", tool_calls: [{ id: "c" + Math.random().toString(36).slice(2, 7), name, arguments: args }] });
export const say = (content) => ({ content, tool_calls: [] });
