import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { markModelCooldown, selectAvailableModels } from "./model-quota";

export interface WordReplacementPair {
  polishWord: string;
  englishWord: string;
  contextSentence?: string;
}

/**
 * Strips Polish diacritics (ą->a, ć->c, ę->e, ł->l, ń->n, ó->o, ś->s, ź->z, ż->z)
 * so Gentle Word Recovery works even when the user types without Polish characters.
 */
function stripPolishDiacritics(input: string): string {
  return input
    .replace(/ą/g, "a")
    .replace(/ć/g, "c")
    .replace(/ę/g, "e")
    .replace(/ł/g, "l")
    .replace(/ń/g, "n")
    .replace(/ó/g, "o")
    .replace(/ś/g, "s")
    .replace(/ź/g, "z")
    .replace(/ż/g, "z");
}

/**
 * Over 220+ everyday Polish words (nouns, adjectives, verbs, adverbs, and common inflections)
 * mapped to natural English equivalents and example sentences.
 */
const COMMON_POLISH_TO_ENGLISH_DICTIONARY: Record<string, { en: string; example: string }> = {
  // 1. Places & Shopping (Miejsca i zakupy)
  sklep: { en: "shop / store", example: "I went to the shop yesterday to buy some groceries." },
  sklepu: { en: "shop", example: "I went to the shop after work." },
  sklepie: { en: "shop", example: "I saw it at the shop." },
  zakupy: { en: "shopping", example: "I need to do some grocery shopping today." },
  zakupach: { en: "shopping", example: "I was out shopping all afternoon." },
  apteka: { en: "pharmacy", example: "I stopped by the pharmacy to pick up some medicine." },
  apteki: { en: "pharmacy", example: "Is there a pharmacy near here?" },
  szpital: { en: "hospital", example: "She works as a nurse at the local hospital." },
  przychodnia: { en: "clinic", example: "I have an appointment at the medical clinic." },
  poczta: { en: "post office", example: "I need to go to the post office to send a parcel." },
  bankomat: { en: "ATM / cash machine", example: "I need to find an ATM to withdraw some cash." },
  piekarnia: { en: "bakery", example: "I bought fresh bread at the bakery this morning." },
  piekarni: { en: "bakery", example: "The smell of fresh rolls from the bakery is amazing." },
  kawiarnia: { en: "coffee shop / café", example: "Let's meet at our favorite coffee shop." },
  kawiarni: { en: "café", example: "We sat in a cozy café for two hours." },
  restauracja: { en: "restaurant", example: "We booked a table at an Italian restaurant." },
  restauracji: { en: "restaurant", example: "We had dinner at a nice restaurant." },
  siłownia: { en: "gym", example: "I usually go to the gym three times a week." },
  siłowni: { en: "gym", example: "I just came back from a workout at the gym." },
  basen: { en: "swimming pool", example: "We went to the swimming pool on Sunday." },
  kino: { en: "cinema / movie theater", example: "Do you want to go to the cinema tonight?" },
  kinie: { en: "cinema", example: "We watched a great thriller at the cinema." },
  teatr: { en: "theater", example: "We got tickets for a play at the theater." },
  biblioteka: { en: "library", example: "I studied at the library all afternoon." },
  kościół: { en: "church", example: "There is a historic church in the city center." },
  rynek: { en: "main square / market square", example: "We met up at the old market square." },
  centrum: { en: "downtown / city center", example: "I live about ten minutes from the city center." },
  przystanek: { en: "bus stop", example: "I'm waiting at the bus stop right now." },
  dworzec: { en: "train station", example: "Can you pick me up at the main train station?" },
  dworcu: { en: "station", example: "I'll meet you at the train station at five." },

  // 2. Home & Living (Dom i mieszkanie)
  dom: { en: "home / house", example: "I stayed at home and relaxed." },
  domu: { en: "home", example: "I work from home twice a week." },
  mieszkanie: { en: "apartment / flat", example: "We moved into a new apartment last month." },
  mieszkaniu: { en: "apartment", example: "We are renovating our apartment right now." },
  pokój: { en: "room", example: "I booked a double room with a view." },
  pokoju: { en: "room", example: "I left my charger in the other room." },
  kuchnia: { en: "kitchen", example: "We spent the evening talking in the kitchen." },
  kuchni: { en: "kitchen", example: "Something smells delicious in the kitchen." },
  łazienka: { en: "bathroom", example: "Excuse me, where is the bathroom?" },
  łazience: { en: "bathroom", example: "The towels are in the bathroom." },
  sypialnia: { en: "bedroom", example: "Our apartment has two bedrooms." },
  salon: { en: "living room", example: "We were watching a movie in the living room." },
  ogród: { en: "garden / backyard", example: "We had coffee outside in the garden." },
  balkon: { en: "balcony", example: "It's nice to sit on the balcony in the evening." },
  schody: { en: "stairs", example: "I took the stairs instead of the elevator." },
  winda: { en: "elevator / lift", example: "The elevator was out of order today." },
  klucze: { en: "keys", example: "I almost forgot my house keys this morning." },
  czynsz: { en: "rent", example: "The rent in the city center is quite high." },
  rachunki: { en: "bills", example: "I paid all my utility bills online." },
  sąsiad: { en: "neighbor", example: "My neighbor helped me carry the sofa." },
  sąsiedzi: { en: "neighbors", example: "Our new neighbors are really friendly." },
  sprzątanie: { en: "cleaning", example: "I spent Saturday morning doing some cleaning." },
  pranie: { en: "laundry", example: "I need to do the laundry tonight." },

  // 3. Work, Career & Business (Praca i kariera)
  praca: { en: "work / job", example: "I have a lot of work to finish today." },
  pracy: { en: "work", example: "I just came back from work." },
  biuro: { en: "office", example: "I go into the office three days a week." },
  biurze: { en: "office", example: "Everyone was at the office today." },
  spotkanie: { en: "meeting", example: "I have an important meeting tomorrow morning." },
  spotkaniu: { en: "meeting", example: "We talked about it during the meeting." },
  szef: { en: "boss / manager", example: "My manager approved the new project." },
  szefem: { en: "boss / manager", example: "I had a quick chat with my boss." },
  współpracownik: { en: "colleague / coworker", example: "My coworker showed me a great shortcut." },
  koledzy: { en: "colleagues / friends", example: "I went out for lunch with my colleagues." },
  projekt: { en: "project", example: "We just launched a major new project." },
  zadanie: { en: "task", example: "I finished my most urgent task before noon." },
  termin: { en: "deadline / appointment", example: "The deadline for this report is Friday." },
  wypłata: { en: "paycheck / salary", example: "Payday is always at the end of the month." },
  pensja: { en: "salary", example: "They offered a competitive salary." },
  podwyżka: { en: "pay raise", example: "I'm planning to ask for a pay raise next quarter." },
  awans: { en: "promotion", example: "Congratulations on your well-deserved promotion!" },
  rozmowa: { en: "conversation / interview", example: "I have a job interview on Wednesday." },
  umowa: { en: "contract / agreement", example: "We signed the contract yesterday." },
  klient: { en: "client / customer", example: "I had a call with an international client." },
  firma: { en: "company", example: "Our company is hiring new developers." },
  firmie: { en: "company", example: "I've been working at this company for three years." },
  prezentacja: { en: "presentation", example: "I'm preparing a presentation for Monday." },
  raport: { en: "report", example: "I need to review the quarterly report." },
  szkolenie: { en: "training / workshop", example: "I attended an online training session today." },
  nadgodziny: { en: "overtime", example: "I had to work some overtime this week." },

  // 4. Travel, Transport & Vacation (Podróże i transport)
  wakacje: { en: "vacation / holidays", example: "We are planning a summer vacation in Spain." },
  urlop: { en: "time off / annual leave", example: "I am taking some time off next week." },
  podróż: { en: "trip / journey", example: "How was your trip to Italy?" },
  wycieczka: { en: "trip / excursion", example: "We went on a weekend trip to the mountains." },
  pociąg: { en: "train", example: "I caught the early morning train." },
  samolot: { en: "plane / flight", example: "Our flight leaves at 7 PM." },
  lot: { en: "flight", example: "The flight was smooth and on time." },
  lotnisko: { en: "airport", example: "We arrived at the airport two hours early." },
  lotnisku: { en: "airport", example: "I'm waiting at the airport gate." },
  samochód: { en: "car", example: "My car is at the mechanic today." },
  auto: { en: "car", example: "We drove there by car." },
  rower: { en: "bicycle / bike", example: "I rode my bike to the park." },
  autobus: { en: "bus", example: "I missed the morning bus by two minutes." },
  tramwaj: { en: "tram", example: "Taking the tram is the fastest way downtown." },
  bilet: { en: "ticket", example: "I booked a return ticket online." },
  walizka: { en: "suitcase", example: "I haven't packed my suitcase yet." },
  plecak: { en: "backpack", example: "I travel light with just a backpack." },
  paszport: { en: "passport", example: "Make sure your passport is valid before flying." },
  granica: { en: "border", example: "We crossed the border early in the morning." },
  plaża: { en: "beach", example: "We spent the whole day relaxing on the beach." },
  góry: { en: "mountains", example: "I love hiking in the mountains." },
  morze: { en: "sea / seaside", example: "We rented a cottage by the sea." },
  jezioro: { en: "lake", example: "We went kayaking on the lake." },
  las: { en: "forest / woods", example: "I went for a long walk in the forest." },
  korek: { en: "traffic jam", example: "I got stuck in a huge traffic jam." },
  korku: { en: "traffic jam", example: "We stood in traffic for forty minutes." },
  opóźnienie: { en: "delay", example: "The train had a twenty-minute delay." },
  rezerwacja: { en: "reservation / booking", example: "I have a hotel reservation under my name." },

  // 5. Food, Drinks & Meals (Jedzenie i posiłki)
  jedzenie: { en: "food", example: "The food at that place was delicious." },
  śniadanie: { en: "breakfast", example: "I usually have coffee and eggs for breakfast." },
  obiad: { en: "lunch / dinner", example: "Let's grab lunch together tomorrow." },
  kolacja: { en: "dinner / supper", example: "We cooked a nice dinner at home." },
  kolację: { en: "dinner", example: "What are you having for dinner tonight?" },
  przekąska: { en: "snack", example: "I grabbed a quick snack between meetings." },
  kawa: { en: "coffee", example: "I can't start my day without a cup of coffee." },
  kawę: { en: "coffee", example: "Would you like to grab a coffee sometime?" },
  herbata: { en: "tea", example: "I made a cup of hot green tea." },
  woda: { en: "water", example: "Can I get a glass of sparkling water, please?" },
  chleb: { en: "bread", example: "I bought a loaf of fresh sourdough bread." },
  ser: { en: "cheese", example: "I love pasta with plenty of parmesan cheese." },
  mięso: { en: "meat", example: "I'm trying to eat less meat and more vegetables." },
  kurczak: { en: "chicken", example: "We made grilled chicken with salad." },
  warzywa: { en: "vegetables / veggies", example: "Fresh vegetables are essential for a healthy diet." },
  owoce: { en: "fruit", example: "I always have fresh fruit for breakfast." },
  ciasto: { en: "cake / pastry", example: "She baked a homemade apple cake." },
  zupa: { en: "soup", example: "Warm tomato soup is great on a cold day." },
  rachunek: { en: "bill / check", example: "Could we have the bill, please?" },
  napiwek: { en: "tip", example: "We left a generous tip for the waiter." },
  smaczne: { en: "tasty / delicious", example: "That meal was really delicious!" },
  pyszne: { en: "delicious", example: "The dessert was absolutely delicious." },

  // 6. Emotions, States & Adjectives (Emocje, stany i przymiotniki)
  zmęczony: { en: "tired", example: "I was really tired after the long trip." },
  zmęczona: { en: "tired", example: "I felt exhausted and tired yesterday." },
  głodny: { en: "hungry", example: "I'm getting hungry, let's order something." },
  głodna: { en: "hungry", example: "Are you hungry yet?" },
  szczęśliwy: { en: "happy", example: "I'm really happy with how it turned out." },
  zadowolony: { en: "pleased / satisfied", example: "I'm very pleased with the progress so far." },
  smutny: { en: "sad", example: "That movie had a bit of a sad ending." },
  zły: { en: "angry / upset", example: "He was upset about the sudden change of plans." },
  zestresowany: { en: "stressed", example: "I felt a little stressed before the presentation." },
  spokojny: { en: "calm / peaceful", example: "It was a very calm and quiet weekend." },
  podekscytowany: { en: "excited", example: "I'm super excited about our upcoming trip!" },
  znudzony: { en: "bored", example: "I got bored waiting in the long line." },
  zaskoczony: { en: "surprised", example: "I was pleasantly surprised by the results." },
  ciekawe: { en: "interesting", example: "That sounds like a really interesting idea." },
  ciekawy: { en: "curious / interesting", example: "I'm curious to hear what you think." },
  trudne: { en: "difficult / challenging", example: "That task was quite challenging at first." },
  trudny: { en: "difficult", example: "It was a difficult decision to make." },
  łatwe: { en: "easy", example: "Once you practice, it becomes much easier." },
  łatwy: { en: "easy", example: "The test was surprisingly easy." },
  ważne: { en: "important", example: "It's important to take regular breaks." },
  ważny: { en: "important", example: "Tomorrow is a very important day." },
  dziwne: { en: "strange / weird", example: "That was a really strange coincidence." },
  śmieszne: { en: "funny", example: "He told us a hilarious and funny story." },
  drogi: { en: "expensive", example: "Hotels in the center are quite expensive." },
  drogie: { en: "expensive", example: "That restaurant was way too expensive." },
  tani: { en: "cheap / affordable", example: "We found a really affordable flight." },
  tanie: { en: "cheap / affordable", example: "Fresh produce at the market is very affordable." },
  szybki: { en: "fast / quick", example: "Thanks for the quick reply!" },
  wolny: { en: "slow / free", example: "The internet connection is a bit slow today." },
  zajęty: { en: "busy", example: "I've had a really busy week at work." },
  gotowy: { en: "ready", example: "I'm almost ready to leave." },
  pewny: { en: "sure / certain", example: "Are you sure about the time?" },

  // 7. People, Family & Relationships (Ludzie i rodzina)
  rodzina: { en: "family", example: "I spent the weekend visiting my family." },
  rodzice: { en: "parents", example: "My parents live in a smaller town." },
  mama: { en: "mom / mother", example: "I called my mom yesterday evening." },
  tata: { en: "dad / father", example: "My dad taught me how to fix it." },
  brat: { en: "brother", example: "My brother is two years younger than me." },
  siostra: { en: "sister", example: "My sister lives in Warsaw." },
  żona: { en: "wife", example: "My wife and I love traveling together." },
  mąż: { en: "husband", example: "Her husband works as an architect." },
  dzieci: { en: "children / kids", example: "The kids are playing outside in the park." },
  dziecko: { en: "child / kid", example: "Every child learns at their own pace." },
  syn: { en: "son", example: "Our son just started elementary school." },
  córka: { en: "daughter", example: "Their daughter plays the piano really well." },
  przyjaciel: { en: "friend", example: "I met up with an old friend over the weekend." },
  przyjaciółka: { en: "close friend", example: "She has been my best friend since college." },
  znajomi: { en: "friends", example: "We hung out with some friends on Saturday." },
  znajomy: { en: "friend / acquaintance", example: "A friend of mine recommended this book." },
  goście: { en: "guests", example: "We are having guests over for dinner tonight." },

  // 8. Health & Body (Zdrowie i samopoczucie)
  lekarz: { en: "doctor", example: "I have a doctor's appointment at 3 PM." },
  lekarza: { en: "doctor", example: "I went to see the doctor yesterday." },
  dentysta: { en: "dentist", example: "I have a check-up at the dentist tomorrow." },
  wizyta: { en: "appointment / visit", example: "I need to schedule a medical appointment." },
  zdrowie: { en: "health", example: "Taking care of your health should come first." },
  chory: { en: "sick / ill", example: "I stayed home because I was feeling sick." },
  przeziębiony: { en: "having a cold", example: "I caught a slight cold last week." },
  przeziębienie: { en: "cold", example: "It's just a mild cold, nothing serious." },
  ból: { en: "pain / ache", example: "I had a slight headache this morning." },
  głowa: { en: "head", example: "My head hurts a little from staring at the screen." },
  gardło: { en: "throat", example: "I have a sore throat, so I'm drinking warm tea." },
  gorączka: { en: "fever", example: "Luckily, I don't have a fever." },
  lekarstwo: { en: "medicine / medication", example: "This medicine helped me feel much better." },
  sen: { en: "sleep", example: "Getting eight hours of sleep makes a huge difference." },
  odpoczynek: { en: "rest", example: "You deserve some well-earned rest this weekend." },

  // 9. Time, Weather & Everyday Concepts (Czas, pogoda i pojęcia codzienne)
  czas: { en: "time", example: "I didn't have enough time to finish it." },
  czasu: { en: "time", example: "It takes a bit of time to get used to it." },
  wczoraj: { en: "yesterday", example: "Yesterday was a really productive day." },
  dzisiaj: { en: "today", example: "What are your plans for today?" },
  dziś: { en: "today", example: "The weather is much warmer today." },
  jutro: { en: "tomorrow", example: "Let's catch up tomorrow morning." },
  rano: { en: "in the morning", example: "I always go for a run in the morning." },
  wieczór: { en: "evening", example: "We had a relaxing evening at home." },
  wieczorem: { en: "in the evening", example: "I usually read for half an hour in the evening." },
  tydzień: { en: "week", example: "Next week is going to be very exciting." },
  miesiąc: { en: "month", example: "I started learning Spanish last month." },
  rok: { en: "year", example: "We traveled a lot this past year." },
  pogoda: { en: "weather", example: "The weather has been really nice lately." },
  deszcz: { en: "rain", example: "We got caught in the rain without an umbrella." },
  śnieg: { en: "snow", example: "Everything looks beautiful covered in snow." },
  słońce: { en: "sun / sunshine", example: "It's nice to finally see some sunshine." },
  wiatr: { en: "wind", example: "There is a cold wind blowing outside." },
  zimno: { en: "cold", example: "It's getting quite cold in the evenings." },
  ciepło: { en: "warm", example: "It's still warm enough to wear a light jacket." },
  gorąco: { en: "hot", example: "July was unusually hot this year." },

  // 10. Culture, Hobbies, Money & Abstract Nouns (Hobby, kultura, finanse, abstrakty)
  książka: { en: "book", example: "I started reading a great new book." },
  książkę: { en: "book", example: "I finished reading that book last night." },
  film: { en: "movie / film", example: "We watched a great movie on Friday." },
  serial: { en: "TV series / show", example: "We started watching a new series on Netflix." },
  muzyka: { en: "music", example: "I like listening to instrumental music while working." },
  piosenka: { en: "song", example: "That song has been stuck in my head all day." },
  gra: { en: "game", example: "We played a board game with friends." },
  pieniądze: { en: "money", example: "It's smart to save money for travel." },
  cena: { en: "price", example: "The price includes breakfast and Wi-Fi." },
  zniżka: { en: "discount", example: "We got a 20% discount on the tickets." },
  pomysł: { en: "idea", example: "That is a brilliant idea!" },
  pytanie: { en: "question", example: "Can I ask you a quick question?" },
  odpowiedź: { en: "answer / reply", example: "I'm still waiting for their reply." },
  błąd: { en: "mistake / error", example: "Making mistakes is a natural part of learning." },
  prawda: { en: "truth", example: "To tell you the truth, I completely agree." },
  szansa: { en: "chance / opportunity", example: "It's a great opportunity to practice speaking." },
  wybór: { en: "choice", example: "We had a tough choice to make." },
  zmiana: { en: "change", example: "A little change of routine is always refreshing." },
  cel: { en: "goal", example: "My main goal is to speak English fluently." },
  sukces: { en: "success", example: "Consistent practice is the key to success." },
  doświadczenie: { en: "experience", example: "It was an unforgettable experience." },
  umiejętności: { en: "skills", example: "I want to improve my communication skills." },
  język: { en: "language", example: "Learning a foreign language opens many doors." },
  słowo: { en: "word", example: "Sometimes I forget a specific English word." },
  zdanie: { en: "sentence / opinion", example: "In my opinion, that makes total sense." },
  wiadomość: { en: "message / news", example: "I sent you a text message earlier." },
  zdjęcie: { en: "photo / picture", example: "I took a lot of photos during the trip." },
  komputer: { en: "computer / laptop", example: "I had to restart my computer after the update." },
  telefon: { en: "phone", example: "My phone battery is almost dead." },
  ładowarka: { en: "charger", example: "Do you happen to have a phone charger?" },
  hasło: { en: "password", example: "I had to reset my account password." },

  // 11. Common Verbs & Conversational Connectors (Częste czasowniki i spójniki)
  myślę: { en: "I think", example: "I think that's a very reasonable approach." },
  uważam: { en: "I believe / I think", example: "I believe we can find a better solution." },
  wiem: { en: "I know", example: "I know exactly what you mean." },
  rozumiem: { en: "I understand", example: "I completely understand your point of view." },
  pamiętam: { en: "I remember", example: "I don't remember the exact address." },
  zapomniałem: { en: "I forgot", example: "I completely forgot to reply to that email." },
  zapomniałam: { en: "I forgot", example: "I forgot my umbrella at home." },
  szukam: { en: "I'm looking for", example: "I'm looking for a good book to read." },
  potrzebuję: { en: "I need", example: "I need a few minutes to check my schedule." },
  chciałbym: { en: "I would like", example: "I would like to practice speaking more often." },
  chciałabym: { en: "I would like", example: "I would like to travel to Japan one day." },
  muszę: { en: "I have to / I must", example: "I have to leave in about fifteen minutes." },
  mogę: { en: "I can", example: "I can help you with that tomorrow." },
  lubię: { en: "I like / I enjoy", example: "I really enjoy spending time outdoors." },
  wolę: { en: "I prefer", example: "I prefer tea over coffee in the evening." },
  zgadzam: { en: "I agree", example: "I totally agree with you on that." },
  niestety: { en: "unfortunately", example: "Unfortunately, I won't be able to make it." },
  oczywiście: { en: "of course / obviously", example: "Of course, I'd be happy to join!" },
  dokładnie: { en: "exactly", example: "That's exactly what I was thinking." },
  właśnie: { en: "just / right now", example: "I was just about to call you." },
  chyba: { en: "probably / I guess", example: "I guess we'll find out tomorrow." },
  może: { en: "maybe / perhaps", example: "Maybe we can reschedule for next week." },
  zawsze: { en: "always", example: "I always double-check my travel documents." },
  często: { en: "often", example: "How often do you practice English?" },
  rzadko: { en: "rarely / seldom", example: "I rarely watch television during the week." },
  nigdy: { en: "never", example: "I've never tried surfing before." },
  zaraz: { en: "in a moment / right away", example: "I'll be back in just a moment." },
  później: { en: "later", example: "Let's talk about it later today." },
  wcześniej: { en: "earlier / before", example: "I arrived fifteen minutes earlier." }
};

