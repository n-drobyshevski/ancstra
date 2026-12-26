import type { FactType } from '@ancstra/db/vocab';

type Rule = [words: RegExp, date: FactType, other: FactType];

/** What the words before a selection say it is; the second type is for a selection with a year in it. */
const RULES: Rule[] = [
  [/родил|рожд|урож|\bborn\b|\bbirth|\bb\.|urodz|ur\./gi, 'birth_date', 'birth_place'],
  [/умер|скончал|погиб|смерт|похорон|убит|\bdied\b|\bdeath|\bburied|zmar|zm\./gi, 'death_date', 'death_place'],
  [/венчан|брак|женил|замуж|\bmarried\b|\bmarriage|ślub/gi, 'marriage_date', 'marriage_place'],
  [/отец|отца|мать|матери|родител|сын\s|дочь\s|\bfather|\bmother|\bson of|\bdaughter of|\bsyn\s|\bcórka/gi, 'parent_name', 'parent_name'],
  [/жена|жены|женой|муж\s|мужа|супруг|\bwife|\bhusband|\bspouse|żona/gi, 'spouse_name', 'spouse_name'],
  [/дети|детей|ребён|\bchildren|dzieci/gi, 'child_name', 'child_name'],
  [/брат\s|сестра|братья|сёстры|\bbrother|\bsister/gi, 'sibling_name', 'sibling_name'],
  [/прожива|жительств|\bresid|\blived|\baddress|zamieszk/gi, 'residence', 'residence'],
  [/професси|должност|служил|работал|\boccupation|\bworked as|zawód/gi, 'occupation', 'occupation'],
  [/полк|призван|рядов|\bregiment|\benlisted/gi, 'military_service', 'military_service'],
  [/вероисповед|\breligion|wyznan/gi, 'religion', 'religion'],
];

/** The type of fact a selection probably states, judged by the nearest telling word before it; null when none tells. */
export function suggestFactType(selection: string, before: string): FactType | null {
  const hasYear = /\d{4}/.test(selection);
  // The sentence so far: what came before the last full stop is about something else.
  const near = before.split(/[;\n]|\.\s+(?=\p{Lu})/u).at(-1) ?? '';
  let best: { at: number; type: FactType } | null = null;
  for (const [words, date, other] of RULES) {
    const at = [...near.matchAll(words)].at(-1)?.index;
    if (at !== undefined && (!best || at > best.at)) best = { at, type: hasYear ? date : other };
  }
  return best?.type ?? null;
}
