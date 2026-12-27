import { describe, expect, it } from 'vitest'
import { englishDates } from '../src/shared/dateWords'
import { parseFilters } from '../src/main/library/filters'
import { parseSearchQuery } from '../src/shared/searchQuery'

// Wednesday 4 November 2026, 15:30 local time
const now = new Date(2026, 10, 4, 15, 30).getTime()
const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime()

/** the ranges Ask uses: from its own rules, and with the beta, from the search's reader first (as agentTools does) */
const ranges = (question: string, names: string[] = [], locale = 'en-GB') => {
  const { from, to } = parseFilters(question, { now, names, locale })
  const rules = from === undefined ? undefined : [from, to]
  const date = parseSearchQuery(question, { now: new Date(now), locale, language: 'en', since: true, anyLanguage: true, names }).date
  return { rules, search: date ? [date.start, date.end] : rules }
}
/** what the command bar reads, with the app in a language */
const APP_LANGUAGES = ['en', 'es', 'de', 'fr', 'pt-BR', 'it', 'nl', 'ja', 'ko']
const bar = (query: string, language: string, names: string[] = [], locale = 'en-GB') => {
  const { date, dateSpan, words, jumpAt } = parseSearchQuery(query, { now: new Date(now), locale, language, anyLanguage: true, names })
  return { range: date && [date.start, date.end], marked: dateSpan && query.slice(dateSpan.start, dateSpan.end), words, jumpAt }
}

