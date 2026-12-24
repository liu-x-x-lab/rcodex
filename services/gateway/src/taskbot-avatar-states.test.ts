import assert from "node:assert/strict";
import test from "node:test";
import { defaultAvatarForBot, parseTaskBotAvatar } from "./taskbot-types.js";

test("parseTaskBotAvatar 校验并合并多态动作集，拦截非法 URL 并支持单态清空", () => {
  const base = defaultAvatarForBot("bot-demo");
  const parsed = parseTaskBotAvatar(
    {
      mediaUrl: "/taskbots/avatars/av-0123456789abcdef0123.png",
      states: {
        working: { mediaUrl: "/taskbots/avatars/av-11111111111111111111.mp4", mediaKind: "video" },
        resting: { mediaUrl: "/taskbots/avatars/av-22222222222222222222.jpg" },
        evil: { mediaUrl: "javascript:alert(1)" },
        patrolling: { mediaUrl: "/etc/passwd" },
      },
    },
    base,
  );

  assert.equal(parsed.mediaUrl, "/taskbots/avatars/av-0123456789abcdef0123.png");
  assert.equal(parsed.states?.working?.mediaKind, "video");
  assert.equal(parsed.states?.resting?.mediaKind, "image");
  assert.equal(parsed.states?.patrolling, undefined);
  assert.equal((parsed.states as Record<string, unknown>)?.evil, undefined);

  // 合并更新：单态置 null 仅清空该态，保留其余态
  const clearedOne = parseTaskBotAvatar(
    { states: { working: null } },
    parsed,
  );
  assert.equal(clearedOne.states?.working, undefined);
  assert.equal(clearedOne.states?.resting?.mediaUrl, "/taskbots/avatars/av-22222222222222222222.jpg");
});