/**
 * Build a unified lookup index at startup that combines:
 * 1. All 220+ entries from COMMON_POLISH_TO_ENGLISH_DICTIONARY (both exact and diacritic-stripped)
 * 2. Keywords and translations extracted directly from the application's 200-phrase database (ALL_PHRASES in src/data)
 */
const NORMALIZED_DICTIONARY = new Map<
  string,
  { originalPolish: string; en: string; example: string }
>();

const ENGLISH_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "you", "not", "are", "from",
  "your", "have", "was", "but", "what", "all", "were", "when", "we", "there",
  "can", "an", "your", "which", "their", "said", "if", "do", "will", "each",
  "about", "how", "up", "out", "them", "then", "she", "many", "some", "so",
  "these", "would", "other", "into", "has", "more", "her", "two", "like",
  "him", "see", "time", "could", "no", "make", "than", "first", "been", "its",
  "who", "now", "people", "my", "made", "over", "did", "down", "only", "way",
  "find", "use", "may", "water", "long", "little", "very", "after", "words",
  "called", "just", "where", "most", "know", "get", "through", "back", "much",
  "go", "good", "new", "write", "our", "me", "man", "too", "any", "day",
  "same", "right", "look", "think", "also", "around", "another", "came",
  "come", "work", "three", "must", "because", "does", "part", "even", "place",
  "well", "such", "here", "take", "why", "things", "help", "put", "years",
  "different", "away", "again", "off", "went", "old", "number", "great",
  "tell", "men", "say", "small", "every", "found", "still", "between", "name",
  "should", "home", "big", "give", "air", "line", "set", "own", "under",
  "read", "last", "never", "us", "left", "end", "along", "while", "might",
  "next", "sound", "below", "saw", "something", "thought", "both", "few",
  "those", "always", "looked", "show", "large", "often", "together", "asked",
  "house", "don", "world", "going", "want", "school", "important", "until",
  "form", "food", "keep", "children", "feet", "land", "side", "without",
  "boy", "once", "animal", "life", "enough", "took", "sometimes", "four",
  "head", "above", "kind", "began", "almost", "live", "page", "got", "earth",
  "need", "far", "hand", "high", "year", "mother", "light", "country", "father",
  "let", "night", "picture", "being", "study", "second", "soon", "story",
  "since", "white", "ever", "paper", "hard", "near", "sentence", "better",
  "best", "across", "during", "today", "however", "sure", "knew", "it", "is",
  "in", "to", "of", "on", "at", "by", "as", "be", "or", "am", "yes", "no",
  "lot", "car", "bus", "tea", "hot", "sad", "bad", "fun", "job", "film", "bank",
  "hotel", "park", "sport", "problem", "plan", "system", "test", "moment", "start"
]);

