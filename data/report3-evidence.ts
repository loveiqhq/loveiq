/**
 * The studies behind the V4 report's claims: what "How do you know?" opens.
 *
 * Server-only data. Each `claim` is the report's own paid copy, so a client file may take
 * the type from here and nothing else (__tests__/security/premium-content-bundle.test.ts):
 * entries reach a reader through payloadForReader (features/report/server/evidence.ts),
 * which sends only those whose words that reader may read.
 * features/report/tests/evidenceList.test.ts checks every entry against the shipped copy.
 */
export type Evidence = {
  /** Kebab-case and stable: tracking counts by it. */
  id: string;
  /** The V4 report's own section id the sentence stands in. */
  chapter: string;
  /** The report's exact words the link stands behind, copied from the shipped copy. */
  claim: string;
  /** Display names of the archetypes whose copy has the sentence; left out = every archetype. */
  archetypes?: string[];
  study: { authors: string; year: number; title: string; journal: string; doi: string };
  /** What the researchers did: who, how many, how. */
  did: string;
  /** What they found, with its number when it has one. */
  found: string;
  /** What this study can't tell us. */
  careful: string;
};

export const EVIDENCE: Evidence[] = [
  {
    id: "sexual-self-schema-first-study",
    chapter: "typical_beliefs",
    claim:
      "In 1994, Barbara Andersen and Jill Cyranowski introduced influential work on sexual self-schemas, describing them as cognitive generalizations about oneself as a sexual person that arise from experience and can influence the processing of sexual information and later behavior.",
    study: {
      authors: "Andersen & Cyranowski",
      year: 1994,
      title: "Women's sexual self-schema",
      journal: "Journal of Personality and Social Psychology",
      doi: "10.1037/0022-3514.67.6.1079",
    },
    did: "Two psychologists built a short word checklist for how women see themselves sexually. They tested it on hundreds of women, mostly college students.",
    found:
      "How a woman saw her sexual self was linked to her attitudes, what she did, how turned on she got and her love life.",
    careful:
      "It only studied women, mostly young students. It can't show that the self-view causes any of this.",
  },
  {
    id: "sexual-self-view-and-memory",
    chapter: "typical_beliefs",
    claim:
      "Sexual self-schema research suggests that these internal representations can influence how people process sexual information, remember sexual experiences, anticipate future situations",
    study: {
      authors: "Cyranowski & Andersen",
      year: 2000,
      title:
        "Evidence of self-schematic cognitive processing in women with differing sexual self-views",
      journal: "Journal of Social and Clinical Psychology",
      doi: "10.1521/jscp.2000.19.4.519",
    },
    did: "Researchers compared women who see their sexual selves in different ways. They looked at what the women recalled, what they expected and how fast they judged themselves.",
    found:
      "Women with different self-views recalled different moments from their love lives and expected different things. They also judged themselves in different ways and at different speeds.",
    careful: "It only looked at women. It can't show that the self-view causes these differences.",
  },
  {
    id: "sexual-self-research-gaps",
    chapter: "typical_beliefs",
    claim:
      "A recent systematic review of sexual self-concept and sexual self-schema research found considerable variation in how the constructs have been defined and measured, while also noting that much of the literature has disproportionately studied cisgender, heterosexual and White populations.",
    study: {
      authors: "Astle et al.",
      year: 2025,
      title:
        "The Conceptualization and Measurement of Sexual Self-Concept and Sexual Self-Schema: A Systematic Literature Review",
      journal: "The Journal of Sex Research",
      doi: "10.1080/00224499.2023.2244937",
    },
    did: "Researchers went through 236 studies from 1990 to 2020 on how people see their sexual selves.",
    found:
      "The studies used more than 50 different questionnaires. Most often, the people studied were White, straight women in the US.",
    careful: "It looked at how the idea gets measured, not at what it does in your life.",
  },
  {
    id: "beliefs-chain-and-desire",
    chapter: "typical_beliefs",
    claim:
      "Research on sexual difficulties suggests that beliefs can influence sexual experience through a simple chain reaction",
    study: {
      authors: "Nobre",
      year: 2009,
      title: "Determinants of sexual desire problems in women: testing a cognitive-emotional model",
      journal: "Journal of Sex & Marital Therapy",
      doi: "10.1080/00926230903065716",
    },
    did: "310 women filled in questionnaires, 47 of them with a diagnosed sexual problem. A statistical model tested how beliefs, thoughts, feelings and desire fit together.",
    found:
      "The answers fit a chain: unhelpful beliefs, then negative self-views, then negative thoughts and feelings during sex, then less desire.",
    careful:
      "It only looked at women, at one point in time. So it can't show that each step causes the next.",
  },
  {
    id: "thoughts-during-sex-and-arousal",
    chapter: "typical_beliefs",
    claim:
      "This mechanism has empirical support, particularly in research involving people experiencing sexual difficulties",
    study: {
      authors: "Nobre & Pinto-Gouveia",
      year: 2008,
      title:
        "Cognitions, emotions, and sexual response: analysis of the relationship among automatic thoughts, emotional responses, and sexual arousal",
      journal: "Archives of Sexual Behavior",
      doi: "10.1007/s10508-007-9258-0",
    },
    did: "491 women and men answered questions about their thoughts and feelings during sex. 96 of them had a diagnosed sexual problem.",
    found:
      "Worries, such as fear of losing an erection or of failing, went with feeling less turned on. So did sadness, while pleasure went with feeling more.",
    careful:
      "It's a one-time survey. It can't tell if the thoughts lower arousal or low arousal brings the thoughts.",
  },
  {
    id: "reasons-people-have-sex",
    chapter: "typical_beliefs",
    claim:
      "Studies have found that people connect sex with pleasure, attraction, emotional closeness, self-esteem, reassurance, obligation, novelty and many other experiences.",
    study: {
      authors: "Meston & Buss",
      year: 2007,
      title: "Why humans have sex",
      journal: "Archives of Sexual Behavior",
      doi: "10.1007/s10508-007-9175-2",
    },
    did: "People first listed 237 reasons for having sex. Then 1,549 university students rated how often each one had led them to it.",
    found:
      "Reasons ran from pleasure, attraction and trying something new to love, feeling better about yourself and a sense of duty.",
    careful: "It asked young university students, so other people might answer differently.",
  },
  {
    id: "beliefs-about-good-sex",
    chapter: "typical_beliefs",
    claim:
      "Research also shows that people differ in the expectations and assumptions they bring into sexual situations, including what they believe satisfying sex should look like",
    study: {
      authors: "Maxwell et al.",
      year: 2017,
      title: "How implicit theories of sexuality shape sexual and relationship well-being",
      journal: "Journal of Personality and Social Psychology",
      doi: "10.1037/pspi0000078",
    },
    did: "Six studies with 1,896 people, including couples, a 3-week daily diary and an experiment.",
    found:
      "People who thought good sex takes work were happier with their sex life and relationship. Those who thought it comes from finding the right match felt worse when the two disagreed about sex.",
    careful:
      "Most of it measured beliefs rather than changing them. It can't promise that changing yours will change your sex life.",
  },
  {
    id: "one-accelerator-two-brakes",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim:
      "Early measurement research found a broad sexual excitation tendency and, particularly in the original research with men, two distinguishable forms of inhibition.",
    study: {
      authors: "Janssen et al.",
      year: 2002,
      title:
        "The Sexual Inhibition (SIS) and Sexual Excitation (SES) Scales: I. Measuring sexual inhibition and excitation proneness in men",
      journal: "The Journal of Sex Research",
      doi: "10.1080/00224490209552130",
    },
    did: "1,180 men in three groups filled in a questionnaire about what turns them on and what stops them.",
    found:
      "Their answers fell into one pattern for getting turned on and two for holding back: fear of not performing and fear of what could happen.",
    careful: "It only studied men, mostly in their early 20s, so it may not fit you.",
  },
  {
    id: "turn-ons-and-brakes-differ",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim:
      "What is well supported is the broader distinction between people's tendencies toward sexual excitation and inhibition, their meaningful individual variation, and their associations with sexual desire, functioning, and behavior.",
    study: {
      authors: "Janssen & Bancroft",
      year: 2023,
      title: "The Dual Control Model of Sexual Response: A Scoping Review, 2009-2022",
      journal: "The Journal of Sex Research",
      doi: "10.1080/00224499.2023.2219247",
    },
    did: "Two researchers reviewed 152 papers from 2009 to 2022 on how easily people get turned on or hold back.",
    found:
      "People differ a lot in both. Getting turned on easily goes with more desire, and holding back plays a part in sexual problems.",
    careful: "It sums up mostly questionnaire studies, so it can't show what causes what.",
  },
  {
    id: "turn-ons-brakes-and-risk",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim:
      "Research also finds associations between relatively high excitation and relatively low inhibition and greater sexual risk-taking in some populations",
    study: {
      authors: "Janssen & Bancroft",
      year: 2023,
      title: "The Dual Control Model of Sexual Response: A Scoping Review, 2009-2022",
      journal: "The Journal of Sex Research",
      doi: "10.1080/00224499.2023.2219247",
    },
    did: "Two researchers reviewed 152 papers from 2009 to 2022 on how easily people get turned on or hold back.",
    found:
      "Holding back and getting turned on both play a part in sexual risk-taking, often together.",
    careful: "These are links across groups. They can't tell what any one person will do.",
  },
  {
    id: "more-kinds-of-turn-on",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim:
      "Later work with women and with measures designed for multiple genders identified a wider range of relevant themes",
    study: {
      authors: "Milhausen et al.",
      year: 2010,
      title: "Validation of the sexual excitation/sexual inhibition inventory for women and men",
      journal: "Archives of Sexual Behavior",
      doi: "10.1007/s10508-009-9554-y",
    },
    did: "Researchers built a turn-on and turn-off questionnaire for women and men, starting with 481 students.",
    found:
      "Six themes came out, including how easily you get aroused, your partner, the relationship, the setting and worried thoughts.",
    careful: "Students filled it in, so older adults may differ.",
  },
  {
    id: "women-and-men-on-average",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim:
      "Research has also found average sex differences in some samples: women, on average, have often reported somewhat greater inhibition and lower excitation than men.",
    study: {
      authors: "Carpenter et al.",
      year: 2008,
      title:
        "Women's scores on the sexual inhibition/sexual excitation scales (SIS/SES): gender similarities and differences",
      journal: "The Journal of Sex Research",
      doi: "10.1080/00224490701808076",
    },
    did: "2,045 university students, 1,067 women and 978 men, filled in the same turn-on and turn-off questionnaire.",
    found:
      "On average, women scored higher on holding back and lower on getting turned on than men.",
    careful: "These are group averages from students. They can't tell you where you sit.",
  },
  {
    id: "desire-can-follow-arousal",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim: "Wanting sex does not always have to appear before sexual arousal begins.",
    study: {
      authors: "Giraldi et al.",
      year: 2015,
      title:
        "Endorsement of models describing sexual response of men and women with a sexual partner: an online survey in a population sample of Danish adults ages 20-65 years",
      journal: "The Journal of Sexual Medicine",
      doi: "10.1111/jsm.12720",
    },
    did: "429 women and 401 men in Denmark, all sexually active with a partner, picked which description fit their sex life best.",
    found:
      "About 1 in 4 women and 1 in 20 men picked the one where desire shows up after arousal starts.",
    careful:
      "People who picked it, or no description at all, reported more sexual problems. One survey in one country can't say which pattern is best.",
  },
  {
    id: "self-consciousness-during-sex",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim:
      "Body-image research similarly suggests that self-consciousness and evaluative thoughts during sexual activity can interfere with sexual functioning and satisfaction.",
    study: {
      authors: "Woertman & van den Brink",
      year: 2012,
      title: "Body image and female sexual functioning and behavior: a review",
      journal: "The Journal of Sex Research",
      doi: "10.1080/00224499.2012.658586",
    },
    did: "Researchers reviewed 57 studies on body image and sex in healthy women.",
    found:
      "Worries about how your body looks can affect every part of sex. Self-conscious thoughts seem to be a key reason.",
    careful: "It only looked at women, so it can't tell you how this works for men.",
  },
  {
    id: "antidepressants-and-sex",
    chapter: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
    claim: "some medications can alter sexual desire, arousal, orgasm",
    study: {
      authors: "Serretti & Chiesa",
      year: 2009,
      title: "Treatment-emergent sexual dysfunction related to antidepressants: a meta-analysis",
      journal: "Journal of Clinical Psychopharmacology",
      doi: "10.1097/jcp.0b013e3181a5233f",
    },
    did: "Researchers pooled studies of antidepressants that asked people directly about sexual problems. None of them had these problems before.",
    found:
      "Several common antidepressants caused more problems with desire, arousal or orgasm than a dummy pill. A few, such as bupropion, didn't differ from it.",
    careful:
      "It only covers antidepressants, and in some studies people knew which pill they took. Don't change yours without talking to your doctor.",
  },
  {
    id: "few-fantasies-are-rare",
    chapter: "typical_sexual_fantasy_amp_practice_tendencies",
    claim:
      "In a 2015 study of 1,516 adults, Christian Joyal, Amélie Cossette and Vanessa Lapierre found that many fantasies people might casually label as unusual were actually quite common.",
    study: {
      authors: "Joyal et al.",
      year: 2015,
      title: "What exactly is an unusual sexual fantasy?",
      journal: "The Journal of Sexual Medicine",
      doi: "10.1111/jsm.12734",
    },
    did: "1,516 adults, 799 women and 717 men, rated 55 fantasies in an online survey.",
    found:
      "Only 2 of the 55 were rare. About 30 were common for women, men or both, meaning more than half had them.",
    careful: "People chose to take a sex survey, so they may be more open than most.",
  },
  {
    id: "dominance-and-submission-fantasies",
    chapter: "typical_sexual_fantasy_amp_practice_tendencies",
    claim:
      "Fantasies involving dominance and submission, for example, appeared across the general population.",
    study: {
      authors: "Joyal et al.",
      year: 2015,
      title: "What exactly is an unusual sexual fantasy?",
      journal: "The Journal of Sexual Medicine",
      doi: "10.1111/jsm.12734",
    },
    did: "1,516 adults, 799 women and 717 men, rated 55 fantasies in an online survey.",
    found: "Fantasies about taking charge and about giving in were common in both women and men.",
    careful: "It can't tell you whether people want these in real life.",
  },
  {
    id: "fantasy-is-not-a-plan",
    chapter: "typical_sexual_fantasy_amp_practice_tendencies",
    claim:
      "what people fantasize about is not necessarily synonymous with what they are interested in doing or what they actually do",
    study: {
      authors: "Lehmiller & Gormezano",
      year: 2023,
      title: "Sexual fantasy research: A contemporary review",
      journal: "Current Opinion in Psychology",
      doi: "10.1016/j.copsyc.2022.101496",
    },
    did: "Two researchers summed up recent studies on sexual fantasies.",
    found:
      "A fantasy doesn't have to be something you want to do in real life, or something you actually do.",
    careful:
      "It's a short summary, and most studies so far looked at young, straight adults in North America.",
  },
  {
    id: "body-and-mind-arousal",
    chapter: "typical_sexual_fantasy_amp_practice_tendencies",
    claim:
      "Sexual psychophysiology research has repeatedly shown that genital responses and people's consciously reported experience of arousal do not always move together.",
    study: {
      authors: "Chivers et al.",
      year: 2010,
      title:
        "Agreement of self-reported and genital measures of sexual arousal in men and women: a meta-analysis",
      journal: "Archives of Sexual Behavior",
      doi: "10.1007/s10508-009-9556-9",
    },
    did: "Researchers pooled 132 lab studies with 2,505 women and 1,918 men. Each one measured genital response and asked how turned on people felt.",
    found: "The two matched fairly well for men and much less for women.",
    careful:
      "These were lab studies, so real life may differ. They can't tell you what your own body's response means.",
  },
  {
    id: "fantasies-and-attachment",
    chapter: "typical_sexual_fantasy_amp_practice_tendencies",
    claim:
      "Studies of people in relationships have found that fantasy content can vary with relationship experiences and attachment patterns.",
    study: {
      authors: "Birnbaum et al.",
      year: 2011,
      title:
        "In and out of a daydream: attachment orientations, daily couple interactions, and sexual fantasies",
      journal: "Personality and Social Psychology Bulletin",
      doi: "10.1177/0146167211410986",
    },
    did: "Both partners in 48 couples wrote down their fantasies and how things went between them, every day for 3 weeks.",
    found:
      "People anxious about their partner fantasized more about closeness. People who keep a distance had colder or rougher scenes, and bad days made these patterns stronger.",
    careful: "48 couples is a small group, and it can't show what causes what.",
  },
  {
    id: "fantasizing-about-your-partner",
    chapter: "typical_sexual_fantasy_amp_practice_tendencies",
    claim:
      "Fantasizing about one's current partner can sometimes increase desire for that partner and is associated in experimental and diary studies with more relationship-promoting behavior.",
    study: {
      authors: "Birnbaum et al.",
      year: 2019,
      title:
        "What Fantasies Can Do to Your Relationship: The Effects of Sexual Fantasies on Couple Interactions",
      journal: "Personality and Social Psychology Bulletin",
      doi: "10.1177/0146167218789611",
    },
    did: "Four studies with people in couples: two experiments, then daily diaries for 3 and 6 weeks.",
    found:
      "Fantasizing about your partner went with wanting them more and treating them with more care.",
    careful:
      "It relies on what people said about themselves, and it can't promise it'll work for you.",
  },
  {
    id: "attachment-and-reasons-for-sex",
    chapter: "attachment_style",
    claim:
      "It also shapes what sex is quietly doing: serving as reassurance, bonding, escape, or regulation.",
    study: {
      authors: "Davis et al.",
      year: 2004,
      title: "Attachment style and subjective motivations for sex",
      journal: "Personality and Social Psychology Bulletin",
      doi: "10.1177/0146167204264794",
    },
    did: "1,999 people answered an online survey about how they handle closeness and why they have sex.",
    found:
      "People anxious about being left used sex more for reassurance, closeness and stress relief. People who avoid closeness used it less for closeness or reassurance.",
    careful: "It's a one-time online survey. It can't show that attachment causes these reasons.",
  },
  {
    id: "attachment-can-change",
    chapter: "attachment_style",
    claim: "Attachment isn't static.",
    study: {
      authors: "Fraley et al.",
      year: 2021,
      title:
        "Do life events lead to enduring changes in adult attachment styles? A naturalistic longitudinal investigation",
      journal: "Journal of Personality and Social Psychology",
      doi: "10.1037/pspi0000326",
    },
    did: "Researchers followed more than 4,000 people for months or years, before and after events such as a new relationship or a job change.",
    found:
      "Half of the events came with a quick shift that mostly faded. About a quarter led to a lasting change for the typical person.",
    careful: "It can't tell you how any one event will affect you.",
  },
];
