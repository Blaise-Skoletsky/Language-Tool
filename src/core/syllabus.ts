// What the grammar lessons cover, level by level. Each entry is the topic and
// what to stress. Past the end of a level, the AI picks the next useful point.

export const SYLLABUS: Record<string, string[][]> = {
  zh: [
    [
      '是 links two nouns | No verb endings, no articles', '不 and 没 | Which one makes which sentences negative', '吗 questions | Word order stays the same. Also the A-不-A question',
      '很 before adjectives | An adjective is the verb, so there is no 是', '的 for possession | Leaving it out with family', 'Question words | 什么, 谁, 哪儿 stay where the answer goes',
      'Numbers and measure words | 个 and the most common others', '有 and 没有 | Having, and there being', '也 and 都 | Always before the verb', 'Time and place come before the verb | The order: who, when, where, does what',
      '想, 要, 会, 能 | Wanting, planning, knowing how, being able', '了 for something completed | It is not a past tense',
    ],
    [
      '在 for something going on | 在 before a verb, and 呢', '过 for experience | Compared with 了', '比 for comparing | No 很 in the middle', '得 after a verb | How well something is done', 'Results after a verb | 看到, 听懂, 做完',
      '了 at the end | A new situation', '因为 and 所以 | Using both halves', 'How long | Duration goes after the verb', '从, 到 and 离 | From, to, and distance from', '吧 and 呢 | Suggestions and “what about”', '一…就 | As soon as',
    ],
    [
      '把 | Doing something to a known thing', '被 | When something happens to you', 'Directions after a verb | 上来, 下去, 出来', 'Can or cannot | 看得懂 and 看不懂', '是…的 | Stressing when, where or how', '着 | A state that lasts', '又, 再 and 还 | Three kinds of “again”',
      '越来越 | More and more', '虽然 and 但是 | Although', '除了…以外 | Except and besides', '的, 得 and 地 | Three words, one sound',
    ],
    ['连…都 | Even', '不但…而且 | Not only', '只要 and 只有 | As long as, and only if', '即使…也 | Even if', '对…来说 | From someone’s point of view', '并 before 不 | Correcting an expectation', '随着 | As something changes', '以…为 | Taking something as'],
  ],
  fr: [
    [
      'Le and la | Every noun has a gender, and how to guess it', 'Les, des and plurals | The s is written and not heard', 'Être | Je suis, tu es, il est', 'Avoir | Also for age, hunger and cold', 'Verbs in -er | One pattern, four endings that sound the same', 'Ne … pas | Two words around the verb',
      'Un, une and des | A, an and some', 'Questions | Est-ce que, and raising your voice', 'Du, de la and pas de | Some and any', 'C’est or il est | Two ways to say “it is”', 'Adjectives | Agreement, and which come before the noun', 'Mon, ma, mes | They agree with the thing and not the owner',
      'Aller plus a verb | What you are going to do', 'À, en, au and chez | Places', 'Ce, cette, ces | This and that',
    ],
    [
      'Passé composé with avoir | What happened', 'Passé composé with être | Coming, going and agreement', 'Se lever | Verbs you do to yourself', 'Le, la, les as pronouns | They go before the verb', 'Lui and leur | To him, to her, to them', 'Imparfait | How things were', 'Plus, moins, aussi | Comparing',
      'Depuis, pendant, il y a | How long and how long ago', 'Qui and que | Joining two sentences', 'Y and en | There, and some of it', 'Futur simple | What will happen', 'Je voudrais | Being polite', 'Savoir or connaître | Two kinds of knowing', 'Donne-moi | Telling someone to do something',
    ],
    [
      'Passé composé or imparfait | Event and background', 'Il faut que | First steps with the subjunctive', 'Si with the present and future | Real conditions', 'Si with the imparfait | Unreal conditions', 'Dont and où | More ways to join sentences', 'Plus-que-parfait | What had happened before', 'Il a dit que | Reporting what people say',
      'En faisant | While and by doing', 'Two pronouns together | Je te le donne', 'The passive | And why French often uses on',
    ],
    ['Subjunctive after feelings and doubt | Je suis content que', 'Conditionnel passé | What would have happened', 'Bien que, pour que, avant que | Joining with the subjunctive', 'Ce qui, ce que | What, as the thing that', 'Lequel, auquel, duquel | Pronouns after prepositions', 'Ne on its own | Je crains qu’il ne vienne'],
  ],
};
