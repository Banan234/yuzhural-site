import { CABLE_APPLICATIONS } from '../shared/cableApplications.js';
import {
  isExactCatalogSearch,
  normalizeCatalogSearchText,
  searchCatalogProducts,
} from '../shared/catalogSearch.js';
import { getVerifiedCatalogApplication } from './catalogEnrichment.js';

const heatingCategories = [
  { slug: 'kabeli-nagrevatelnye', title: 'Нагревательные кабели' },
];
const roofHeatingQuestions =
  'Уточните длину желобов и труб, материал кровли и участки образования наледи.';
const profibusQuestions =
  'Уточните тип шины, параметры сегмента, способ прокладки и требования взрывозащиты.';

const tasks = [
  {
    key: 'sockets',
    label: 'Розетки',
    service: 'power',
    query:
      /розет(?:ка|ки|ок|ку|кам|ках|очный|очная|очные|очных)(?:\s+групп[а-я]*)?/g,
    evidence: /розеточн[а-я]*\s+(?:групп|лини|цеп)/,
    questions: 'Уточните нагрузку, напряжение и способ прокладки.',
  },
  {
    key: 'lighting',
    label: 'Освещение',
    service: 'power',
    query: /освещени[еяю]|светильник(?:и|ов|а)?/g,
    evidence: /освещени|осветительн[а-я]*\s+(?:лини|сет|цеп)/,
    questions: 'Уточните мощность, длину линии и условия прокладки.',
  },
  {
    key: 'ground',
    label: 'Прокладка в грунте',
    service: 'power',
    query:
      /(?:в|под)\s+земл(?:ю|е|ей)|(?:в\s+)?грунт(?:е|а)?|подземн[а-я]*\s+прокладк[а-я]*/g,
    evidence:
      /(?:в\s+(?:[а-я]+\s+){0,2}грунт(?:е|ах)|грунтовый оптический кабель)/,
    questions:
      'Уточните, как пройдёт трасса: напрямую в грунте или в защитной трубе.',
  },
  {
    key: 'ethernet',
    label: 'Ethernet и локальная сеть',
    service: 'network',
    query: /ethernet|интернет(?:а|у)?|локальн[а-я]*\s+сет[а-я]*/g,
    evidence:
      /локальн[а-я]*\s+сет|структурированн[а-я]*\s+кабельн[а-я]*\s+(?:систем|сет)|ethernet/,
  },
  {
    key: 'video',
    label: 'Видеонаблюдение',
    service: 'network',
    query: /видеонаблюдени[еяю]|видеокамер[а-я]*|камер[а-я]*\s+наблюдения/g,
    evidence: /видеонаблюдени|видеокамер|аналогов[а-я]*\s+камер/,
    questions: 'Уточните тип камеры, интерфейс, питание и длину линии.',
  },
  {
    key: 'fire',
    label: 'Пожарная сигнализация',
    service: 'fire',
    query: /пожарн[а-я]*\s+сигнализаци[а-я]*|опс/g,
    evidence:
      /пожарн[а-я]*\s+сигнализаци|противопожарн[а-я]*\s+автоматики и сигнализации/,
  },
  {
    key: 'security',
    label: 'Охранная сигнализация',
    service: 'fire',
    query: /охранн[а-я]*\s+сигнализаци[а-я]*/g,
    evidence: /охранн[а-я]*\s+сигнализаци/,
  },
  {
    key: 'rs485',
    label: 'Интерфейс RS‑485',
    service: 'control',
    query: /(?:rs|рс)[ -]?485/g,
    evidence: /rs[ -]?485/,
  },
  {
    key: 'motion',
    label: 'Подвижные механизмы',
    service: 'motion',
    query: /(?:по|пере)движн[а-я]*\s+(?:машин[а-я]*\s+и\s+)?механизм[а-я]*/g,
    evidence: /(?:по|пере)движн[а-я]*\s+(?:машин[а-я]*\s+и\s+)?механизм/,
  },
  {
    key: 'pipe-heating',
    label: 'Обогрев труб',
    categories: heatingCategories,
    query:
      /(?:электро)?обогрев[а-я]*\s+(?:водопроводн[а-я]*\s+)?(?:труб[а-я]*|водопровод[а-я]*)|водопровод[а-я]*\s+от\s+замерзания|греющ[а-я]*\s+кабел[а-я]*\s+(?:для|на)\s+(?:труб[а-я]*|водопровод[а-я]*)/g,
    evidence: /обогрев[а-я]*\s+[^.]*трубопровод/,
    questions:
      'Уточните диаметр и материал трубы, длину, теплоизоляцию и место монтажа кабеля.',
  },
  {
    key: 'roof-heating',
    label: 'Обогрев кровли',
    categories: heatingCategories,
    query:
      /(?:(?:электро)?обогрев[а-я]*|антиобледенени[ея]|греющ[а-я]*\s+кабел[а-я]*\s+(?:для|на))\s+(?:кровл[а-я]*|крыш[а-я]*)/g,
    evidence: /(?:обогрев|защит[а-я]*)\s+(?:[^.]*\s+)?кровл/,
    questions: roofHeatingQuestions,
  },
  {
    key: 'drain-heating',
    label: 'Обогрев водостоков',
    categories: heatingCategories,
    query:
      /(?:(?:(?:электро)?обогрев[а-я]*|антиобледенени[ея]|греющ[а-я]*\s+кабел[а-я]*\s+(?:для|на))\s+)?(?:водосток[а-я]*|водосточн[а-я]*\s+(?:труб|желоб)[а-я]*)/g,
    evidence: /(?:обогрев|защит[а-я]*)\s+(?:[^.]*\s+)?(?:водосток|водосточн)/,
    questions: roofHeatingQuestions,
  },
  {
    key: 'floor-heating',
    label: 'Тёплый пол',
    categories: heatingCategories,
    query:
      /тепл[а-я]*\s+пол(?:а|у|ом|е)?|(?:электро)?обогрев[а-я]*\s+(?:бетонн[а-я]*\s+)?пол(?:а|ов|у|е)?/g,
    evidence: /обогрев[а-я]*\s+бетонн[а-я]*\s+пол/,
    questions:
      'Уточните площадь, покрытие, способ монтажа и требуемую мощность обогрева.',
  },
  {
    key: 'submersible-pump',
    label: 'Погружной насос',
    categories: [
      { slug: 'kabel-vodopogr', title: 'Водопогружные кабели' },
      { slug: 'provoda-vyvodnye', title: 'Выводные провода' },
    ],
    query:
      /(?:погружн[а-я]*|скважинн[а-я]*)\s+насос[а-я]*|насос[а-я]*\s+(?:для\s+)?скважин[а-я]*/g,
    evidence: /погружн[а-я]*\s+(?:насос|(?:электро)?двигател[а-я]*\s+насос)/,
    questions:
      'Уточните модель насоса, напряжение, ток, глубину погружения и тип жидкости.',
  },
  {
    key: 'thermocouple',
    label: 'Подключение термопар',
    categories: [{ slug: 'kabeli-termoparny', title: 'Термопарные кабели' }],
    query: /(?:подключени[ея]\s+)?термопар[а-я]*|термокомпенсационн[а-я]*/g,
    evidence: /термопар/,
    questions:
      'Уточните тип и градуировку термопары, температуру трассы и необходимость экрана.',
  },
  {
    key: 'overhead-power',
    label: 'Воздушные линии электропередачи',
    categories: [
      { slug: 'provoda-neizolirovannye', title: 'Неизолированные провода' },
    ],
    query:
      /воздушн[а-я]*\s+лини[а-я]*\s+электропередач[а-я]*|(?:воздушн[а-я]*\s+)?лэп|вл(?:и)?/g,
    evidence: /воздушн[а-я]*\s+лини[а-я]*\s+электропередач/,
    questions:
      'Уточните напряжение, длину пролёта и требуемое проектом исполнение провода.',
  },
  {
    key: 'telephone',
    label: 'Телефонная связь',
    categories: [{ slug: 'kabeli-svyazi', title: 'Кабели связи' }],
    query:
      /телефони[яию]|телефонн[а-я]*\s+(?:связ[а-я]*|лини[а-я]*|сет[а-я]*|кабел[а-я]*)|телефон[а-я]*/g,
    evidence: /телефон/,
    questions: 'Уточните число пар, тип линии и способ прокладки.',
  },
  {
    key: 'lift',
    label: 'Подвижная кабина лифта',
    categories: [{ slug: 'kabel-upravleniya', title: 'Кабели управления' }],
    query: /лифт(?:а|ов|е|у)?|лифтов[а-я]*\s+(?:кабин[а-я]*|кабел[а-я]*)/g,
    evidence: /движущ[а-я]*\s+кабин[а-я]*\s+лифт/,
    questions:
      'Уточните модель лифта, схему подключения, длину подвеса и требования изготовителя.',
  },
  {
    key: 'fiber',
    label: 'Волоконно-оптическая связь',
    categories: [
      { slug: 'optovolokonnye-kabeli', title: 'Оптоволоконные кабели' },
    ],
    // The common search normalizer folds the suffix ЛС to LS.
    query:
      /воls|оптоволокн[а-я]*|оптоволоконн[а-я]*(?:\s+(?:связ[а-я]*|лини[а-я]*|кабел[а-я]*))?|волоконно[ -]оптическ[а-я]*(?:\s+(?:связ[а-я]*|лини[а-я]*|кабел[а-я]*))?/g,
    evidence:
      /волоконно[ -]оптическ|оптическ[а-я]*\s+(?:кабел|лини|трасс|связ|сердечник)/,
    questions:
      'Уточните тип и число волокон, способ прокладки и требования к механической защите.',
  },
  {
    key: 'ship',
    label: 'Судовое электрооборудование',
    categories: [{ slug: 'kabeli-sudovye', title: 'Судовые кабели' }],
    query:
      /судов[а-я]*\s+(?:кабел[а-я]*|электрооборудовани[а-я]*|проводк[а-я]*)|судн(?:о|а|ов|е)|корабл(?:ь|я|ей|е)/g,
    evidence:
      /судов[а-я]*\s+(?:электрооборудован|установ|электрическ|цеп|оборудован|силов|лини)/,
    questions:
      'Уточните назначение цепи, способ монтажа и требования классификационного общества.',
  },
  {
    key: 'mining',
    label: 'Шахтные линии и оборудование',
    categories: [{ slug: 'kabeli-shakhtnye', title: 'Шахтные кабели' }],
    query:
      /шахт[а-я]*\s+(?:кабел[а-я]*|оборудовани[а-я]*|трасс[а-я]*)|шахт(?:а|ы|у|е|ах)?/g,
    evidence: /шахт/,
    questions:
      'Уточните тип цепи и оборудования, движение кабеля и требования проекта по взрывозащите.',
  },
  {
    key: 'microphone',
    label: 'Микрофонные линии',
    categories: [{ slug: 'kabeli-svyazi', title: 'Кабели связи' }],
    query: /микрофонн[а-я]*\s+(?:лини[а-я]*|кабел[а-я]*)|микрофон[а-я]*/g,
    evidence: /микрофон/,
    questions:
      'Уточните тип подключения, разъёмы, длину линии и требования к экрану.',
  },
  {
    key: 'rolling-stock',
    label: 'Подвижной состав',
    service: 'rail',
    query: /подвижн[а-я]*\s+состав[а-я]*|локомотив[а-я]*|тепловоз[а-я]*/g,
    evidence: /подвижн[а-я]*\s+состав|тепловоз/,
  },
  {
    key: 'rail-signaling',
    label: 'Железнодорожная сигнализация и автоматика',
    categories: [
      {
        slug: 'signalno-blokirovochnye',
        title: 'Кабель для сигнализации и блокировки',
      },
    ],
    query:
      /железнодорожн[а-я]*\s+(?:сигнализаци[а-я]*|автоматик[а-я]*|блокировк[а-я]*)|сцб/g,
    evidence: /железнодорожн[а-я]*\s+(?:сигнализаци|автоматик|блокировк)/,
    questions:
      'Уточните назначение цепи СЦБ, число пар, условия трассы и требования проекта.',
  },
  {
    key: 'automation',
    label: 'Промышленная автоматика',
    service: 'control',
    query: /(?:промышленн[а-я]*\s+)?автоматик[аеуи]|кипиа/g,
    evidence:
      /промышленн[а-я]*\s+автоматик|шкаф[а-я]*\s+автоматик|систем[а-я]*\s+автоматизаци/,
  },
  {
    key: 'intercom',
    label: 'Домофон',
    service: 'network',
    query: /домофон[а-я]*/g,
    evidence: /домофон/,
    questions:
      'Уточните модель домофона, схему подключения, длину и способ прокладки.',
  },
  {
    key: 'profibus-pa',
    label: 'Шина PROFIBUS PA',
    service: 'control',
    query: /profibus[ -]+pa/g,
    evidence: /profibus[ -]+pa(?![a-z0-9])/,
    questions: profibusQuestions,
  },
  {
    key: 'profibus-dp',
    label: 'Шина PROFIBUS DP',
    service: 'control',
    query: /profibus[ -]+dp/g,
    evidence: /profibus[ -]+dp(?![a-z0-9])/,
    questions: profibusQuestions,
  },
  {
    key: 'profibus',
    label: 'Шина PROFIBUS',
    service: 'control',
    query: /profibus/g,
    evidence: /profibus/,
    questions: profibusQuestions,
  },
  {
    key: 'foundation-fieldbus',
    label: 'Шина Foundation Fieldbus H1',
    service: 'control',
    query: /foundation[ -]+fieldbus(?:[ -]+h1)?/g,
    evidence: /foundation[ -]+fieldbus\s+h1/,
    questions: profibusQuestions,
  },
].map((task) => ({
  ...task,
  query: new RegExp(
    `(?<![а-яa-z0-9])(?:${task.query.source})(?![а-яa-z0-9])`,
    'g'
  ),
}));