// each phrase, and other ways of saying it, separated by |
const PHRASES: Record<string, Record<string, string>> = {
  es: {
    today: 'hoy | esta mañana | esta tarde | esta noche | hoy por la mañana',
    yesterday: 'ayer | ayer por la tarde | anoche',
    '2 days ago': 'anteayer | antes de ayer | hace 2 días | hace dos días | dos días atrás',
    'the day after tomorrow': 'pasado mañana',
    tomorrow: 'mañana por la mañana | para mañana',
    'this week': 'esta semana | en esta semana',
    'last week': 'la semana pasada | la última semana | la pasada semana | la semana anterior',
    'next week': 'la próxima semana | la semana que viene',
    'this month': 'este mes',
    'last month': 'el mes pasado | el último mes | el mes anterior',
    'this weekend': 'este fin de semana',
    'last weekend': 'el fin de semana pasado | el último fin de semana',
    'the last 3 days': 'en los últimos 3 días | los últimos tres días | durante los pasados 3 días | los 3 últimos días',
    'the last 2 weeks': 'las últimas 2 semanas | en las últimas dos semanas',
    '1 weeks ago': 'hace una semana',
    '2 hours ago': 'hace dos horas',
    'in 3 days': 'dentro de 3 días',
    'since 3 days ago': 'desde hace 3 días',
    'on Monday': 'el lunes | lunes | del lunes | el lunes por la mañana',
    'on Wednesday': 'el miércoles | miércoles',
    'on Saturday': 'el sábado',
    'last Wednesday': 'el miércoles pasado | el pasado miércoles | el último miércoles',
    'next Monday': 'el próximo lunes | el lunes que viene',
    'this Friday': 'este viernes',
    'since Monday': 'desde el lunes | desde lunes | a partir del lunes',
    'since yesterday': 'desde ayer',
    'since last week': 'desde la semana pasada',
    'in October': 'en octubre | de octubre | octubre | durante octubre | en el mes de octubre',
    'in September': 'en septiembre | en setiembre',
    'last October': 'octubre pasado | el pasado octubre',
    'since October': 'desde octubre',
    'in October 2025': 'en octubre de 2025 | octubre 2025',
    'October 12': 'el 12 de octubre | 12 octubre | 12 oct',
    'May 1': 'el 1 de mayo | el primero de mayo',
    'since October 5': 'desde el 5 de octubre',
    'October 12 2025': 'el 12 de octubre de 2025',
    'from October 5 to October 12': 'del 5 al 12 de octubre | del 5 de octubre al 12 de octubre',
    'from Monday to Wednesday': 'del lunes al miércoles | de lunes a miércoles',
  },
  de: {
    today: 'heute | heute Morgen | heute früh | heute Nachmittag | heute Abend | diesen Morgen',
    yesterday: 'gestern | gestern Morgen | gestern Abend | gestrigen',
    '2 days ago': 'vorgestern | vor 2 Tagen | vor zwei Tagen',
    'the day after tomorrow': 'übermorgen',
    tomorrow: 'morgen früh | morgen Nachmittag | für morgen',
    'this week': 'diese Woche | in dieser Woche',
    'last week': 'letzte Woche | in der letzten Woche | letzter Woche | vorige Woche | vergangene Woche',
    'next week': 'nächste Woche | kommende Woche',
    'this month': 'diesen Monat | in diesem Monat',
    'last month': 'letzten Monat | im letzten Monat | im vergangenen Monat | vorigen Monat',
    'this weekend': 'dieses Wochenende | an diesem Wochenende',
    'last weekend': 'letztes Wochenende | am letzten Wochenende',
    'the last 3 days': 'in den letzten 3 Tagen | die letzten drei Tage | in den vergangenen 3 Tagen',
    'the last 2 weeks': 'in den letzten 2 Wochen | die letzten zwei Wochen',
    '1 weeks ago': 'vor einer Woche',
    '2 hours ago': 'vor zwei Stunden',
    'in 3 days': 'in 3 Tagen',
    'since 3 days ago': 'seit 3 Tagen',
    'on Monday': 'am Montag | Montag | vom Montag | Montagmorgen | am Montag Morgen',
    'on Wednesday': 'am Mittwoch | Mittwoch',
    'on Saturday': 'am Samstag | am Sonnabend',
    'last Wednesday': 'letzten Mittwoch | am letzten Mittwoch | vergangenen Mittwoch',
    'next Monday': 'nächsten Montag | am kommenden Montag',
    'this Friday': 'diesen Freitag',
    'since Monday': 'seit Montag | seit dem Montag',
    'since yesterday': 'seit gestern',
    'since last week': 'seit letzter Woche | seit der letzten Woche',
    'in October': 'im Oktober | Oktober | vom Oktober | im Monat Oktober',
    'in March': 'im März | im Maerz',
    'last October': 'letzten Oktober | im letzten Oktober',
    'since October': 'seit Oktober',
    'in October 2025': 'im Oktober 2025 | Oktober 2025',
    'October 12': 'am 12. Oktober | 12. Oktober | am 12 Oktober | 12. Okt.',
    'May 1': 'am 1. Mai',
    'since October 5': 'seit dem 5. Oktober',
    'October 12 2025': 'am 12. Oktober 2025',
    'from October 5 to October 12': 'vom 5. bis 12. Oktober | vom 5. Oktober bis zum 12. Oktober',
    'from Monday to Wednesday': 'von Montag bis Mittwoch',
  },
  fr: {
    today: "aujourd'hui | aujourd’hui | ce matin | cet après-midi | ce soir",
    yesterday: 'hier | hier soir | hier matin | hier après-midi',
    '2 days ago': 'avant-hier | avant hier | il y a 2 jours | il y a deux jours',
    'the day after tomorrow': 'après-demain',
    tomorrow: 'demain | demain matin',
    'this week': 'cette semaine',
    'last week': 'la semaine dernière | la semaine passée | la dernière semaine',
    'next week': 'la semaine prochaine',
    'this month': 'ce mois-ci | ce mois',
    'last month': 'le mois dernier | le mois passé | au dernier mois',
    'this weekend': 'ce week-end | ce weekend',
    'last weekend': 'le week-end dernier | le weekend passé',
    'the last 3 days': 'les 3 derniers jours | ces trois derniers jours | au cours des 3 derniers jours',
    'the last 2 weeks': 'les 2 dernières semaines | ces deux dernières semaines',
    '1 weeks ago': 'il y a une semaine',
    '2 hours ago': 'il y a deux heures',
    'in 3 days': 'dans 3 jours',
    'since 3 days ago': 'depuis 3 jours',
    'on Monday': 'lundi | lundi matin | de lundi',
    'on Wednesday': 'mercredi | de mercredi',
    'on Saturday': 'samedi',
    'last Wednesday': 'mercredi dernier | mercredi passé',
    'next Monday': 'lundi prochain',
    'this Friday': 'ce vendredi',
    'since Monday': 'depuis lundi | à partir de lundi',
    'since yesterday': 'depuis hier',
    'since last week': 'depuis la semaine dernière',
    'in October': "en octobre | octobre | d'octobre | au mois d'octobre",
    'in August': 'en août | en aout',
    'last October': 'octobre dernier | en octobre dernier',
    'since October': 'depuis octobre',
    'in October 2025': 'en octobre 2025',
    'October 12': 'le 12 octobre | 12 octobre | 12 oct.',
    'May 1': 'le 1er mai',
    'since October 5': 'depuis le 5 octobre',
    'October 12 2025': 'le 12 octobre 2025',
    'from October 5 to October 12': 'du 5 au 12 octobre | du 5 octobre au 12 octobre',
    'from Monday to Wednesday': 'de lundi à mercredi | du lundi au mercredi',
  },
  pt: {
    today: 'hoje | hoje de manhã | esta manhã | esta tarde | nesta noite',
    yesterday: 'ontem | ontem à noite | ontem à tarde',
    '2 days ago': 'anteontem | antes de ontem | há 2 dias | há dois dias | dois dias atrás | faz dois dias',
    'the day after tomorrow': 'depois de amanhã',
    tomorrow: 'amanhã | amanhã de manhã',
    'this week': 'esta semana | nesta semana | essa semana',
    'last week': 'na semana passada | a última semana | semana passada | na semana anterior',
    'next week': 'na próxima semana | semana que vem',
    'this month': 'este mês | neste mês',
    'last month': 'no mês passado | no último mês | mês passado',
    'this weekend': 'este fim de semana | neste fim de semana',
    'last weekend': 'no fim de semana passado | no último fim de semana',
    'the last 3 days': 'nos últimos 3 dias | os últimos três dias | nos 3 últimos dias',
    'the last 2 weeks': 'nas últimas 2 semanas | nas últimas duas semanas',
    '1 weeks ago': 'há uma semana | uma semana atrás',
    '2 hours ago': 'há duas horas',
    'in 3 days': 'daqui a 3 dias',
    'since 3 days ago': 'desde há 3 dias',
    'on Monday': 'na segunda-feira | na segunda | segunda-feira | segunda feira | da segunda-feira | na segunda de manhã',
    'on Wednesday': 'na quarta-feira | na quarta',
    'on Saturday': 'no sábado | sábado',
    'last Wednesday': 'na quarta-feira passada | na quarta passada | na última quarta-feira | quarta passada',
    'next Monday': 'na próxima segunda-feira | segunda que vem',
    'this Friday': 'nesta sexta-feira | esta sexta',
    'since Monday': 'desde segunda-feira | desde a segunda-feira | a partir de segunda-feira',
    'since yesterday': 'desde ontem',
    'since last week': 'desde a semana passada',
    'in October': 'em outubro | de outubro | outubro | no mês de outubro',
    'in March': 'em março | em marco | de março | março',
    'last October': 'outubro passado | em outubro passado',
    'since October': 'desde outubro',
    'in October 2025': 'em outubro de 2025',
    'October 12': 'em 12 de outubro | no dia 12 de outubro | 12 de outubro | 12 out',
    'May 1': 'no dia 1º de maio | em primeiro de maio',
    'since October 5': 'desde 5 de outubro',
    'October 12 2025': 'em 12 de outubro de 2025',
    'from October 5 to October 12': 'de 5 a 12 de outubro | de 5 de outubro a 12 de outubro',
    'from Monday to Wednesday': 'de segunda a quarta | de segunda-feira a quarta-feira',
  },
  it: {
    today: 'oggi | stamattina | questa mattina | questo pomeriggio | stasera | oggi pomeriggio',
    yesterday: 'ieri | ieri sera | ieri mattina',
    '2 days ago': "l'altro ieri | l’altro ieri | altroieri | 2 giorni fa | due giorni fa",
    'the day after tomorrow': 'dopodomani',
    tomorrow: 'domani | domani mattina | domattina',
    'this week': 'questa settimana | in questa settimana',
    'last week': "la settimana scorsa | la scorsa settimana | nell'ultima settimana | la settimana passata",
    'next week': 'la prossima settimana | la settimana prossima',
    'this month': 'questo mese',
    'last month': "il mese scorso | lo scorso mese | nell'ultimo mese",
    'this weekend': 'questo weekend | questo fine settimana',
    'last weekend': 'lo scorso weekend | il fine settimana scorso',
    'the last 3 days': 'negli ultimi 3 giorni | gli ultimi tre giorni',
    'the last 2 weeks': 'nelle ultime 2 settimane | le ultime due settimane',
    '1 weeks ago': 'una settimana fa',
    '2 hours ago': 'due ore fa',
    'in 3 days': 'tra 3 giorni | fra tre giorni',
    'since 3 days ago': 'da 3 giorni',
    'on Monday': 'lunedì | di lunedì | lunedì mattina',
    'on Wednesday': 'mercoledì',
    'on Saturday': 'sabato',
    'last Wednesday': 'mercoledì scorso | lo scorso mercoledì',
    'next Monday': 'lunedì prossimo | il prossimo lunedì',
    'this Friday': 'questo venerdì',
    'since Monday': 'da lunedì | a partire da lunedì',
    'since yesterday': 'da ieri',
    'since last week': 'dalla settimana scorsa | dalla scorsa settimana',
    'in October': 'a ottobre | in ottobre | ottobre | di ottobre | nel mese di ottobre',
    'in May': 'a maggio',
    'last October': 'ottobre scorso | lo scorso ottobre',
    'since October': 'da ottobre',
    'in October 2025': 'a ottobre 2025 | ottobre del 2025',
    'October 12': 'il 12 ottobre | 12 ottobre | 12 ott',
    'May 1': 'il 1º maggio | il primo maggio',
    'October 8': "l'8 ottobre",
    'since October 5': 'dal 5 ottobre',
    'October 12 2025': 'il 12 ottobre 2025',
    'from October 5 to October 12': 'dal 5 al 12 ottobre | dal 5 ottobre al 12 ottobre',
    'from Monday to Wednesday': 'da lunedì a mercoledì',
  },
  nl: {
    today: 'vandaag | vanmorgen | vanochtend | vanmiddag | vanavond | deze ochtend',
    yesterday: 'gisteren | gisteravond | gisterochtend | gisteren middag',
    '2 days ago': 'eergisteren | 2 dagen geleden | twee dagen geleden',
    'the day after tomorrow': 'overmorgen',
    tomorrow: 'morgenochtend | morgen vroeg | voor morgen',
    'this week': 'deze week | in deze week',
    'last week': 'vorige week | afgelopen week | de laatste week',
    'next week': 'volgende week | komende week',
    'this month': 'deze maand',
    'last month': 'vorige maand | afgelopen maand | de laatste maand',
    'this weekend': 'dit weekend',
    'last weekend': 'vorig weekend | afgelopen weekend | het laatste weekend',
    'the last 3 days': 'de afgelopen 3 dagen | in de laatste drie dagen',
    'the last 2 weeks': 'de afgelopen 2 weken | de laatste twee weken',
    '1 weeks ago': 'een week geleden | één week geleden',
    '2 hours ago': 'twee uur geleden',
    'in 3 days': 'over 3 dagen',
    'since 3 days ago': 'sinds 3 dagen',
    'on Monday': 'op maandag | maandag | van maandag | maandagochtend',
    'on Wednesday': 'op woensdag | woensdag',
    'on Saturday': 'zaterdag',
    'last Wednesday': 'afgelopen woensdag | vorige woensdag',
    'next Monday': 'volgende maandag | aanstaande maandag',
    'this Friday': 'deze vrijdag',
    'since Monday': 'sinds maandag | vanaf maandag',
    'since yesterday': 'sinds gisteren',
    'since last week': 'sinds vorige week',
    'in October': 'in oktober | oktober | van oktober | tijdens oktober',
    'in March': 'in maart',
    'last October': 'afgelopen oktober | vorige oktober',
    'since October': 'sinds oktober',
    'in October 2025': 'in oktober 2025',
    'October 12': 'op 12 oktober | 12 oktober | 12 okt',
    'May 1': 'op 1 mei',
    'since October 5': 'sinds 5 oktober',
    'October 12 2025': 'op 12 oktober 2025',
    'from October 5 to October 12': 'van 5 tot 12 oktober | van 5 oktober tot en met 12 oktober',
    'from Monday to Wednesday': 'van maandag tot woensdag | van maandag t/m woensdag',
  },
}
const ASK: Record<string, string> = { es: '¿Qué decidimos sobre precios', de: 'Welche Entscheidungen gab es', fr: 'Quelles décisions avons-nous prises', pt: 'O que decidimos', it: 'Che cosa abbiamo deciso', nl: 'Wat hebben wij besloten' }
const unaccented = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '')