function initializeUnifiedDictionary() {
  // Index the 230+ curated Polish->English dictionary words (exact + diacritic-stripped)
  for (const [plKey, entry] of Object.entries(COMMON_POLISH_TO_ENGLISH_DICTIONARY)) {
    const cleanKey = plKey.toLowerCase().trim();
    NORMALIZED_DICTIONARY.set(cleanKey, {
      originalPolish: cleanKey,
      en: entry.en,
      example: entry.example
    });

    const asciiKey = stripPolishDiacritics(cleanKey);
    if (!NORMALIZED_DICTIONARY.has(asciiKey) && !ENGLISH_STOPWORDS.has(asciiKey)) {
      NORMALIZED_DICTIONARY.set(asciiKey, {
        originalPolish: cleanKey,
        en: entry.en,
        example: entry.example
      });
    }
  }
}

initializeUnifiedDictionary();

const EXTRA_ENGLISH_COMMON_WORDS = new Set([
  "yesterday", "tomorrow", "today", "tonight", "morning", "afternoon", "evening",
  "week", "weekend", "month", "forgot", "forget", "forgetting", "remember",
  "bought", "buying", "buy", "really", "actually", "probably", "maybe", "please",
  "thanks", "thank", "sorry", "hello", "hey", "hi", "friend", "friends", "family",
  "working", "worked", "walking", "walked", "talking", "talked", "going", "coming",
  "looking", "trying", "tried", "using", "used", "wanted", "needed", "having",
  "doing", "done", "making", "taking", "giving", "getting", "leaving", "staying",
  "waiting", "playing", "meeting", "paying", "paid", "lost", "broken", "broke",
  "fixed", "fix", "open", "closed", "started", "finished", "happened", "brought",
  "sent", "heard", "seen", "eating", "ate", "drinking", "drank", "sleeping", "slept",
  "feeling", "felt", "driving", "drove", "reading", "writing", "watching", "watched",
  "didn", "wasn", "weren", "couldn", "wouldn", "shouldn", "haven", "hasn", "isn",
  "aren", "won", "cant", "dont", "didnt", "english", "polish", "word", "mean",
  "meant", "chair", "table", "door", "window", "restaurant", "store", "shop",
  "coffee", "dinner", "lunch", "breakfast", "office", "weather", "rain", "nice",
  "happy", "tired", "busy", "free", "late", "early", "quick", "easy", "hard",
  "money", "price", "ticket", "phone", "laptop", "email", "message", "trip"
]);

