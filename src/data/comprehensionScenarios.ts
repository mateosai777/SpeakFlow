import type { ComprehensionStep } from '../types/learning';

/**
 * Short, natural scenes for the comprehension loop.
 * The learner hears English once (optionally slowed), then answers two
 * meaning questions in Polish or English — grammar is irrelevant here.
 */
export const COMPREHENSION_SCENARIOS: ComprehensionStep[] = [
  {
    kind: 'comprehension',
    id: 'hotel',
    titlePl: 'Recepcja hotelowa',
    scenarioEn:
      "Good evening, welcome to the Riverside Hotel. Your room is on the fourth floor, and breakfast is served from seven to ten in the morning. The lift is just around the corner. If you need anything, please dial zero.",
    questions: [
      {
        id: 'hotel-q1',
        questionPl: 'Na którym piętrze jest pokój?',
        keywords: ['czwart', 'four', '4', 'fourth'],
        answerHintPl: 'Na czwartym piętrze.',
      },
      {
        id: 'hotel-q2',
        questionPl: 'Do której podają śniadanie?',
        keywords: ['dziesi', 'ten', '10', 'seven', 'siódm', '7'],
        answerHintPl: 'Od siódmej do dziesiątej.',
      },
    ],
  },
  {
    kind: 'comprehension',
    id: 'cafe',
    titlePl: 'Zamówienie w kawiarni',
    scenarioEn:
      "Hi, can I get a large flat white with oat milk and one blueberry muffin? I'm sitting outside by the window. Could you bring the coffee first? I'm in a bit of a hurry because my train leaves at half past two.",
    questions: [
      {
        id: 'cafe-q1',
        questionPl: 'Co zamawia klient do kawy?',
        keywords: ['muffin', 'babeczk', 'ciastk', 'borówk', 'blueberry'],
        answerHintPl: 'Babeczkę z borówkami.',
      },
      {
        id: 'cafe-q2',
        questionPl: 'O której odjeżdża pociąg?',
        keywords: ['wpół', 'drugiej', 'half past two', '2:30', '14:30', 'drug'],
        answerHintPl: 'O wpół do trzeciej (14:30).',
      },
    ],
  },
  {
    kind: 'comprehension',
    id: 'airport',
    titlePl: 'Lotnisko',
    scenarioEn:
      "Attention passengers: flight BA two one seven to London has been delayed by forty minutes due to bad weather. Boarding will now start at gate twelve at six fifteen. Please keep your passport and boarding pass ready.",
    questions: [
      {
        id: 'airport-q1',
        questionPl: 'Dlaczego lot jest opóźniony?',
        keywords: ['pogod', 'weather', 'deszcz', 'burz', 'zła pogoda'],
        answerHintPl: 'Z powodu złej pogody.',
      },
      {
        id: 'airport-q2',
        questionPl: 'Z którego wyjścia jest boarding?',
        keywords: ['dwunast', 'twelve', '12', 'gate'],
        answerHintPl: 'Z wyjścia numer dwanaście.',
      },
    ],
  },
  {
    kind: 'comprehension',
    id: 'doctor',
    titlePl: 'Wizyta u lekarza',
    scenarioEn:
      "So, you've had a sore throat for three days and a mild fever since yesterday. I'll prescribe an antibiotic and some lozenges. Take the tablets twice a day after meals, and come back if the fever lasts more than five days.",
    questions: [
      {
        id: 'doctor-q1',
        questionPl: 'Jak długo boli gardło?',
        keywords: ['trzy', 'three', '3 dni', 'trzech'],
        answerHintPl: 'Od trzech dni.',
      },
      {
        id: 'doctor-q2',
        questionPl: 'Jak często brać tabletki?',
        keywords: ['dwa', 'twice', 'dwie', 'rano i wieczór', 'po jedzeniu'],
        answerHintPl: 'Dwa razy dziennie, po posiłkach.',
      },
    ],
  },
  {
    kind: 'comprehension',
    id: 'office',
    titlePl: 'Spotkanie w pracy',
    scenarioEn:
      "The client wants the new version by Friday, but the design team is still waiting for the final logo. We'll move the review to Thursday at eleven so everyone has time. Please send your slides to Marta before Wednesday afternoon.",
    questions: [
      {
        id: 'office-q1',
        questionPl: 'Kiedy jest review?',
        keywords: ['czwart', 'thursday', 'jedenast', 'eleven', '11'],
        answerHintPl: 'W czwartek o jedenastej.',
      },
      {
        id: 'office-q2',
        questionPl: 'Do kiedy wysłać slajdy?',
        keywords: ['środ', 'wednesday', 'wtorek', 'przed środ'],
        answerHintPl: 'Do środy po południu.',
      },
    ],
  },
  {
    kind: 'comprehension',
    id: 'rent',
    titlePl: 'Wynajem mieszkania',
    scenarioEn:
      "The flat is on the third floor with a balcony and a small kitchen. The rent is one thousand two hundred euros a month, plus electricity. The deposit is equal to two months' rent, and the contract starts on the first of September.",
    questions: [
      {
        id: 'rent-q1',
        questionPl: 'Ile wynosi czynsz?',
        keywords: ['tysiąc', 'dwanaście', '1200', 'one thousand', 'dwieście'],
        answerHintPl: '1200 euro miesięcznie.',
      },
      {
        id: 'rent-q2',
        questionPl: 'Od kiedy obowiązuje umowa?',
        keywords: ['wrze', 'september', 'pierwsz', 'first'],
        answerHintPl: 'Od pierwszego września.',
      },
    ],
  },
];