describe.each(Object.keys(PHRASES))('dates in %s', (language) => {
  const cases = Object.entries(PHRASES[language]).flatMap(([english, said]) => said.split(' | ').map((s) => [s.trim(), english]))
  it.each(cases)('"%s" is "%s"', (said, english) => {
    const want = ranges(`What did we decide ${english}?`)
    expect(want.rules ?? want.search).toBeDefined()
    const question = `${ASK[language]} ${said}?`
    for (const q of [question, unaccented(question), question.normalize('NFD'), question.toUpperCase(), question.toLowerCase()]) expect(ranges(q), q).toEqual(want)
  })
  it.each(cases)('the command bar marks "%s" and covers the days Ask does', (said) => {
    for (const as of [(s: string) => s, unaccented, (s: string) => s.normalize('NFD')]) for (const app of ['en', language, 'ja']) {
      const phrase = as(said), q = `${as(ASK[language])} ${phrase}?`, got = bar(q, app)
      expect(got.range, `${q} (${app})`).toEqual(ranges(q).search)
      expect(phrase).toContain(got.marked)
    }
  })
})

it.each(['en-US', 'en-GB', 'ar-EG'])('a week is the same days in Ask and the command bar in the region of %s', (locale) => {
  const first = { 'en-US': day(2026, 10, 1), 'en-GB': day(2026, 10, 2), 'ar-EG': day(2026, 9, 31) }[locale]!
  const from = (days: number) => { const d = new Date(first); return day(d.getFullYear(), d.getMonth(), d.getDate() + days) }
  const said = [['last week', 'this week'], ['la semana pasada', 'esta semana'], ['letzte Woche', 'diese Woche'], ['la semaine dernière', 'cette semaine'], ['semana passada', 'esta semana'], ['la settimana scorsa', 'questa settimana'], ['vorige week', 'deze week']]
  for (const [last, current] of said) for (const [q, range] of [[last, [from(-7), from(0)]], [current, [from(0), from(7)]]] as const) {
    expect(ranges(q, [], locale), q).toEqual({ rules: range, search: range })
    // the app's language doesn't change the region's week
    for (const app of APP_LANGUAGES) if (q !== said[0][0] && q !== said[0][1] || app === 'en') expect(bar(q, app, [], locale).range, `${q} (${app})`).toEqual(range)
  }
})

