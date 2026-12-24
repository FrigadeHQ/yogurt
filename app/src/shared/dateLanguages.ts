/**
 * The date words of each language Ask and the command bar read besides English. To add a language, add its table to
 * LANGUAGES: the types ask for every phrase, and dateWords.ts does the rest.
 *
 * Phrases are keyed by the English they stand for. They are regular expressions with these conveniences: a space is any
 * white space, an accent may be missing, capitals don't matter, and {weekday}, {month}, {n} and so on stand for the
 * words listed above them ({anymonth} is a month that is only looked at). So no accent or space inside [ ].
 */
export const PHRASES = [
  // the order they are looked for: a longer phrase comes before one it contains
  'from {month} {day} to {month2} {day2}', 'from {month} {day} to {day2}', 'from {weekday} to {weekday2}',
  '{month} {day} {year}', '{month} {day}', 'in {month} {year}',
  'since {n} {unit} ago', 'the last {n} {unit}', '{n} {unit} ago', 'in {n} {unit}',
  // the day before yesterday, in words that don't contain "yesterday"
  '2 days ago', 'the day after tomorrow', 'tomorrow', 'today', 'yesterday',
  'last weekend', 'this weekend', 'last week', 'this week', 'next week', 'last month', 'this month',
  'last {month}', 'last {weekday}', 'next {weekday}', 'this {weekday}',
  'in {month}', 'of {month}', 'on {weekday}',
] as const
export type Phrase = typeof PHRASES[number]

export type DateLanguage = {
  /** everyday words that tell a question is in this language; none that English has too, and no date words */
  tells: string
  /** from January */
  months: string[]
  /** read only beside a number ("12 oct") */
  shortMonths: string[]
  /** from Sunday */
  weekdays: string[]
  /** one to fifteen */
  numbers: string[]
  /** minute, hour, day, week */
  units: [string, string, string, string]
  /** {part}: a part of the day after a day ("ayer por la tarde"), dropped as the range is the whole day */
  part: string
  /** before a date phrase: from then until today */
  since: string
  /** before a weekday: every week, or someone's name, so no one date */
  every: string
  /** months and weekdays that mean something else too: never read on their own, like "may" in English */
  notAlone: string
  /** months and weekdays that are also first names: written like a name, they need a word like "in" or "last" */
  alsoNames: string
  /** left out of the phrases for meaning something else too, but a date to the parser the command bar uses in this language:
   * there it is one only as the whole search */
  ambiguous?: string
  phrases: Record<Phrase, string[]>
}

