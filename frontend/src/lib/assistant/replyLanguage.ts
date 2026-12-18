export type ReplyLanguage = "Bangla" | "English" | "Banglish (Bangla in English letters)";

// Bangla words customers type or say in English letters; any of them means the customer is speaking Bangla.
const BANGLISH = /\b(ami|amar|amake|apni|apnar|ache|achhe|lagbe|chai|dekhao|dekhan|dekhun|koto|dam|kemon|ekta|arekta|onno|eta|oita|naki|kore|korun|den|dao|jonno|chele|meye|choshma|salam|assalam|walaikum|thik|bhalo)\b/i;
// Everyday English words; a sentence with one of them and no Bangla words is English.
const ENGLISH = /\b(i|me|my|show|need|want|the|a|an|for|is|are|what|how|much|do|you|have|can|please|let's|talk|this|that|it|with|looking|any|some|which|where)\b/i;

/** replyLanguage names the language of the customer's latest words. Short replies that say nothing about language
 * ("ok", "thanks", "2000 taka", a frame name) keep the previous language, so the assistant never flips on them. */
export function replyLanguage(heard: string, previous?: ReplyLanguage): ReplyLanguage | undefined {
  if ((heard.match(/[\u0980-\u09FF]/g) ?? []).length >= 3) return "Bangla";
  if (BANGLISH.test(heard)) return "Banglish (Bangla in English letters)";
  if (ENGLISH.test(heard)) return "English";
  return previous;
}