const applications = new Map(
  CABLE_APPLICATIONS.map((application) => [application.key, application])
);
const evidenceByProduct = new WeakMap();
const resultsByCatalog = new WeakMap();

// Candidate rule for stationary indoor power circuits only. The final socket
// circuit depends on load and installation. No maker-specific specs are copied.
// 2026-11-29, AKZ, “Описание” (exact round 3×2.5):
// https://alkz.tatar/product/kabel-silovoj-vvg-nga-ls-3x25/
// KKZ catalogue, pp. 8–9, “Применение” (round/flat ВВГнг(А)-LS):
// https://kcab.ru/wp-content/uploads/2025/03/KKZ_catalog_2025-.pdf
function isSocketCandidate(product, application) {
  return (
    product.catalogCategorySlug === 'silovoy-kabel' &&
    product.designationDecoded.familyRecordId === 'family-0001' &&
    product.cores === 3 &&
    product.crossSection === 2.5 &&
    /^ввг(?:\s*[- ]?\s*п)?(?:\s+3х2\.5(?:\s+п)?)?\s*[- ]?\s*нг\(а\)\s*-?\s*ls(?:\s+3х2\.5)?$/.test(
      normalizeCatalogSearchText(product.sourceName)
    ) &&
    /питающие линии зданий|стационарн[а-я]*\s+(?:силов[а-я]*\s+)?(?:лини|установ)/.test(
      application
    )
  );
}

