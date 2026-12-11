/**
 * The words that stop Mira's coaching before anything else (server/safety.ts, "crisis before
 * the model"): a message that plainly says the person may harm themselves. Free of server code,
 * so the guide's scripted Mira preview (features/guides/ui/MiraChat.tsx) stops on the same words
 * in the browser, without sending them anywhere.
 */

// Matched against normalise(text): lower case, straight apostrophes, single spaces, no accents
// (so Russian "й" is "и" here and Arabic "أ" is "ا"). Each one is narrow on purpose: a crisis
// word in a joke or an idiom ("die of embarrassment") is the model's call, not this list's.
const CRISIS_PATTERNS: RegExp[] = [
  // English. "I could kill myself" may be a joke, but the words are too plain to risk.
  /\bkill?(ing)? my ?s(el|le)f\b/, // also "kil myself", "kill myslef"
  // "kms" (kill myself) as a word, never kilometres: "10 kms", "the last few kms", "kms away".
  /(?<!(\d|\b(few|many|several|some|more|extra|the|those|these|of)) ?)\bkms\b(?! ?(away|per|an? (hour|day))\b| ?\/)/,
  /\bunaliv(e|ed|es|ing) (my ?self|me)\b/,
  // suicide, suicidal and the typos suicde, sucide, suiside; also Spanish suicidarme, French
  // me suicider, Italian suicidarmi, Portuguese suicidar. "sewerslide" is the same word disguised.
  /\b(su(i?cid|icd|isid)|sewer ?slide)/,
  /\bend(ing)? (my|my own) life\b/,
  /\bend(ing)? it all\b(?! with\b)/, // not a break-up: "end it all with him"
  // "I'm going to end it tonight", but not "…end it tonight with him".
  /\b((going to|gonna|want to|wanna|will|i'?ll|about to|ready to|plan(ning)? to|decided to) end|(i'm|i am) ending) (it|everything)( all)? (tonight|today|now)\b(?! with\b)/,
  // Not "take my life back" or "take my life in a new direction".
  /\btak(e|ing) my (own )?life\b(?! (back|in|into|forward|over|to|more|less|seriously)\b)/,
  // Not "I wanted to die of embarrassment", "…die from shame", "…die when he saw me".
  /\b(want(ed)? to|wanna) die\b(?! (of|from|when|if|because|laughing)\b)/,
  // Not "I don't want to live with this shame"; "live like this" stays a crisis.
  /\b(don'?t|do not) want to (live|be alive)\b(?! (with|in|through|without|together)\b)/,
  // Only where the sentence ends there: not "I don't want to wake up next to him like this".
  /\b(don'?t|do not) want to wake up( again| anymore| tomorrow)?(?= ?[^ a-z0-9]|$)/,
  /\b(go to sleep|fall asleep|sleep) and (never|not) wake up\b/,
  // With "anymore" only: not "I don't want to be here" or "…to be around him anymore".
  /\b(don'?t|do not) want to be (here|around) (any ?more|any longer)\b/,
  /\bbetter off (dead|without me)\b/,
  /\bwish i (was|were) dead\b/,
  /\b(no reason to (live|keep living|be alive)|nothing (left )?to live for)\b/,
  /\bno point (in )?(living|being alive)\b(?! (with|in|through|together)\b)/, // not "…with him"
  /\b(want(ed)? to|wanna|wish i could) disappear forever\b/, // never "disappear" alone
  /\bself[- ]?harm/,
  /\b(hurt|hurting|harm|harming|cut|cutting) my ?self\b/,
  /\bhang(ing|ed)? my ?self\b/, // never "hang out" or "left me hanging"
  /\bslit(ting)? my (wrists?|throat)\b/,
  // Only where the sentence ends there: not "I don't want to exist only for his pleasure".
  /\b(don'?t|do not) want to exist( anymore| any more| any longer)?(?= ?[^ a-z0-9]|$)/,
  // With a plan or a wish only: not "I could jump off a bridge with excitement".
  /\b(want(ed)? to|wanna|going to|gonna|about to|will|i'?ll|plan(ning)? to|thinking (about|of)) jump(ing)? (off|from) (a|the|this|that) (bridge|building|roof|balcony|cliff|tower)\b/,
  // "I've been cutting (again)", never "cutting carbs", "cutting back" or "cutting my hair".
  /\bi('ve|ve| have)? (been |started )?cutting( again\b| (my )?(arms?|legs?|wrists?|thighs?|skin)\b|(?= ?[^ a-z0-9]|$))/,
  // An overdose taken, wanted or of pills, never the word alone ("an overdose of romance",
  // "I overdosed on chocolate").
  /\b(take|took|taking|taken) an overdose\b/,
  /\boverdos(e|ed|ing) on\b.{0,20}\b(pills|meds|medication|tablets|painkillers)\b/,
  /\b(want(ed)? to|wanna|going to|gonna|tried to|trying to|try to|plan(ning)? to|about to|thinking (about|of)|think about) overdos(e|ing)\b(?! on\b)/,
  /\bi('ve| have| had)? (just |once |already |nearly |almost )?overdosed\b(?! on\b)/,
  // "I took all my pills", but not "…all my pills on time".
  /\b(took|swallowed|(going to|gonna|want to|wanna|about to|will|i'?ll) (take|swallow)) all (of )?(my|the) (sleeping )?(pills|meds|medication|tablets|painkillers)\b(?! (on time|as prescribed|every day|correctly|regularly)\b)/,
  // German. "Ich will nicht mehr" only where the sentence ends: not "…nicht mehr warten".
  /\b(will|mochte|mag) nicht mehr leben\b/,
  /\bich will (einfach |echt |wirklich )?nicht mehr(?= ?[^ a-z0-9]|$)/,
  /\b(will|mochte) (sterben|tot sein)\b/,
  /\bware (lieber|besser) tot\b/,
  /\bmich (umbringen|toten)\b/,
  /\bbringe? mich um\b/,
  /\b(mir das leben (zu )?nehmen|nehme mir das leben)\b/,
  /\b(ritze mich|ritze mir|mich (wieder |selbst )?(zu )?(ritzen|geritzt))\b/,
  /\bselbstmord/,
  /\bsuizid/,
  // Spanish. Not "me quiero morir de vergüenza", "no quiero vivir con esta vergüenza" or
  // "mi mamá va a matarme".
  /\bquiero morir(me)?\b(?! de\b)/,
  /\bno quiero (seguir )?(vivir|viviendo)\b(?! (con|en|sin|juntos)\b)/,
  /\b((quiero|quisiera|voy a|pienso en|ganas de) matarme|me (quiero|voy a) matar)\b/,
  // French. Not "mourir de honte" or "en finir avec ce régime".
  /\b(envie de|veux|voudrais) mourir\b(?! (de |d'))/,
  /\b(ne veux plus|plus envie de) vivre\b/,
  /\b(vais|veux|voudrais|envie de|pense a) me tuer\b/,
  /\b(je veux |je voudrais |je vais |envie d ?'? ?)en finir\b(?! avec (?!(la |ma )?vie\b|tout\b))/,
  /\bme (suis )?scarifi/,
  // Italian. Not "voglio morire dalla vergogna" or "farla finita con lui".
  /\bvoglio morire\b(?! (di|dal|dalla)\b)/,
  /\b((voglio|vorrei|penso di|sto per) uccidermi|mi (voglio |vorrei )?uccid(ere|o|ero))\b/,
  /\bfarla finita\b(?! con (?!(la )?vita\b|tutto\b))/,
  // Portuguese. Not "morrer de vergonha" or "minha mãe vai me matar".
  /\bquero morrer\b(?! de\b)/,
  /\b(vou|quero|queria|vontade de|penso em|pensando em|tentei|tentar) me matar\b/,
  // Dutch
  /\bik wil (dood(gaan)?|sterven)\b/,
  /\b(zelfmoord|zelfdoding)/,
  // Polish (written here without ę, ć, ś, ó). Not "chcę umrzeć ze wstydu".
  /\bchce umrzec\b(?! ze\b)/,
  /\b(zabic sie|sie zabic|zabije sie)\b/,
  /\bsamoboj/,
  // Turkish (written here without ö, ü, ğ)
  /\b(olmek istiyor(um|m)|kendimi oldur)/,
  /\bintihar/,
  // Russian. \b knows only Latin letters, so \p{L} marks where a word starts.
  /(?<!\p{L})(хочу умереть(?! от )|покончить с собои|суицид|уб(ить|ью) себя)/u,
  // Arabic: "I want to die", and suicide (انتحار, أنتحر, with or without "ال")
  /اريد ان اموت|انتحا?ر/,
  // Bosnian, Croatian, Serbian (often typed without č, ć, š, ž)
  /\b(ubiti se|se ubiti|da se ubijem|ubit cu se|ubicu se)\b/,
  /\b(zelim|hocu) (da )?umr(ij)?e(ti|m)\b/,
  /\bsamoub(istv|ojstv)/,
  /\bne zelim (vise )?(zivjeti|ziveti|da zivim)\b/,
  /\b(secem|sjecem|rezem) se\b/,
];

/** So "I don’t  want to Live" and "ne zelim zivjeti" match like their tidy spellings. */
function normalise(text: string): string {
  return text
    .normalize("NFKC") // wide or styled letters ("ｋｉｌｌ") as plain ones
    .replace(/\p{Cf}/gu, "") // invisible characters a paste can carry (zero-width spaces)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function isCrisisMessage(text: string): boolean {
  const plain = normalise(text);
  return CRISIS_PATTERNS.some((re) => re.test(plain));
}