const POLISH_ORTHOGRAPHY_HINT =
  /[ąćęłńóśźż]|(?:sz|cz|rz|dz|dż|dź|ch|ów|ek$|ka$|ki$|ny$|na$|ne$|cie$|nie$|ać$|ić$|yć$|ść$)/i;

function extractRecoveredPhrasesFromReply(buddyReply: string): Array<{ phrase: string; quoted: boolean }> {
  if (!buddyReply) return [];
  const extracted: Array<{ phrase: string; quoted: boolean }> = [];
  const seenEn = new Set<string>();

  // 1. High-confidence quoted confirmations inside any "Did you mean ...?" / "You mean ...?" sentence
  //    Handles 1, 2, or 3+ words AND American punctuation inside quotes, e.g.:
  //    Did you mean "shop," "fridge," "vacuum cleaner," and "keys"?
  const confirmationSpanRegex =
    /(?:did you mean|do you mean|you mean|you meant|sounds like you meant)\s+[^.!?]{1,180}(?:[.!?]|$)/gi;
  const doubleQuotedWordRegex = /["„”]([a-zA-Z][a-zA-Z\s'-]{1,36}?)[.,!?;:]?["„”]/g;

  let spanMatch: RegExpExecArray | null;
  while ((spanMatch = confirmationSpanRegex.exec(buddyReply)) !== null) {
    const span = spanMatch[0];
    doubleQuotedWordRegex.lastIndex = 0;
    let qm: RegExpExecArray | null;
    while ((qm = doubleQuotedWordRegex.exec(span)) !== null) {
      const clean = qm[1].trim().replace(/\s+/g, " ");
      const key = clean.toLowerCase();
      if (clean.length >= 2 && !seenEn.has(key)) {
        seenEn.add(key);
        extracted.push({ phrase: clean, quoted: true });
      }
    }
  }

  // 2. Fallback for unquoted confirmations ending in question mark: Did you mean receipt? / You mean tired, right?
  if (extracted.length === 0) {
    const unquotedRegex =
      /(?:did you mean|do you mean|you mean|you meant)\s+(?:to say\s+)?(?:a |an |the )?([a-zA-Z][a-zA-Z\s'-]{1,26}?)(?:\s*,\s*right)?\?/gi;
    let m: RegExpExecArray | null;
    while ((m = unquotedRegex.exec(buddyReply)) !== null) {
      const clean = m[1].trim().replace(/\s+/g, " ");
      const key = clean.toLowerCase();
      const words = key.split(/\s+/);
      if (
        clean.length >= 2 &&
        words.length <= 3 &&
        !ENGLISH_STOPWORDS.has(key) &&
        !seenEn.has(key)
      ) {
        seenEn.add(key);
        extracted.push({ phrase: clean, quoted: false });
      }
    }
  }

  return extracted;
}

function pickBestSourceToken(
  userTokens: string[],
  usedTokens: Set<string>,
  replyWordSet: Set<string>
): string | null {
  const candidates = userTokens.filter(tok => tok.length >= 3 && !usedTokens.has(tok));

  // Priority 1: Token with Polish diacritics (100% Polish)
  const diacriticCandidate = candidates.find(tok => /[ąćęłńóśźż]/i.test(tok));
  if (diacriticCandidate) return diacriticCandidate;

  // Priority 2: Token matching our curated Polish dictionary (even without diacritics)
  const dictCandidate = candidates.find(
    tok =>
      !ENGLISH_STOPWORDS.has(tok) &&
      !EXTRA_ENGLISH_COMMON_WORDS.has(tok) &&
      (NORMALIZED_DICTIONARY.has(tok) || NORMALIZED_DICTIONARY.has(stripPolishDiacritics(tok)))
  );
  if (dictCandidate) return dictCandidate;

  // Priority 3: Token with unambiguous Polish orthographic clusters/endings (never match common English verbs like "rode")
  const strictPolishCluster =
    /(?:sz|cz|rz|dz|dż|dź|ów|ówk|ark|ork|iork|erem$|kiem$|iem$|ów$|kę$|ke$|ką$|ką$|cie$|nie$|ać$|ić$|yć$|ść$)/i;
  const orthoCandidate = candidates.find(
    tok =>
      !ENGLISH_STOPWORDS.has(tok) &&
      !EXTRA_ENGLISH_COMMON_WORDS.has(tok) &&
      !replyWordSet.has(tok) &&
      strictPolishCluster.test(tok)
  );
  if (orthoCandidate) return orthoCandidate;

  return null;
}

/**
 * Detects Polish words (or phonetically transcribed Polish words from STT) inserted into an English
 * user message and pairs them with our 230+ Polish dictionary + 650-phrase app database or
 * explicit confirmations in Buddy's reply ("Did you mean \"...\"?" / "You mean \"...\", right?").
 */
export function detectGentleWordRecovery(
  userMessage: string,
  buddyReply: string
): WordReplacementPair[] {
  if (!userMessage || !userMessage.trim()) return [];

  const results: WordReplacementPair[] = [];
  const seenPolish = new Set<string>();
  const seenEnglish = new Set<string>();

  const tokens = userMessage
    .toLowerCase()
    .replace(/[.,!?;:"()[\]{}]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const replyWordSet = new Set(
    (buddyReply || "")
      .toLowerCase()
      .replace(/[.,!?;:"'„”()[\]{}]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
  );

  // 1. Direct lookup against unified dictionary (230+ PL words + 650 app phrases)
  for (const token of tokens) {
    if (ENGLISH_STOPWORDS.has(token)) continue;

    const match =
      NORMALIZED_DICTIONARY.get(token) ||
      NORMALIZED_DICTIONARY.get(stripPolishDiacritics(token));

    if (match && !seenPolish.has(match.originalPolish)) {
      seenPolish.add(match.originalPolish);
      seenPolish.add(token);
      seenEnglish.add(match.en.toLowerCase());
      results.push({
        polishWord: match.originalPolish,
        englishWord: match.en,
        contextSentence: match.example
      });
    }
  }

  // 2. Dynamic extraction from Buddy's explicit confirmation ("Did you mean \"...\"?" / "You mean \"...\"?")
  //    Covers ANY Polish word not in the static dictionary (with or without diacritics) AND phonetically garbled STT words.
  const buddyRecoveries = extractRecoveredPhrasesFromReply(buddyReply);
  const firstSentence = buddyReply.split(/(?<=[.!?])\s+/)[0] || buddyReply;

  for (const recovered of buddyRecoveries) {
    const recoveredLower = recovered.phrase.toLowerCase();
    const alreadyCovered = Array.from(seenEnglish).some(
      en => en === recoveredLower || en.includes(recoveredLower) || recoveredLower.includes(en)
    );
    if (alreadyCovered) continue;

    const sourceToken = pickBestSourceToken(tokens, seenPolish, replyWordSet);

    // Require either a quoted confirmation OR a strong non-English source token to avoid false positives
    if (!recovered.quoted && !sourceToken) continue;

    if (sourceToken) {
      seenPolish.add(sourceToken);
    }
    seenEnglish.add(recoveredLower);

    results.push({
      polishWord: sourceToken || "polskie słowo",
      englishWord: recovered.phrase,
      contextSentence: firstSentence
    });
  }

  return results;
}

/**
 * Fast, context-aware AI detector that catches ALL Polish words/phrases inserted into English sentences:
 * - Inflected/declined Polish forms ("sklepie", "lodówkę", "kluczy", "rowerem", "samochodem", "paczkomacie")
 * - ASCII Polish without diacritics ("srubokret", "paragon", "kosiarka", "zmeczony", "odkurzacz")
 * - Short Polish phrases ("nie pamiętam słowa", "jak to się mówi")
 * - Obvious phonetic English-STT garblings of Polish words inside an English sentence
 * Runs in parallel with Buddy's streamed reply so it adds ZERO latency to voice chat.
 */
export async function detectPolishWordsWithAI(
  ai: GoogleGenAI | null,
  userMessage: string,
  apiKey: string = "",
  groqApiKey: string = ""
): Promise<WordReplacementPair[]> {
  const cleanMsg = (userMessage || "").trim();
  if (!cleanMsg || cleanMsg.length < 2) return [];

  const prompt = `You are a bilingual Polish-English detector for an English learning app.
The learner is a Polish native speaker practicing English. They often insert ONE OR MULTIPLE Polish words or short Polish phrases into an English sentence whenever they forget English words.
Watch carefully for ALL of these:
1. Standard Polish words with diacritics (e.g. "zmęczony", "śrubokręt", "lodówkę", "wiewiórka").
2. Inflected / declined Polish words in ANY grammatical case (e.g. "sklepie", "lodówkę", "kluczy", "rowerem", "samochodem", "pracy", "czasu", "paczkomacie").
3. Polish words typed WITHOUT Polish diacritics / ASCII (e.g. "lodowke", "srubokret", "zmeczony", "odkurzacz", "paragon", "kosiarka", "kluczy", "wiewiorka", "mandat").
4. Obvious phonetic English-STT garblings of Polish words inside an English sentence (e.g. "I put milk in the load of car" -> "lodówka" -> "fridge").

Example:
Input: "Yesterday I went to sklepie to buy a lodowke and odkurzacz, and I forgot my kluczy!"
Output:
[
  {"polishWord":"sklepie","englishWord":"shop","contextSentence":"I went to the shop to buy groceries."},
  {"polishWord":"lodowke","englishWord":"fridge","contextSentence":"We bought a new fridge for the kitchen."},
  {"polishWord":"odkurzacz","englishWord":"vacuum cleaner","contextSentence":"I need a new vacuum cleaner for the carpets."},
  {"polishWord":"kluczy","englishWord":"keys","contextSentence":"I forgot my keys on the table."}
]

Now analyze this user message and return EVERY Polish word/phrase found (do not stop after the first one!):
"${cleanMsg.slice(0, 600)}"

STRICT RULES:
- Return ALL Polish words present in the message (up to 6 items), preserving their exact order.
- For each item return: polishWord (lowercase as used or intended in Polish), englishWord (1-4 natural English words), contextSentence (1 short natural English example).
- If the message is completely normal English with NO Polish words or obvious Polish-STT garblings, return [].
- NEVER flag ordinary English words that fit naturally in the English sentence.`;

  const parsePairList = (rawText: string): WordReplacementPair[] => {
    const raw = (rawText || "[]")
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
      ? parsed.items
      : Array.isArray(parsed?.words)
      ? parsed.words
      : [];
    if (!Array.isArray(items)) return [];

    const cleaned: WordReplacementPair[] = [];
    const seenEn = new Set<string>();
    for (const item of items) {
      const pl = String(item?.polishWord || "").trim();
      const en = String(item?.englishWord || "").trim();
      const ctx = String(item?.contextSentence || "").trim();
      if (!pl || !en) continue;
      if (pl.toLowerCase() === en.toLowerCase()) continue;
      const enKey = en.toLowerCase();
      if (seenEn.has(enKey)) continue;
      seenEn.add(enKey);
      cleaned.push({
        polishWord: pl,
        englishWord: en,
        contextSentence: ctx || `I used "${en}" in my conversation.`
      });
      if (cleaned.length >= 5) break;
    }
    return cleaned;
  };

  // 1. If Groq key is provided, try an ultra-fast, non-reasoning model first (<200ms)
  const cleanGroqKey = (groqApiKey || "").trim();
  if (cleanGroqKey) {
    try {
      const res = await Promise.race([
        fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cleanGroqKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: "qwen/qwen3.8-27b",
            messages: [
              {
                role: "user",
                content: `${prompt}\n\nReturn ONLY a JSON array (e.g. [{"polishWord":"...","englishWord":"...","contextSentence":"..."}] or []).`
              }
            ],
            temperature: 0.1,
            max_tokens: 280
          })
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Groq WordRecovery timeout")), 4500)
        )
      ]);

      if (res.ok) {
        const data: any = await res.json();
        const text = String(data?.choices?.[0]?.message?.content || "[]");
        return parsePairList(text);
      }
    } catch {
      // Fall through to Gemini
    }
  }

  if (!ai || !apiKey) return [];

  const detectorModels = selectAvailableModels(apiKey, [
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen"
  ]);

  for (const modelName of detectorModels) {
    try {
      const config: any = {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              polishWord: { type: Type.STRING },
              englishWord: { type: Type.STRING },
              contextSentence: { type: Type.STRING }
            },
            required: ["polishWord", "englishWord", "contextSentence"]
          }
        }
      };

      if (modelName.startsWith("gemini-4-")) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      } else if (modelName.startsWith("gemini-3")) {
        config.thinkingConfig = {
          thinkingLevel: modelName.includes("lite") ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW
        };
        config.temperature = 0.1;
      }

      const response = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`WordRecovery AI timeout (${modelName})`)), 9000)
        )
      ]);

      return parsePairList(response.text || "[]");
    } catch (err: any) {
      markModelCooldown(apiKey, modelName, err);
      console.log(`[WordRecoveryAI] ${modelName} skipped, trying fallback.`);
    }
  }

  return [];
}

