import {
  UserPreferences,
  PhraseItem,
  ScenarioItem,
  CustomTopicItem,
  DailyStats,
  ConversationSession,
  ExaminerLevel,
  ExaminerThresholdsMap,
  StrictnessThresholdConfig,
  EnglishLevel,
} from '../types';
import { ALL_PHRASES, getPhraseLevel } from '../data';
import { DEFAULT_APPEARANCE } from './appearance';

export const DEFAULT_EXAMINER_THRESHOLDS: ExaminerThresholdsMap = {
  low: {
    greenMin: 65,
    yellowMin: 50,
    minStt: 55,
  },
  medium: {
    greenMin: 80,
    yellowMin: 50,
    minStt: 70,
  },
  high: {
    greenMin: 95,
    yellowMin: 60,
    minStt: 85,
  },
};

export function sanitizeThresholdConfig(
  cfg: Partial<StrictnessThresholdConfig> | undefined,
  fallback: StrictnessThresholdConfig
): StrictnessThresholdConfig {
  const rawGreen = typeof cfg?.greenMin === 'number' && Number.isFinite(cfg.greenMin)
    ? Math.round(cfg.greenMin)
    : fallback.greenMin;
  const rawYellow = typeof cfg?.yellowMin === 'number' && Number.isFinite(cfg.yellowMin)
    ? Math.round(cfg.yellowMin)
    : fallback.yellowMin;
  const rawStt = typeof cfg?.minStt === 'number' && Number.isFinite(cfg.minStt)
    ? Math.round(cfg.minStt)
    : fallback.minStt;

  const greenMin = Math.max(20, Math.min(100, rawGreen));
  const yellowMin = Math.max(5, Math.min(greenMin - 5, rawYellow));
  const minStt = Math.max(30, Math.min(99, rawStt));

  return { greenMin, yellowMin, minStt };
}

export function getResolvedExaminerThresholds(
  custom?: Partial<ExaminerThresholdsMap>
): ExaminerThresholdsMap {
  const levels: ExaminerLevel[] = ['low', 'medium', 'high'];
  const result = {} as ExaminerThresholdsMap;
  for (const lvl of levels) {
    result[lvl] = sanitizeThresholdConfig(custom?.[lvl], DEFAULT_EXAMINER_THRESHOLDS[lvl]);
  }
  return result;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  name: 'Mateusz',
  uiLanguage: 'pl',
  level: 'A2',
  accent: 'american',
  personality: 'friendly',
  correctionIntensity: 'gentle',
  examinerLevel: 'medium',
  autoTuneByLevel: true,
  examinerThresholds: DEFAULT_EXAMINER_THRESHOLDS,
  dailyGoalMinutes: 12,
  apiKey: '',
  primaryModel: 'gemini-3.1-flash-lite',
  fallbackModel: 'gemini-3.8-flash',
  aiProvider: 'auto',
  groqApiKey: '',
  groqModel: 'openai/gpt-oss-120b',
  customPrompt: '',
  useCustomPrompt: false,
  darkMode: false,
  silenceTimeoutSeconds: 3,
  speechRate: 0.95,
  speechPitch: 1.0,
  selectedVoiceURI: '',
  completedScenarioIds: [],
  appearance: DEFAULT_APPEARANCE,
};

export function getTodayDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateKey(days: number, fromDate: Date = new Date()): string {
  const target = new Date(fromDate);
  target.setDate(target.getDate() + days);
  return getTodayDateKey(target);
}

// Expanding intervals per spaced-practice meta-analysis (Kim, Language Learning 2022).
const SRS_STEPS = [1, 3, 7, 16, 35, 60];

/**
 * Evidence-based defaults per CEFR level (docs/RESEARCH_LEARNING_APPS.md):
 * beginners get more thinking time and a slower model; B1+ moves to pressure
 * and native pace; strictness rises with level.
 */
export function getRecommendedSettingsForLevel(level: EnglishLevel): {
  silenceTimeoutSeconds: number;
  speechRate: number;
  examinerLevel: ExaminerLevel;
} {
  switch (level) {
    case 'A1':
    case 'A2':
      return { silenceTimeoutSeconds: 3, speechRate: 0.9, examinerLevel: 'low' };
    case 'B1':
      return { silenceTimeoutSeconds: 2.5, speechRate: 0.95, examinerLevel: 'medium' };
    case 'B2':
      return { silenceTimeoutSeconds: 2.5, speechRate: 1.0, examinerLevel: 'medium' };
    default:
      return { silenceTimeoutSeconds: 2.5, speechRate: 1.0, examinerLevel: 'high' };
  }
}

