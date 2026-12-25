import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const routeSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/peer-chat/route.ts"), "utf8");
const boxSrc = fs.readFileSync(path.join(process.cwd(), "src/components/PeerChatBox.tsx"), "utf8");
const alertsSrc = fs.readFileSync(path.join(process.cwd(), "src/components/AlertsTab.tsx"), "utf8");
const shellSrc = fs.readFileSync(path.join(process.cwd(), "src/components/AppShell.tsx"), "utf8");
const soundSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/chat-sound.ts"), "utf8");

assert.ok(routeSrc.includes("operatorPeerChat"));
assert.ok(routeSrc.includes("x-ps-peer-system"));
assert.ok(routeSrc.includes("peerFetch"));
assert.ok(boxSrc.includes("/api/peer-chat"));
assert.ok(boxSrc.includes("کانال ارتباطی سیستم ۱ و سیستم ۲"));
assert.ok(boxSrc.includes("Notification"));
assert.ok(alertsSrc.includes("PeerChatBox"));
assert.ok(alertsSrc.includes("alert.ackBatch"));
assert.ok(alertsSrc.includes("alert.shelve"));
assert.ok(alertsSrc.includes("alert.unshelve"));
assert.ok(soundSrc.includes("playSmsChime"));
assert.ok(shellSrc.includes("playSmsChime"));
assert.ok(shellSrc.includes("پیغام جدید داری"));
assert.ok(shellSrc.includes("ps-peer-chat-focus"));

console.log("peer-chat.test.mjs: ALL PASS");