describe('the command bar', () => {
  it('leaves only what to search for, without the word that joins the date to it', () => {
    expect(bar('notas de la semana pasada', 'en')).toMatchObject({ marked: 'de la semana pasada', words: ['notas'] })
    expect(bar('Standup letzte Woche', 'en')).toMatchObject({ marked: 'letzte Woche', words: ['standup'] })
    expect(bar('budget en octobre', 'en')).toMatchObject({ marked: 'en octobre', words: ['budget'] })
  })
  it('offers to go to a single day, as in English', () => {
    expect(bar('ayer', 'en').jumpAt).toBe(day(2026, 10, 3))
    expect(bar('la semana pasada', 'en').jumpAt).toBeUndefined()
  })
  it('reads English as before', () => {
    for (const q of ['standup nov 10', '10 nov', '10 nov 2025 at 3pm', 'since 10 nov', 'jun 8 - 10', '10 - 12 nov', '10/11', 'last week', 'past 3 days', 'last friday', 'in october', 'October', 'october roadmap', 'since October 5', 'may I ask', 'sunday standup', '3 out of 5', '5 out', '4 set', '2 ago', 'Mardi Gras plan', 'Marco 5', 'Freitag contract']) {
      expect(parseSearchQuery(q, { now: new Date(now), locale: 'en-GB', language: 'en', anyLanguage: true }), q).toEqual(parseSearchQuery(q, { now: new Date(now), locale: 'en-GB', language: 'en' }))
    }
  })
  it('still reads all that the parser of the app\'s language does', () => {
    const cases: Record<string, string[]> = {
      de: ['5. - 12. Oktober', '5.-12. Oktober 2025', '5.10.2026', 'am 5. Oktober um 10 Uhr', 'Montag - Mittwoch', 'Montag, 2. November', 'morgen um 10', 'morgen', 'Planung gestern', 'Mo'],
      es: ['5 - 12 octubre', '5-12 de octubre', 'ayer a las 10', 'lunes 2 de noviembre', 'mañana', '10/11'],
      fr: ['5 - 12 octobre', 'lundi 2 novembre', 'hier soir', 'réunion hier'],
      'pt-BR': ['5 - 12 outubro', 'segunda', 'ontem à noite'],
      it: ['5 - 12 ottobre', 'lunedì 2 novembre', 'Domenica'],
      nl: ['5 - 12 oktober', 'maandag 2 november', 'morgen', 'over een week'],
      ja: ['昨日', '会議 昨日'], ru: ['вчера'],
    }
    for (const [language, queries] of Object.entries(cases)) for (const q of queries) {
      const before = parseSearchQuery(q, { now: new Date(now), locale: 'en-GB', language })
      expect(before.date, q).toBeDefined()
      expect(parseSearchQuery(q, { now: new Date(now), locale: 'en-GB', language, anyLanguage: true }), q).toEqual(before)
    }
  })
  it('reads a word that is a date in one language and not in the app\'s by the app\'s', () => {
    for (const language of ['de', 'nl']) expect(bar('hier', language).range).toBeUndefined()
    expect(bar('hier', 'fr').range).toEqual([day(2026, 10, 3), day(2026, 10, 4)])
    expect(bar("Qu'avons-nous décidé hier ?", 'de').range).toEqual([day(2026, 10, 3), day(2026, 10, 4)])
  })
})