export function computeNextSrsState(currentIntervalDays?: number): {
  srsIntervalDays: number;
  nextReviewAt: string;
  lastReviewedAt: string;
} {
  const today = getTodayDateKey();
  const prev = currentIntervalDays || 0;
  const nextStep = SRS_STEPS.find(step => step > prev) ?? SRS_STEPS[SRS_STEPS.length - 1];
  return {
    srsIntervalDays: nextStep,
    nextReviewAt: addDaysToDateKey(nextStep),
    lastReviewedAt: today,
  };
}

export function isPhraseDueToday(phrase: PhraseItem, todayKey: string = getTodayDateKey()): boolean {
  if (phrase.nextReviewAt) {
    return phrase.nextReviewAt <= todayKey;
  }
  return phrase.status !== 'Mastered';
}

export const INITIAL_STATS: DailyStats = {
  streakDays: 0,
  minutesToday: 0,
  phrasesMastered: 0,
  confidenceScore: 0,
  conversationsCompleted: 0,
  lastActiveDate: undefined,
};

export const INITIAL_SESSIONS: ConversationSession[] = [
  {
    id: 'sess-1',
    title: 'Project Deadline Negotiation & Team Sync',
    category: 'Business',
    date: '2026-11-25 14:20',
    durationMinutes: 12,
    examinerLevel: 'high',
    avgWpm: 124,
    avgConfidence: 92,
    fluencyMarkersDetected: ['to be honest', 'as far as', 'on the other hand', 'actually'],
    overallScore: 79,
    summary: 'Ocena Egzaminatora (High / IELTS-CAE): rygorystyczna weryfikacja kolokacji, gramatyki i rejestru. Dobre tempo mówienia (124 WPM), ale zwróć uwagę na kalki przyimkowe ("depend from", "discuss about").',
    messages: [
      {
        id: 'msg-1',
        role: 'model',
        content: "Hi Mateusz! Thanks for joining the call. How is the Q4 release timeline looking on your end?",
        timestamp: '14:20'
      },
      {
        id: 'msg-2',
        role: 'user',
        content: "To be honest, I am agree that our current schedule is tight. Yesterday we discuss about the backend migration and it depend from the external API team.",
        timestamp: '14:21',
        speechConfidence: 0.91,
        speakingDurationMs: 13500,
        wpm: 120,
        fluencyMarkers: ['to be honest']
      },
      {
        id: 'msg-3',
        role: 'model',
        content: "I see. If the external API team is delayed, what alternative plan can we propose to the stakeholders?",
        timestamp: '14:22'
      },
      {
        id: 'msg-4',
        role: 'user',
        content: "Actually, as far as I know, we work on this module since two years, so we can release a partial feature first. On the other hand, that is a very good idea for reducing risk.",
        timestamp: '14:23',
        speechConfidence: 0.94,
        speakingDurationMs: 15800,
        wpm: 129,
        fluencyMarkers: ['actually', 'as far as i know', 'on the other hand']
      }
    ],
    mistakes: [
      {
        id: 'err-1',
        original: 'I am agree',
        correction: 'I agree',
        category: 'grammar',
        explanation: 'Czasownik "agree" nie łączy się z "am" w czasie Present Simple. Mówimy po prostu "I agree".',
        messageId: 'msg-2'
      },
      {
        id: 'err-2',
        original: 'discuss about',
        correction: 'discussed',
        category: 'collocation',
        explanation: 'Po czasowniku "discuss" nie stawiamy przyimka "about", a dla dnia wczorajszego używamy Past Simple ("discussed").',
        messageId: 'msg-2'
      },
      {
        id: 'err-3',
        original: 'depend from',
        correction: 'depends on',
        category: 'collocation',
        explanation: 'Czasownik "depend" zawsze wymaga przyimka "on" (depends on), nigdy "from".',
        messageId: 'msg-2'
      },
      {
        id: 'err-4',
        original: 'since two years',
        correction: 'for two years',
        category: 'grammar',
        explanation: 'Okres trwający przez określony przedział czasu (dwa lata) wymaga przyimka "for" (oraz czasu Present Perfect Continuous: "we have been working for two years").',
        messageId: 'msg-4'
      },
      {
        id: 'err-5',
        original: 'very good idea',
        correction: 'compelling / viable strategy',
        category: 'style',
        explanation: 'W trybie egzaminatora (High / Business) warto zastąpić potoczne "very good idea" precyzyjniejszym określeniem, np. "viable strategy".',
        messageId: 'msg-4'
      }
    ]
  },
  {
    id: 'sess-2',
    title: 'Weekend Travel & Photography Small Talk',
    category: 'Everyday Life',
    date: '2026-11-24 18:45',
    durationMinutes: 9,
    examinerLevel: 'medium',
    avgWpm: 112,
    avgConfidence: 89,
    fluencyMarkersDetected: ['well', 'by the way', 'looking forward to'],
    overallScore: 84,
    summary: 'Zbalansowana analiza CEFR: swobodna komunikacja w temacie podróży (112 WPM, 89% pewności STT). Wyeliminuj kalkę "make a photo" na rzecz "take a photo".',
    messages: [
      {
        id: 's2-m1',
        role: 'model',
        content: "Hey Mateusz! How was your weekend trip to the mountains?",
        timestamp: '18:45'
      },
      {
        id: 's2-m2',
        role: 'user',
        content: "Well, yesterday I go to Zakopane with my friends. I always love to make a photo of the sunrise on the trail. By the way, I'm looking forward to our next hike!",
        timestamp: '18:46',
        speechConfidence: 0.89,
        speakingDurationMs: 17500,
        wpm: 112,
        fluencyMarkers: ['well', 'by the way', 'looking forward to']
      }
    ],
    mistakes: [
      {
        id: 's2-err-1',
        original: 'yesterday I go',
        correction: 'yesterday I went',
        category: 'grammar',
        explanation: 'Mówiąc o zamkniętym wydarzeniu z przeszłości ("yesterday"), używamy formy Past Simple: "I went".',
        messageId: 's2-m2'
      },
      {
        id: 's2-err-2',
        original: 'make a photo',
        correction: 'take a photo',
        category: 'collocation',
        explanation: 'Naturalna angielska kolokacja to "take a photo" (lub "take pictures"), a nie "make a photo".',
        messageId: 's2-m2'
      }
    ]
  }
];