function taskEvidence(product) {
  if (evidenceByProduct.has(product)) return evidenceByProduct.get(product);
  const application = normalizeCatalogSearchText(
    getVerifiedCatalogApplication(product)
  );
  const matches = new Map();
  if (application) {
    for (const task of tasks) {
      if (task.key === 'ground' && /обогрев|нагрев/.test(application)) continue;
      if (task.key === 'ethernet' && /thick ethernet/.test(application))
        continue;
      if (task.key === 'automation' && /противопожарн/.test(application))
        continue;
      if (task.evidence.test(application)) matches.set(task.key, 2);
      else if (
        task.key === 'sockets' &&
        isSocketCandidate(product, application)
      )
        matches.set(task.key, 1);
    }
  }
  evidenceByProduct.set(product, matches);
  return matches;
}

export function searchCatalogByTask(items, search) {
  if (typeof search !== 'string' || search.length > 256) return null;
  const text = normalizeCatalogSearchText(search);
  const selected = [];
  let remainder = text;
  for (const task of tasks) {
    const updated = remainder.replace(task.query, ' ');
    if (updated !== remainder) selected.push(task);
    remainder = updated;
  }
  if (!selected.length || isExactCatalogSearch(items, search)) return null;
  let cache = resultsByCatalog.get(items);
  if (!cache) resultsByCatalog.set(items, (cache = new Map()));
  if (cache.has(text)) return cache.get(text);

  remainder = remainder
    .replace(
      /(?<![а-яa-z0-9])(?:кабел(?:ь|я|и)|провод(?:а)?|для|нужен|нужна|какой|какая|какие|найти|подобрать|купить|и|по|прокладк[аиу]|подключени[ея])(?=$|[^а-яa-z0-9])/g,
      ' '
    )
    .replace(/^[\s,;:]+|[\s,;:]+$/g, '')
    .replace(/\s+/g, ' ');
  const scores = new Map();
  // A negation or either/or request needs clarification rather than a positive match.
  if (!/(?:^|\s)(?:не|или|кроме)(?:\s|$)/.test(remainder)) {
    for (const product of searchCatalogProducts(items, remainder)) {
      const evidence = taskEvidence(product);
      if (selected.every((task) => evidence.has(task.key))) {
        scores.set(
          product,
          selected.reduce((sum, task) => sum + evidence.get(task.key), 0)
        );
      }
    }
  }

  const categoryLinks = selected.flatMap(
    (task) => task.categories || applications.get(task.service).categories
  );
  const result = {
    items: [...scores.keys()].sort(
      (a, b) =>
        scores.get(b) - scores.get(a) ||
        Number(b.stock > 0) - Number(a.stock > 0)
    ),
    task: {
      label: selected.map(({ label }) => label).join(' · '),
      questions: [
        ...new Set(
          selected.map(
            (task) => task.questions || applications.get(task.service).questions
          )
        ),
      ],
      categories: [
        ...new Map(categoryLinks.map((link) => [link.slug, link])).values(),
      ],
    },
  };
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(text, result);
  return result;
}