it('reads a range written with a dash, or with its year', () => {
  for (const q of ['5 - 12 octubre', '5.-12. Oktober', '5–12 octobre', '5-12 de outubro', '5 - 12 ottobre', '5-12 oktober']) expect(ranges(q).search, q).toEqual([day(2026, 9, 5), day(2026, 9, 13)])
  for (const q of ['del 5 al 12 de octubre de 2025', 'de 5 a 12 de outubro de 2025', '5.-12. Oktober 2025', 'du 5 au 12 octobre 2025']) expect(ranges(q).search, q).toEqual([day(2025, 9, 5), day(2025, 9, 13)])
})

describe('words that are not dates, or not only', () => {
  const none = (question: string, names: string[] = []) => {
    expect(englishDates(question, names)).toBe(question)
    expect(ranges(question, names)).toEqual({ rules: undefined, search: undefined })
    for (const app of APP_LANGUAGES) expect(bar(question, app, names).range, `${question} (${app})`).toBeUndefined()
  }
  it('Spanish', () => {
    none('¿Qué hicimos por la mañana?')
    none('¿Qué se dijo sobre mañana?')
    none('¿Qué dijo Julio sobre la propuesta?')
    none('¿Cuál es la propuesta de Julio?')
    none('¿Qué dijo Domingo?')
    none('¿Qué hacemos los lunes?')
    none('la segunda reunión de la mañana')
    expect(ranges('¿Qué pasó en julio?').rules).toEqual([day(2026, 6, 1), day(2026, 7, 1)])
    expect(ranges('¿Qué dijo Julio el domingo?').rules).toEqual([day(2026, 10, 1), day(2026, 10, 2)])
    // the last week of October is not last week
    expect(ranges('¿Qué pasó en la última semana de octubre?').rules).toEqual([day(2026, 9, 1), day(2026, 10, 1)])
  })
  it('German', () => {
    for (const morgen of ['Morgen', 'morgen', 'MORGEN']) none(`Was wurde über ${morgen} gesagt?`)
    none('Was haben wir am Morgen besprochen?')
    none('Guten Morgen, wie ist der Stand?')
    none('Was besprechen wir jeden Montag?')
    none('Was wurde mit Frau Montag besprochen?')
    none('Was hat Mai Nguyen gesagt und entschieden?')
    // this morning and yesterday morning are not tomorrow
    expect(ranges('Was haben wir heute Morgen besprochen?').rules).toEqual([day(2026, 10, 4), day(2026, 10, 5)])
    expect(ranges('Was haben wir gestern Morgen besprochen?').rules).toEqual([day(2026, 10, 3), day(2026, 10, 4)])
    expect(ranges('Was haben wir letzte Woche im Büro besprochen?').rules).toEqual([day(2026, 9, 26), day(2026, 10, 2)])
  })
  it('French', () => {
    none('Que fait-on le lundi ?')
    none('Quel est le budget de la mission Mars ?')
    none('Quelle est la proposition de Avril ?')
    expect(ranges('Que dit le compte rendu de mars ?').rules).toEqual([day(2026, 2, 1), day(2026, 3, 1)])
  })
  it('Portuguese', () => {
    none('O que decidimos na segunda reunião?')
    none('Qual foi a quinta proposta?')
    none('Qual é a proposta de Marco?')
    none('O que foi dito pela manhã?')
    expect(ranges('O que decidimos na segunda sobre a segunda proposta?').rules).toEqual([day(2026, 10, 2), day(2026, 10, 3)])
  })
  it('Italian', () => {
    none('Che cosa facciamo il lunedì?')
    none('Che cosa ha detto Domenica?')
    none('Non abbiamo mai deciso la data?')
    expect(ranges('Che cosa abbiamo deciso domenica?').rules).toEqual([day(2026, 10, 1), day(2026, 10, 2)])
  })
  it('Dutch', () => {
    for (const morgen of ['Morgen', 'morgen']) none(`Wat is er ${morgen} besproken?`)
    none('Goede morgen, hoe gaat het?')
    none('Wat bespreken wij elke maandag?')
    none('Wat zei Mei over het plan?')
    none('Wat zeiden ze over een week vakantie?')
  })
  it('a name from the meetings is not a date', () => {
    none('Was sagte Freitag über das Budget?', ['Anna Freitag'])
    none('¿Qué dijo Hoy sobre el plan?', ['Chris Hoy'])
    expect(ranges('¿Qué decidimos hoy?', ['Chris Hoy']).rules).toEqual([day(2026, 10, 4), day(2026, 10, 5)])
  })
})