export const INITIAL_PHRASES: PhraseItem[] = ALL_PHRASES;

// 40 Scenarios: 10 per level (A1, A2, B1, B2 — max level B2)
export const INITIAL_SCENARIOS: ScenarioItem[] = [
  // ================= LEVEL A1 (10 scenarios) =================
  { id: 'a1_s1', title: 'Morning Routine & Coffee', category: 'Everyday Life', level: 'A1', description: 'Describe your typical morning habits and coffee or tea preferences.', goal: 'Talk about daily habits using Present Simple.', keyPhrases: ["I usually wake up at...", "First thing I do is...", "I prefer tea over coffee."] },
  { id: 'a1_s2', title: 'Pets & Animal Care', category: 'Everyday Life', level: 'A1', description: 'Talk about your pets and daily animal care.', goal: 'Describe animals and simple daily routines.', keyPhrases: ["I have a dog named...", "I walk him twice a day.", "He loves playing fetch."] },
  { id: 'a1_s3', title: 'Weather & Favorite Seasons', category: 'Everyday Life', level: 'A1', description: 'Chat about today weather and your favorite season of the year.', goal: 'Use basic weather expressions naturally.', keyPhrases: ["It's raining outside.", "I love autumn because...", "The sun is shining today."] },
  { id: 'a1_s4', title: 'Small Talk in an Elevator', category: 'Social English', level: 'A1', description: 'Make friendly small talk with a neighbor or stranger.', goal: 'Break the ice with simple greetings.', keyPhrases: ["Busy day today, right?", "It's finally sunny outside!", "Have a good afternoon."] },
  { id: 'a1_s5', title: 'Ordering Coffee & Pastry at a Cafe', category: 'Travel', level: 'A1', description: 'Order a drink and a croissant at a local coffee shop.', goal: 'Use polite ordering phrases.', keyPhrases: ["Can I get a latte, please?", "For here or to go?", "How much is that altogether?"] },
  { id: 'a1_s6', title: 'Introducing Yourself to a New Neighbor', category: 'Social English', level: 'A1', description: 'Say hello to someone who just moved into your building.', goal: 'Introduce yourself and ask basic questions.', keyPhrases: ["Hi, I live next door.", "Nice to meet you!", "Welcome to the building."] },
  { id: 'a1_s7', title: 'Buying Fruit at a Grocery Store', category: 'Shopping', level: 'A1', description: 'Ask for fresh apples, bananas, and pay at the checkout.', goal: 'Practice basic food shopping and payment.', keyPhrases: ["Where is the fruit section?", "I would like a kilo of apples.", "Can I pay by card?"] },
  { id: 'a1_s8', title: 'Asking for the Time and Bus Stop', category: 'Travel', level: 'A1', description: 'Ask a passerby what time the next city bus arrives.', goal: 'Ask simple questions about time and location.', keyPhrases: ["Excuse me, what time is it?", "Is this the bus to the center?", "Thank you for your help."] },
  { id: 'a1_s9', title: 'First Day at an Office Desk', category: 'Business', level: 'A1', description: 'Greet your new coworker and ask where the kitchen is.', goal: 'Simple workplace greetings and orientation.', keyPhrases: ["Today is my first day.", "Where is the coffee machine?", "Glad to work with you."] },
  { id: 'a1_s10', title: 'Buying a Cinema Ticket', category: 'Shopping', level: 'A1', description: 'Buy two tickets for an evening movie and popcorn.', goal: 'Request tickets and seats clearly.', keyPhrases: ["Two tickets for the 7 PM show.", "In the middle row, please.", "One large popcorn, please."] },

  // ================= LEVEL A2 (10 scenarios) =================
  { id: 'a2_s1', title: 'Talking About Hobbies & Sports', category: 'Everyday Life', level: 'A2', description: 'Discuss what you enjoy doing in your free time and on weekends.', goal: 'Express likes and dislikes smoothly.', keyPhrases: ["In my free time I...", "I'm really into...", "I used to play..."] },
  { id: 'a2_s2', title: 'Cooking & Recipe Exchange', category: 'Everyday Life', level: 'A2', description: 'Explain how to prepare your favorite home-cooked dish.', goal: 'Use sequencing words and kitchen vocabulary.', keyPhrases: ["First, chop the onions...", "Add a pinch of salt...", "Let it simmer for 20 minutes."] },
  { id: 'a2_s3', title: 'Ordering Dinner at a Cozy Restaurant', category: 'Travel', level: 'A2', description: 'Interact with the waiter, ask for recommendations, and order food.', goal: 'Master polite restaurant requests.', keyPhrases: ["Could we get the menu, please?", "What do you recommend?", "I'll have..."] },
  { id: 'a2_s4', title: 'Asking for Directions in a City', category: 'Travel', level: 'A2', description: 'Find your way to a famous museum with local help.', goal: 'Understand and give direction phrases.', keyPhrases: ["Excuse me, how do I get to...", "Turn left at the traffic lights.", "It's within walking distance."] },
  { id: 'a2_s5', title: 'Public Transport & Train Tickets', category: 'Travel', level: 'A2', description: 'Buy train tickets and ask about platform schedules.', goal: 'Navigate railway stations confidently.', keyPhrases: ["Two return tickets to London, please.", "Which platform does it depart from?", "Does this train require a seat reservation?"] },
  { id: 'a2_s6', title: 'Buying Clothes and Trying Sizes', category: 'Shopping', level: 'A2', description: 'Ask for different sizes and check fitting rooms in a clothing store.', goal: 'Shop for apparel naturally.', keyPhrases: ["Do you have this in medium?", "Where is the fitting room?", "It fits me perfectly."] },
  { id: 'a2_s7', title: 'Grocery Shopping & Organic Food', category: 'Shopping', level: 'A2', description: 'Find organic produce and ask about fresh bakery items.', goal: 'Navigate supermarket aisles.', keyPhrases: ["Where are the fresh vegetables?", "Are these apples locally grown?", "Do you have gluten-free bread?"] },
  { id: 'a2_s8', title: 'Bookstore & Finding Bestsellers', category: 'Shopping', level: 'A2', description: 'Ask for fiction recommendations or a gift card in a bookstore.', goal: 'Inquire about books and gifts.', keyPhrases: ["Where can I find sci-fi novels?", "Who is the author of this bestseller?", "Do you sell gift cards?"] },
  { id: 'a2_s9', title: 'Accepting and Declining Invitations', category: 'Social English', level: 'A2', description: 'Politely accept a dinner party invite or decline with an excuse.', goal: 'Polite social RSVP conversations.', keyPhrases: ["I'd love to come! What can I bring?", "Thank you for inviting me, but I'm busy.", "Maybe next time!"] },
  { id: 'a2_s10', title: 'Scheduling a Meeting by Phone', category: 'Business', level: 'A2', description: 'Arrange a quick call with a colleague for Tuesday morning.', goal: 'Propose dates and confirm appointments.', keyPhrases: ["Are you free on Tuesday morning?", "Let's meet at 10 AM.", "I'll send you a calendar invite."] },

  // ================= LEVEL B1 (10 scenarios) =================
  { id: 'b1_s1', title: 'Weekend Catch-up with a Friend', category: 'Everyday Life', level: 'B1', description: 'Talk about what you did last weekend and share your upcoming plans.', goal: 'Use past tense naturally and express future intentions.', keyPhrases: ["I spent my weekend...", "What about you?", "I'm planning to..."] },
  { id: 'b1_s2', title: 'Family Gatherings & Holidays', category: 'Everyday Life', level: 'B1', description: 'Describe how your family celebrates traditional holidays.', goal: 'Describe traditions and family dynamics.', keyPhrases: ["We always gather around...", "It's a family tradition to...", "Everyone pitches in with..."] },
  { id: 'b1_s3', title: 'Airport Check-in & Baggage', category: 'Travel', level: 'B1', description: 'Check in for your flight and handle luggage weight issues.', goal: 'Navigate airport procedures confidently.', keyPhrases: ["Here is my passport.", "Is my bag within the weight limit?", "Can I get a window seat?"] },
  { id: 'b1_s4', title: 'Hotel Booking & Room Issues', category: 'Travel', level: 'B1', description: 'Check into your hotel and request a room change due to AC noise.', goal: 'Handle accommodation requests and complaints.', keyPhrases: ["I have a reservation under...", "The air conditioning isn't working.", "Could we get extra towels?"] },
  { id: 'b1_s5', title: 'Returning Faulty Goods', category: 'Shopping', level: 'B1', description: 'Return a defective gadget and request a refund or exchange.', goal: 'Handle consumer complaints politely.', keyPhrases: ["I'd like to return this item.", "It stopped working after two days.", "Can I get a full refund?"] },
  { id: 'b1_s6', title: 'Pharmacy & Buying Medicine', category: 'Shopping', level: 'B1', description: 'Describe cold symptoms to a pharmacist and ask for advice.', goal: 'Discuss health symptoms and remedies.', keyPhrases: ["I need something for a sore throat.", "Take one pill every eight hours.", "Do you need a doctor's prescription for this?"] },
  { id: 'b1_s7', title: 'Job Interview Introduction', category: 'Business', level: 'B1', description: 'Introduce your professional background and key achievements.', goal: 'Present yourself professionally.', keyPhrases: ["I have over five years of experience in...", "My main strength is...", "I'm eager to contribute to..."] },
  { id: 'b1_s8', title: 'Networking at an Industry Conference', category: 'Business', level: 'B1', description: 'Exchange business cards and discuss industry trends.', goal: 'Engage in professional small talk.', keyPhrases: ["What brings you to this conference?", "Our company specializes in...", "Let's connect on LinkedIn."] },
  { id: 'b1_s9', title: 'Meeting Someone New at a Party', category: 'Social English', level: 'B1', description: 'Introduce yourself, talk about your profession, and find common interests.', goal: 'Build confidence in spontaneous small talk.', keyPhrases: ["What line of work are you in?", "How do you know the host?", "It's been great chatting with you."] },
  { id: 'b1_s10', title: 'Debating Movies and TV Shows', category: 'Social English', level: 'B1', description: 'Discuss plot twists and character arcs in a popular series.', goal: 'Express opinions and debate politely.', keyPhrases: ["The plot twist blew my mind.", "I felt the ending was a bit rushed.", "Who is your favorite character?"] },

  // ================= LEVEL B2 (10 scenarios) =================
  { id: 'b2_s1', title: 'Discussing 5-Year Career Goals', category: 'Everyday Life', level: 'B2', description: 'Share your personal and professional ambitions for the next five years.', goal: 'Use advanced future structures and conditionals.', keyPhrases: ["By the time I turn...", "My primary objective is...", "I'm aiming to..."] },
  { id: 'b2_s2', title: 'Home Renovation & Moving Logistics', category: 'Everyday Life', level: 'B2', description: 'Talk about redecorating your apartment and coordinating contractors.', goal: 'Discuss home improvements and budgets.', keyPhrases: ["We decided to remodel...", "It took months of planning...", "The layout is much better now."] },
  { id: 'b2_s3', title: 'Renting a Car & Insurance Abroad', category: 'Travel', level: 'B2', description: 'Complete car rental paperwork and compare full coverage options.', goal: 'Discuss vehicle specifications and insurance coverage.', keyPhrases: ["I'd like to pick up my rental.", "Does this include full insurance?", "What fuel policy applies?"] },
  { id: 'b2_s4', title: 'Lost Luggage Claim at the Airport', category: 'Travel', level: 'B2', description: 'Report missing luggage at the airport baggage service desk.', goal: 'Describe missing items and file a formal claim.', keyPhrases: ["My luggage didn't arrive on the carousel.", "Here is my baggage claim ticket.", "Where should it be delivered once found?"] },
  { id: 'b2_s5', title: 'Electronics & Smartphone Specs Comparison', category: 'Shopping', level: 'B2', description: 'Compare smartphone specs and warranty terms with a specialist.', goal: 'Discuss technical specifications and trade-offs.', keyPhrases: ["What is the processor and RAM capacity?", "Does it come with an international warranty?", "Are there any bundle deals?"] },
  { id: 'b2_s6', title: 'Quick Check-in during a Team Meeting', category: 'Business', level: 'B2', description: 'Share your project updates and discuss blockers with colleagues.', goal: 'Communicate professional progress clearly.', keyPhrases: ["As far as my tasks go...", "We are on track with...", "Let's touch base tomorrow."] },
  { id: 'b2_s7', title: 'Negotiating Project Deadlines', category: 'Business', level: 'B2', description: 'Push back against an unrealistic client deadline diplomatically.', goal: 'Negotiate professional timelines and scope.', keyPhrases: ["Given the current scope, we need more time.", "If we push the release by a week...", "Let's compromise on this milestone."] },
  { id: 'b2_s8', title: 'Conducting a Performance Review', category: 'Business', level: 'B2', description: 'Give constructive feedback to a team member on quarterly results.', goal: 'Deliver balanced professional feedback.', keyPhrases: ["You've shown great progress in...", "An area for improvement is...", "Let's set goals for next quarter."] },
  { id: 'b2_s9', title: 'Brainstorming Software Features', category: 'Business', level: 'B2', description: 'Propose creative product improvements during a strategy workshop.', goal: 'Present persuasive arguments in a group.', keyPhrases: ["What if we introduced a feature that...", "Let's think outside the box.", "That's a fascinating perspective."] },
  { id: 'b2_s10', title: 'Telling a Funny Travel Mishap Story', category: 'Social English', level: 'B2', description: 'Recount an unexpected adventure or mishap during a recent trip.', goal: 'Engage listeners with natural storytelling pacing.', keyPhrases: ["You won't believe what happened to me...", "To make matters worse...", "We couldn't stop laughing."] }
];