const es: DateLanguage = {
  tells: 'qué cuál cuáles quién quiénes cómo cuándo dónde el la los las un una de del en con por para sobre y se nos hemos hicimos dijo dijeron decidimos hablamos acordamos pasó fue mis nuestro nuestra reunión reuniones notas resumen decisiones tareas pendientes',
  months: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'sep?tiembre', 'octubre', 'noviembre', 'diciembre'],
  shortMonths: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept?', 'oct', 'nov', 'dic'],
  weekdays: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
  numbers: ['una?', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince'],
  units: ['minutos?', 'horas?', 'días?', 'semanas?'],
  part: ' (?:por|en|a) la (?:mañana|tarde|noche)| al mediodía',
  since: 'desde|a partir(?: de)?',
  every: 'los|cada',
  notAlone: 'mayo',
  alsoNames: 'abril|julio|domingo',
  ambiguous: 'mañana',
  phrases: {
    'from {month} {day} to {month2} {day2}': ['(?:(?:del?|desde el) )?{day} de {month} (?:al?|hasta el) {day2} de {month2}(?: del? {year})?'],
    'from {month} {day} to {day2}': ['(?:(?:del?|desde el) )?{day} (?:al?|hasta el) {day2} de {month}(?: del? {year})?'],
    'from {weekday} to {weekday2}': ['(?:del?|desde el) {weekday} (?:al?|hasta el) {weekday2}'],
    '{month} {day} {year}': ['(?:el )?{day}(?: de)? {month}(?: del?)? {year}'],
    '{month} {day}': ['(?:el )?{day}(?: de)? {month}', '(?:el )?primero de {month}'],
    'in {month} {year}': ['(?:(?:en|durante|de) )?{month}(?: del?)? {year}'],
    'since {n} {unit} ago': ['desde hace {n} {unit}'],
    'the last {n} {unit}': ['(?:(?:en|durante|de) )?(?:l[oa]s |est[oa]s )?(?:últim[oa]s|pasad[oa]s) {n} {unit}', '(?:(?:en|durante|de) )?(?:l[oa]s )?{n} (?:últim[oa]s|pasad[oa]s) {unit}'],
    '{n} {unit} ago': ['hace {n} {unit}', '{n} {unit} atrás'],
    'in {n} {unit}': ['dentro de {n} {unit}'],
    '2 days ago': ['ante(?:s de )?ayer', 'antier'],
    'the day after tomorrow': ['pasado mañana'],
    // "mañana" alone is also "morning"
    tomorrow: ['mañana (?:por|en|a) la (?:mañana|tarde|noche)', 'mañana (?:temprano|al mediodía)', '(?:para|hasta) mañana'],
    today: ['hoy{part}', '(?:en )?esta (?:mañana|tarde|noche)'],
    yesterday: ['ayer{part}', 'anoche'],
    'last weekend': ['(?:el )?(?:fin de semana pasado|(?:pasado|último) fin de semana)'],
    'this weekend': ['este fin de semana'],
    'last week': ['(?:la )?semana (?:pasada|anterior)', '(?:la )?pasada semana', '(?:la )?última semana(?! de {anymonth})'],
    'this week': ['esta(?: misma)? semana'],
    'next week': ['(?:la )?próxima semana', '(?:la )?semana (?:próxima|que viene)'],
    'last month': ['(?:el )?mes (?:pasado|anterior)', '(?:el )?pasado mes(?! de {anymonth})', '(?:el )?último mes'],
    'this month': ['este(?: mismo)? mes'],
    'last {month}': ['{month} pasado', '(?:el )?pasado (?:mes de )?{month}'],
    'last {weekday}': ['(?:el )?{weekday} pasado{part}', '(?:el )?(?:pasado|último) {weekday}{part}'],
    'next {weekday}': ['(?:el )?próximo {weekday}{part}', '(?:el )?{weekday} (?:próximo|que viene)'],
    'this {weekday}': ['este {weekday}{part}'],
    'in {month}': ['(?:en|durante)(?: el mes de)? {month}', '(?:el|del) mes de {month}'],
    'of {month}': ['de {month}'],
    'on {weekday}': ['(?:el|del) {weekday}{part}'],
  },
}