it('leaves English as it is, foreign names and words included', () => {
  for (const q of ['What did Domingo say about the Hoy contract?', 'did Avril reply?', 'Summarize El Domingo project', 'JP Morgen notes','What did Ayer say in October?', 'Freitag contract', 'Mardi Gras plan', 'the Cinco de Mayo budget', 'budget 12 September', 'plan in August', 'notes from April 3', 'What did we say this morning?', 'the Heute launch', 'may I see the budget?', '']) expect(englishDates(q)).toBe(q)
})

it('takes the date words out of what is searched for and keeps the rest', () => {
  const f = (q: string) => parseFilters(q, { now, names: ['Ana López'] })
  expect(f('¿Qué dijo Ana de los precios la semana pasada?')).toMatchObject({ people: ['Ana López'], rest: '¿Qué dijo Ana de los precios?' })
  expect(f('Was haben wir letzte Woche über Preise entschieden?').rest).toBe('Was haben wir über Preise entschieden?')
})

it('reads a phrase on its own, or beside a few words', () => {
  for (const q of ['Ayer', 'gestern?', 'hier', 'ontem', 'ieri', 'Gisteren']) expect(ranges(q).rules).toEqual([day(2026, 10, 3), day(2026, 10, 4)])
  expect(ranges('Roadmap letzte Woche').rules).toEqual([day(2026, 9, 26), day(2026, 10, 2)])
})