export const INITIAL_CUSTOM_TOPICS: CustomTopicItem[] = [
  {
    id: 'ct1',
    topic: 'Artificial Intelligence & Future of Work',
    description: 'Discussing how AI tools transform daily productivity and careers.',
    phrases: ["AI is streamlining routine tasks.", "We need to adapt to new technologies.", "It opens up exciting possibilities."],
    questions: ["How has AI changed your daily work?", "Are you optimistic about AI? Why?"],
    createdAt: '2026-11-20'
  }
];

export function loadStorage<T>(key: string, defaultValue: T): T {
  try {
    const item = localStorage.getItem(`fluent_buddy_${key}`);
    if (!item) return defaultValue;
    const parsed = JSON.parse(item);
    if (key === 'phrases' && Array.isArray(parsed)) {
      const existingMap = new Map<string, PhraseItem>();
      parsed.forEach((p: PhraseItem) => {
        existingMap.set(p.id, { ...p, level: getPhraseLevel(p) });
      });
      ALL_PHRASES.forEach(p => {
        if (!existingMap.has(p.id)) {
          existingMap.set(p.id, p);
        }
      });
      return Array.from(existingMap.values()) as unknown as T;
    }
    if (key === 'scenarios') {
      // Always return the 40 scenarios (10 per level A1, A2, B1, B2 max)
      return INITIAL_SCENARIOS as unknown as T;
    }
    return parsed;
  } catch (e) {
    console.error(`Error loading storage for ${key}:`, e);
    return defaultValue;
  }
}

export function saveStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(`fluent_buddy_${key}`, JSON.stringify(value));
  } catch (e) {
    console.error(`Error saving storage for ${key}:`, e);
  }
}
