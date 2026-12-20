// Run with: node --test src/lib/assistant/goodbye.test.mjs (Node 24 reads the TypeScript file directly).
import assert from "node:assert";
import { test } from "node:test";
import { saysGoodbye } from "./goodbye.ts";

const ends = ["bye", "Okay, goodbye.", "Allah Hafez", "আচ্ছা আল্লাহ হাফেজ।", "ঠিক আছে, বাই", "বিদায়", "please end the call", "call ta kete den", "আমি ফোন রাখছি", "Okay, I don't need it anymore", "I don’t need your help any more", "you are not helping me"];
// A wrong hang-up loses a sale, so words that can answer an offer or only sound like a goodbye must keep the call.
const stays = ["I want to buy this", "I want to bye", "no thanks", "lagbe na", "I don't need it", "that's all", "আর কিছু লাগবে না", "stop", "pore kinbo", "বাইরে পরার জন্য", "call me back", "phone number din"];

test("clear goodbyes end the call", () => ends.forEach((words) => assert(saysGoodbye(words), words)));
test("other words keep the call", () => stays.forEach((words) => assert(!saysGoodbye(words), words)));
