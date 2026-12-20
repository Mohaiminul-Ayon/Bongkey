// Words that always mean the customer is leaving, in English, Banglish and Bangla letters. Only clear ones belong here:
// "lagbe na", "no thanks" or "that's all" can just as well answer an offer ("lenses too?") or mean "ready to order", so
// the assistant judges those from the conversation and calls end_call herself.
const LEAVING = [
  // A farewell counts only as the last words, so "I want to buy this" misheard as "bye this" does not end the call.
  /(^|[\s,.!?।])(good ?bye|bye(,? bye)?|(allah|khoda) ?ha(f|ph)[ei]z|talk (to you )?later|see you( later)?|আল্লাহ ?হাফেজ|খোদা ?হাফেজ|বাই( বাই)?|বিদা(\u09AF\u09BC|\u09DF))[\s,.!?।]*$/i,
  /\b(hang up|(end|cut|drop|close|disconnect) (the |this )?(call|phone))\b/i,
  /\b(call|phone|fon) ?(ta )?(rakhi|rakhlam|rakhen|kete (dao|den|din|dilam))\b/i,
  /(কল|ফোন) ?(টা )?(রাখি|রাখছি|রাখলাম|রাখেন|কেটে (দাও|দেন|দিন|দিলাম))/,
  /\bi (don['’]?t|do not) need (it|this|you|help|your help|anything) any ?more\b/i,
  /\byou(['’]?re| are) not helping\b/i,
];

/** saysGoodbye is the safety net behind the assistant's end_call tool: true only when the words surely end the call. */
export function saysGoodbye(heard: string) {
  const words = heard.trim();
  return !/\bto bye\W*$/i.test(words) && LEAVING.some((pattern) => pattern.test(words));
}