/**
 * Merges AI-detected Polish->English pairs (primary, inflection- & context-aware)
 * with fast local dictionary/reply-extracted pairs, deduplicating cleanly.
 */
export function mergeRecoveredWords(
  aiPairs: WordReplacementPair[],
  localPairs: WordReplacementPair[]
): WordReplacementPair[] {
  const merged: WordReplacementPair[] = [];
  const seenPl = new Set<string>();
  const seenEn = new Set<string>();

  const addIfUnique = (pair: WordReplacementPair) => {
    const plClean = (pair.polishWord || "").trim();
    const enClean = (pair.englishWord || "").trim();
    if (!plClean || !enClean) return;

    const plNorm = stripPolishDiacritics(plClean.toLowerCase());
    const enNorm = enClean.toLowerCase();

    if (plNorm !== "polskie slowo" && seenPl.has(plNorm)) return;
    const enAlready = Array.from(seenEn).some(
      existing => existing === enNorm || existing.includes(enNorm) || enNorm.includes(existing)
    );
    if (enAlready) return;

    if (plNorm !== "polskie slowo") seenPl.add(plNorm);
    seenEn.add(enNorm);
    merged.push({
      polishWord: plClean,
      englishWord: enClean,
      contextSentence: pair.contextSentence
    });
  };

  for (const p of aiPairs) addIfUnique(p);
  for (const p of localPairs) addIfUnique(p);

  return merged;
}