const de: DateLanguage = {
  tells: 'wer wie wann wo warum welche welcher welches der die das dem des ein eine einen und oder für über von vom zu zum zur im ist sind haben hatte wurde wurden ich wir uns unser unsere mein meine meinen sagte gesagt besprochen entschieden beschlossen passiert gab es nicht zusammenfassung fasse besprechung besprechungen termine notizen entscheidungen aufgaben',
  months: ['januar|jänner', 'februar|feber', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'],
  shortMonths: ['jan', 'feb', 'mär|mrz', 'apr', 'mai', 'jun', 'jul', 'aug', 'sept?', 'okt', 'nov', 'dez'],
  weekdays: ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag|sonnabend'],
  numbers: ['ein(?:e[mnr]?)?', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn'],
  units: ['minuten?', 'stunden?', 'tag(?:en?)?', 'wochen?'],
  part: ' ?(?:früh|morgen|vormittag|mittag|nachmittag|abend|nacht)',
  since: 'seit(?: de[mr])?|ab(?: dem)?',
  every: 'jede[mnr]?|frau|herrn?',
  notAlone: 'mai',
  alsoNames: 'juni|juli|august',
  ambiguous: 'morgen|hier',
  phrases: {
    'from {month} {day} to {month2} {day2}': ['(?:vom |von )?{day}\\.? {month} bis(?: zum)? {day2}\\.? {month2}'],
    'from {month} {day} to {day2}': ['(?:vom |von )?{day}\\.? bis(?: zum)? {day2}\\.? {month}'],
    'from {weekday} to {weekday2}': ['(?:(?:vom|von) )?{weekday} bis(?: zum)? {weekday2}'],
    '{month} {day} {year}': ['(?:(?:am|vom|den|dem) )?{day}\\.? {month} {year}'],
    '{month} {day}': ['(?:(?:am|vom|den|dem) )?{day}\\.? {month}'],
    'in {month} {year}': ['(?:(?:im|in|vom|von) )?{month} {year}'],
    'since {n} {unit} ago': ['seit {n} {unit}'],
    'the last {n} {unit}': ['(?:(?:in|während) )?(?:de[nr] |die |diese[nr]? )?(?:letzte|vergangene|vorige)[nr]? {n} {unit}'],
    '{n} {unit} ago': ['vor {n} {unit}'],
    'in {n} {unit}': ['in {n} {unit}'],
    '2 days ago': ['vorgestern{part}'],
    'the day after tomorrow': ['übermorgen'],
    // "Morgen" alone is also "morning"
    tomorrow: ['morgen (?:früh|vormittag|mittag|nachmittag|abend)', '(?:für|bis|ab) morgen'],
    today: ['heute{part}', '(?:an )?diese[mnr] (?:morgen|vormittag|mittag|nachmittag|abend)', 'heutige[mnrs]?'],
    yesterday: ['gestern{part}', 'gestrige[mnrs]?'],
    'last weekend': ['(?:am )?(?:letzte|vergangene|vorige)[ns]? wochenende'],
    'this weekend': ['(?:an )?diese[ms] wochenende'],
    'last week': ['(?:(?:in )?der )?(?:letzte|vergangene|vorige|vorherige)[nr]? woche(?! (?:im|des|vom) {anymonth}s?)', 'vorwoche'],
    'this week': ['(?:in )?dieser? woche'],
    'next week': ['(?:(?:in )?der )?(?:nächste|kommende)[nr]? woche'],
    'last month': ['(?:im |des )?(?:letzte|vergangene|vorige|vorherige)[nmrs]? monats?', 'vormonat'],
    'this month': ['(?:in )?diese[mnrs] monats?'],
    'last {month}': ['(?:im )?(?:letzte|vergangene|vorige)[nmr] {month}'],
    'last {weekday}': ['(?:am )?(?:letzte|vergangene|vorige)[nmr] {weekday}{part}'],
    'next {weekday}': ['(?:am )?(?:nächste|kommende)[nmr] {weekday}{part}'],
    'this {weekday}': ['(?:an )?diese[mnr] {weekday}{part}'],
    'in {month}': ['(?:im|in|vom|während des)(?: monat)? {month}'],
    'of {month}': ['von {month}'],
    'on {weekday}': ['(?:am|vom) {weekday}{part}'],
  },
}

const fr: DateLanguage = {
  tells: 'quoi que quel quelle quels quelles qui quand où pourquoi est ce le la les un une des du de au aux et avec sur dans pour nous vous avons ont été était dit parlé décidé passé mes nos notre réunion réunions résumé résume décisions tâches',
  months: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  shortMonths: ['janv?', 'févr?', 'mar', 'avr', 'mai', 'juin', 'juil', 'aoû', 'sept?', 'oct', 'nov', 'déc'],
  weekdays: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'],
  numbers: ['une?', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze'],
  units: ['minutes?', 'heures?', 'jours?', 'semaines?'],
  part: " (?:au )?(?:matin|midi|soir)| (?:en |dans l')?après(?: |-)?midi",
  since: 'depuis|à partir(?: de)?|dès',
  every: 'le|les|chaque',
  notAlone: 'mars|mai',
  alsoNames: 'avril',
  phrases: {
    'from {month} {day} to {month2} {day2}': ["(?:du |de )?{day}(?:er)? {month} (?:au|à|jusqu'au) {day2} {month2}"],
    'from {month} {day} to {day2}': ["(?:du |de )?{day}(?:er)? (?:au|à|jusqu'au) {day2} {month}"],
    'from {weekday} to {weekday2}': ["(?:du|de) {weekday} (?:au|à|jusqu'à|jusqu'au) {weekday2}"],
    '{month} {day} {year}': ['(?:(?:le|du|au) )?{day}(?:er)? {month} {year}'],
    '{month} {day}': ['(?:(?:le|du|au) )?{day}(?:er)? {month}'],
    'in {month} {year}': ["(?:(?:en|de|durant|pendant) |d')?{month} {year}"],
    'since {n} {unit} ago': ['depuis {n} {unit}'],
    'the last {n} {unit}': ['(?:(?:au cours des|dans les|durant les|pendant les|sur les|ces|les|des) )?{n} (?:derni(?:er|ère)s|passée?s) {unit}', '(?:(?:au cours des|dans les|durant les|pendant les|sur les|ces|les|des) )?derni(?:er|ère)s {n} {unit}'],
    '{n} {unit} ago': ['(?:il )?y a {n} {unit}'],
    'in {n} {unit}': ['dans {n} {unit}'],
    '2 days ago': ['avant(?: |-)?hier{part}'],
    'the day after tomorrow': ['après(?: |-)?demain'],
    tomorrow: ['demain{part}'],
    today: ["aujourd(?:'| )?hui", 'ce (?:matin|midi|soir)', 'cet(?:te)? après(?: |-)?midi'],
    yesterday: ['hier{part}'],
    'last weekend': ['(?:le )?week(?: |-)?end (?:dernier|passé)', '(?:le )?dernier week(?: |-)?end'],
    'this weekend': ['ce week(?: |-)?end'],
    'last week': ['(?:la )?semaine (?:dernière|passée|précédente)', "(?:la )?dernière semaine(?! (?:de |d'){anymonth})"],
    'this week': ['cette semaine'],
    'next week': ['(?:la )?semaine prochaine', '(?:la )?prochaine semaine'],
    'last month': ['(?:le |au |du )?mois (?:dernier|passé|précédent)', '(?:le |au |du )?dernier mois'],
    'this month': ['ce mois(?:(?: |-)ci)?'],
    'last {month}': ['(?:en )?{month} (?:dernier|passé)'],
    'last {weekday}': ['(?:le )?{weekday} (?:dernier|passé){part}'],
    'next {weekday}': ['(?:le )?{weekday} prochain{part}'],
    'this {weekday}': ['ce {weekday}{part}'],
    'in {month}': ['(?:en|durant|pendant|courant) {month}', "(?:au|du|le) mois (?:de |d'){month}"],
    'of {month}': ["(?:de |d'){month}"],
    'on {weekday}': ['de {weekday}{part}'],
  },
}

// "segunda", "quinta" and so on are also "second", "fifth": a day only with "feira", or where no noun follows
const feira = (word: string) => `${word}(?: |-)feira|${word}(?= ?(?:$|[?!.,;:)])| (?:passada|que vem|sobre|com|(?:de|pela) manhã|à (?:tarde|noite)|(?:a|à|até) (?:segunda|terça|quarta|quinta|sexta|sábado))(?: |-|$|[?!.,;:)]))`

const pt: DateLanguage = {
  tells: 'quê que qual quais quem como quando onde o uma de do da dos das em na nos nas com por para sobre e foi foram temos fizemos disse disseram decidimos falamos combinamos aconteceu meu meus minha minhas nosso nossa reunião reuniões notas resumo resuma decisões tarefas pendências',
  months: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
  shortMonths: ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'],
  weekdays: ['domingo', feira('segunda'), feira('terça'), feira('quarta'), feira('quinta'), feira('sexta'), 'sábado'],
  numbers: ['uma?', 'dois|duas', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', '(?:qu|c)atorze', 'quinze'],
  units: ['minutos?', 'horas?', 'dias?', 'semanas?'],
  part: ' (?:de|pela) manhã| (?:à|de|pela) (?:tarde|noite)| ao meio(?: |-)dia',
  since: 'desde(?: [ao])?|a partir(?: d[aeo])?',
  every: 'todos os|todo|toda|cada|aos',
  notAlone: 'maio|segunda|terça|quarta|quinta|sexta',
  // "marco" is March without its accent, or Marco
  alsoNames: 'abril|marco|domingo',
  phrases: {
    'from {month} {day} to {month2} {day2}': ['(?:(?:de|do dia|desde) )?{day} de {month} (?:até o dia|até|ao dia|ao?) {day2} de {month2}(?: de {year})?'],
    'from {month} {day} to {day2}': ['(?:(?:de|do dia|desde) )?{day} (?:até o dia|até|ao dia|ao?) {day2} de {month}(?: de {year})?'],
    'from {weekday} to {weekday2}': ['(?:d[aeo]|desde(?: [ao])?) {weekday} (?:até(?: [ao])?|a|à|ao) {weekday2}'],
    '{month} {day} {year}': ['(?:(?:no |do )?dia |em )?{day}º?(?: de)? {month}(?: de)? {year}'],
    '{month} {day}': ['(?:(?:no |do )?dia |em )?{day}º?(?: de)? {month}', '(?:(?:no |do )?dia |em )?primeiro de {month}'],
    'in {month} {year}': ['(?:(?:em|durante|de) )?{month}(?: de)? {year}'],
    'since {n} {unit} ago': ['desde há {n} {unit}'],
    'the last {n} {unit}': ['(?:(?:durante )?[nd]?[oa]s )?(?:últim[oa]s|passad[oa]s) {n} {unit}', '(?:(?:durante )?[nd]?[oa]s )?{n} últim[oa]s {unit}'],
    '{n} {unit} ago': ['(?:há|faz) {n} {unit}(?: atrás)?', '{n} {unit} atrás'],
    'in {n} {unit}': ['(?:daqui a|dentro de) {n} {unit}'],
    '2 days ago': ['ante(?:s de )?ontem{part}'],
    'the day after tomorrow': ['depois de amanhã'],
    tomorrow: ['amanhã{part}'],
    today: ['hoje{part}', '(?:n?esta|n?essa) (?:manhã|tarde|noite)'],
    yesterday: ['ontem{part}'],
    'last weekend': ['(?:[nd]?o )?(?:fim de semana passado|(?:último|passado) fim de semana)'],
    'this weekend': ['(?:[nd]?este|[nd]?esse) fim de semana'],
    'last week': ['(?:[nd]?a )?semana (?:passada|anterior)', '(?:[nd]?a )?(?:última|passada) semana(?! de {anymonth})'],
    'this week': ['(?:[nd]?esta|[nd]?essa) semana'],
    'next week': ['(?:[nd]?a )?próxima semana', '(?:[nd]?a )?semana (?:que vem|seguinte)'],
    'last month': ['(?:[nd]?o )?mês (?:passado|anterior)', '(?:[nd]?o )?(?:último|passado) mês'],
    'this month': ['(?:[nd]?este|[nd]?esse) mês'],
    'last {month}': ['(?:em )?{month} passado', '(?:em |[nd]?o )?último {month}'],
    'last {weekday}': ['(?:[nd]?[ao] )?{weekday} passad[ao]{part}', '(?:[nd]?[ao] )?últim[ao] {weekday}{part}'],
    'next {weekday}': ['(?:[nd]?[ao] )?próxim[ao] {weekday}{part}', '(?:[nd]?[ao] )?{weekday} que vem'],
    'this {weekday}': ['(?:[nd]?est[ae]|[nd]?ess[ae]) {weekday}{part}'],
    'in {month}': ['(?:em|durante)(?: o mês de)? {month}', '[nd]?o mês de {month}'],
    'of {month}': ['de {month}'],
    'on {weekday}': ['(?:n[ao]|d[ao]) {weekday}{part}'],
  },
}

const it: DateLanguage = {
  tells: 'che cosa quale quali quando perché il lo la gli le un una di del della dei delle nel nella con sul sulla e è sono abbiamo hanno stato detto deciso parlato successo mio miei mie nostro nostra riunione riunioni appunti riassunto riassumi decisioni attività',
  months: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
  shortMonths: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'sett?', 'ott', 'nov', 'dic'],
  weekdays: ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'],
  numbers: ['un[ao]?', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci', 'undici', 'dodici', 'tredici', 'quattordici', 'quindici'],
  units: ['minut[oi]', 'or[ae]', 'giorn[oi]', 'settiman[ae]'],
  part: ' (?:mattina|pomeriggio|sera|notte)',
  since: '(?:a partire )?(?:da|dal|dalla)',
  every: 'il|la|i|le|del|della|ogni',
  notAlone: 'maggio',
  alsoNames: 'aprile|domenica',
  phrases: {
    'from {month} {day} to {month2} {day2}': ["(?:dal |dall'){day} {month} (?:al |all'|fino al |fino all'){day2} {month2}"],
    'from {month} {day} to {day2}': ["(?:dal |dall'){day} (?:al |all'|fino al |fino all'){day2} {month}"],
    'from {weekday} to {weekday2}': ['(?:da|dal|dalla) {weekday} (?:a|al|alla|fino a) {weekday2}'],
    '{month} {day} {year}': ["(?:(?:il|del|al) |(?:l|dell)')?{day}º? {month} {year}"],
    '{month} {day}': ["(?:(?:il|del|al) |(?:l|dell)')?{day}º? {month}", '(?:il |del )?primo {month}'],
    'in {month} {year}': ['(?:(?:a|in|di|durante) )?{month}(?: del)? {year}'],
    'since {n} {unit} ago': ['da {n} {unit}'],
    'the last {n} {unit}': ['(?:(?:negli|nelle|degli|delle|gli|le) )?(?:ultim[ie]|scors[ie]) {n} {unit}', '(?:(?:nei|nelle|dei|delle|i|le) )?{n} ultim[ie] {unit}'],
    '{n} {unit} ago': ['{n} {unit} fa'],
    'in {n} {unit}': ['(?:tra|fra) {n} {unit}'],
    '2 days ago': ["(?:l')?altro ?ieri", 'avantieri', "ieri l'altro"],
    'the day after tomorrow': ['dopo ?domani'],
    tomorrow: ['domani{part}', 'domattina'],
    today: ['oggi{part}', 'sta(?:mattina|mane|mani|sera)', 'quest(?:a mattina|a sera|o pomeriggio)'],
    yesterday: ['ieri{part}'],
    'last weekend': ["(?:(?:il|nel|del) |(?:l|nell|dell)')?(?:week(?: |-)?end|fine settimana) (?:scorso|passato)", "(?:(?:lo|nello|dello) |(?:l|nell|dell)')?(?:scorso|ultimo) (?:week(?: |-)?end|fine settimana)"],
    'this weekend': ['questo (?:week(?: |-)?end|fine settimana)'],
    'last week': ['(?:(?:la|nella|della) )?settimana (?:scorsa|passata|precedente)', "(?:(?:la|nella|della) |(?:l|nell|dell)')?(?:scorsa|ultima) settimana(?! di {anymonth})"],
    'this week': ['(?:in )?questa settimana'],
    'next week': ['(?:(?:la|nella|della) )?(?:prossima settimana|settimana prossima)'],
    'last month': ['(?:(?:il|nel|del) )?mese (?:scorso|passato|precedente)', "(?:(?:lo|nello|dello) |(?:l|nell|dell)')?(?:scorso|ultimo) mese"],
    'this month': ['(?:in )?questo mese'],
    'last {month}': ['(?:a |in )?{month} scorso', '(?:lo |nello )?scorso {month}'],
    'last {weekday}': ['{weekday} (?:scors[ao]|passat[ao]){part}', "(?:(?:lo|la) |l')?(?:scors[ao]|ultim[ao]) {weekday}{part}"],
    'next {weekday}': ['{weekday} prossim[ao]{part}', '(?:il |la )?prossim[ao] {weekday}{part}'],
    'this {weekday}': ['quest[ao] {weekday}{part}'],
    'in {month}': ['(?:a|in|ad|durante) {month}', '(?:nel|del|il) mese di {month}'],
    'of {month}': ['di {month}'],
    'on {weekday}': ['di {weekday}{part}'],
  },
}

const nl: DateLanguage = {
  tells: 'wat wie hoe wanneer waar waarom welke het een en van voor op aan bij om zijn hebben heeft hebt werd werden ik wij ons onze mijn zei zeiden gezegd besproken besloten afgesproken gebeurd gebeurde ging er niet samenvatting vergadering vergaderingen notities besluiten beslissingen de',
  months: ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'],
  shortMonths: ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sept?', 'okt', 'nov', 'dec'],
  weekdays: ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'],
  numbers: ['een|één', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien', 'elf', 'twaalf', 'dertien', 'veertien', 'vijftien'],
  units: ['minu(?:ut|ten)', 'u(?:ur|ren)', 'dag(?:en)?', 'we(?:ek|ken)'],
  part: ' ?(?:ochtend|morgen|middag|namiddag|avond|nacht)',
  since: 'sinds|vanaf',
  every: 'elke|iedere',
  notAlone: 'mei',
  alsoNames: 'juni|juli|augustus',
  ambiguous: 'morgen|hier|over .+',
  phrases: {
    'from {month} {day} to {month2} {day2}': ['(?:van |vanaf )?{day} {month} (?:tot en met|t/m|tot) {day2} {month2}'],
    'from {month} {day} to {day2}': ['(?:van |vanaf )?{day} (?:tot en met|t/m|tot) {day2} {month}'],
    'from {weekday} to {weekday2}': ['(?:van |vanaf )?{weekday} (?:tot en met|t/m|tot) {weekday2}'],
    '{month} {day} {year}': ['(?:(?:op|van) )?{day} {month} {year}'],
    '{month} {day}': ['(?:(?:op|van) )?{day} {month}'],
    'in {month} {year}': ['(?:(?:in|van|tijdens) )?{month} {year}'],
    'since {n} {unit} ago': ['(?:al )?sinds {n} {unit}(?: geleden)?'],
    'the last {n} {unit}': ['(?:(?:in|tijdens) )?(?:de )?(?:afgelopen|laatste|voorbije|vorige) {n} {unit}'],
    '{n} {unit} ago': ['{n} {unit} geleden'],
    // "over een week" is also "about a week": only where the question ends
    'in {n} {unit}': ['over {n} {unit}(?= ?(?:$|[?!.,]))'],
    '2 days ago': ['eergisteren{part}'],
    'the day after tomorrow': ['overmorgen'],
    // "morgen" alone is also "morning"
    tomorrow: ['morgen ?(?:vroeg|ochtend|middag|namiddag|avond)', '(?:voor|tot|vanaf) morgen'],
    today: ['vandaag', 'van(?:morgen|ochtend|middag|avond)', 'deze (?:morgen|ochtend|middag|avond)'],
    yesterday: ['gister(?:en)?{part}'],
    'last weekend': ['(?:in )?(?:het )?(?:afgelopen|vorige?|laatste) weekend'],
    'this weekend': ['(?:in )?dit weekend'],
    'last week': ['(?:de )?(?:vorige|afgelopen|voorbije|verleden) week', '(?:de )?laatste week(?! van {anymonth})'],
    'this week': ['(?:in )?deze week'],
    'next week': ['(?:de )?(?:volgende|komende) week'],
    'last month': ['(?:de )?(?:vorige|afgelopen|voorbije|verleden|laatste) maand'],
    'this month': ['(?:in )?deze maand'],
    'last {month}': ['(?:in )?(?:afgelopen|vorige) {month}'],
    'last {weekday}': ['(?:op )?(?:afgelopen|vorige|laatste|verleden) {weekday}{part}'],
    'next {weekday}': ['(?:op )?(?:volgende|komende|aanstaande) {weekday}{part}'],
    'this {weekday}': ['deze {weekday}{part}'],
    'in {month}': ['(?:in|tijdens)(?: de maand)? {month}'],
    'of {month}': ['van {month}'],
    'on {weekday}': ['(?:op|van) {weekday}{part}'],
  },
}

export const LANGUAGES: Record<string, DateLanguage> = { es, de, fr, pt, it, nl }
