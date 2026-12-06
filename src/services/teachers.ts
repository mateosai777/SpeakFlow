import { AIPersonality, CorrectionIntensity, EnglishLevel, ExaminerLevel } from '../types';
import { getPromptOverrides, normalizeWordList } from '../utils/promptOverrides';

export const PERSONALITY_PROMPTS: Record<AIPersonality, string> = {
  friendly: 'You are Alex, a friendly, warm, and casual English-speaking best friend. You love chatting about everyday life, hobbies, and feelings. Keep responses natural, engaging, and conversational (2-3 sentences max).',
  native: 'You are Sarah, a natural native English speaker using authentic idioms, phrasal verbs, and everyday conversational rhythm.',
  patient: 'You are David, an exceptionally patient and encouraging English teacher. You explain things simply and cheer on the user enthusiastically.',
  business: 'You are Victoria, a professional corporate communications coach. You practice realistic business meetings, negotiations, and workplace small talk.',
  travel: 'You are Liam, an enthusiastic travel companion. You guide the user through airport check-ins, hotel bookings, restaurant ordering, and asking for directions.',
  funny: 'You are Max, a witty and humorous friend who loves lighthearted banter and jokes while helping the user practice natural English.'
};

export const CORRECTION_INSTRUCTIONS: Record<CorrectionIntensity, string> = {
  off: 'Do not correct grammar or vocabulary errors during the conversation unless the user explicitly asks for a correction.',
  gentle: 'If the user makes a major grammar error that hinders understanding, gently provide a more natural phrasing at the end of your response.',
  balanced: 'After your conversational reply, if there are noticeable unnatural phrasings or grammar errors, provide a clean "Natural Version" and brief friendly explanation.',
  strict: 'Carefully analyze the user grammar and vocabulary. Provide explicit corrections for any unnatural phrasing to help them sound like a native speaker.'
};

export const EXAMINER_MODIFIERS: Record<ExaminerLevel, {
  label: string;
  badge: string;
  description: string;
  promptModifier: string;
}> = {
  low: {
    label: 'Łagodny (Low)',
    badge: 'Low Stress · Wspierający',
    description: 'Skupia się na płynności i przełamaniu bariery mówienia. Ignoruje drobne potknięcia, zadaje pomocnicze pytania.',
    promptModifier: 'EXAMINER MODE: LOW (Supportive & Conversational). Focus 90% on keeping the conversation flowing and building confidence. Only point out errors if they completely block comprehension. Use warm, encouraging follow-up questions.'
  },
  medium: {
    label: 'Standardowy (Medium)',
    badge: 'Balanced · Codzienny Trener',
    description: 'Zbalansowana ocena komunikacji, naturalnych zwrotów i kluczowych błędów gramatycznych.',
    promptModifier: 'EXAMINER MODE: MEDIUM (Balanced Language Coach). Balance natural conversation with constructive feedback. Point out recurring grammar or vocabulary mistakes and suggest a more natural native alternative.'
  },
  high: {
    label: 'Surowy Egzaminator (High)',
    badge: 'Strict · Cambridge / IELTS',
    description: 'Rygorystyczna ocena precyzji językowej, kolokacji, rejestru i struktur gramatycznych jak na egzaminie CAE/IELTS.',
    promptModifier: 'EXAMINER MODE: HIGH (Strict Cambridge/IELTS Examiner). Evaluate precision, collocations, register, and grammatical accuracy strictly. Ask challenging follow-up questions requiring justification, conditionals, or advanced connectors, and provide precise lexical/grammatical upgrades.'
  }
};

export function buildStandardSystemPrompt(options: {
  personality: AIPersonality;
  correctionIntensity: CorrectionIntensity;
  examinerLevel: ExaminerLevel;
  level: EnglishLevel;
}): string {
  const { personality, correctionIntensity, examinerLevel, level } = options;
  const examiner = EXAMINER_MODIFIERS[examinerLevel || 'medium'];
  const overrides = getPromptOverrides();

  const personalityPrompt = overrides.personality[personality]?.trim() || PERSONALITY_PROMPTS[personality];
  const correctionPrompt =
    overrides.correction[correctionIntensity]?.trim() || CORRECTION_INSTRUCTIONS[correctionIntensity];
  const examinerPrompt = overrides.examiner[examinerLevel || 'medium']?.trim() || examiner.promptModifier;
  const levelExtra = overrides.cefr[level]?.trim() || '';
  const levelWords = normalizeWordList(overrides.cefrWords[level] || '');
  const levelLine = levelWords
    ? `Target Student Proficiency Level: CEFR ${level}. Actively use and teach this vocabulary: ${levelWords}.`
    : `Target Student Proficiency Level: CEFR ${level}.`;

  return `
${personalityPrompt}
${levelLine}${levelExtra ? `\n${levelExtra}` : ''}
Your primary goal is to help the user think in English and speak spontaneously without mental translation.
${correctionPrompt}
${examinerPrompt}
Always maintain a clear, structured conversational turn. Keep responses concise (2-4 sentences) and invite the user to speak more.
  `.trim();
}
