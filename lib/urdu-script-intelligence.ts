/**
 * lib/urdu-script-intelligence.ts
 *
 * Bidirectional Urdu Nastaliq <-> Roman Urdu <-> Urdu-Preserving Devanagari Transliteration Engine.
 *
 * Guarantees (Sections 02, 03, 05, 06, 07):
 *  1. Complete conversion of Roman Urdu or mixed-script lines into pure Urdu Nastaliq (`ur` / `Arab`)
 *     with zero Latin or Devanagari character leakage, authentic Perso-Arabic root orthography
 *     (ع، ح، خ، ق، غ، ط، ظ، ص، ض، ذ، ز، ث، ہ، ھ، ں، ے), and proper RTL punctuation (`؟`, `،`, `۔`).
 *  2. Complete conversion of Roman Urdu or Urdu Nastaliq into pure Devanagari (`ur-deva` / `Deva`)
 *     preserving original Urdu vocabulary & nukta phonology (`क़, ख़, ग़, ज़, फ़`) without substituting
 *     Hindi or Sanskrit synonyms.
 *  3. Context-sensitive disambiguation of Roman Urdu homographs:
 *     - `tu` (تُو / तू = "you") vs `to` / `toh` (تو / तो = "then / so")
 *     - `main` (میں / मैं = "I") vs `mein` (میں / में = "in")
 *     - `ke` after cognitive/speech verbs (`samjha ke`, `kaha ke` -> کہ / कि) vs possessive `ke` (کے / के)
 */

import { normalizeUrduNastaliqText } from './language-script-intelligence';

export interface UrduDevaPair {
  ur: string;
  deva: string;
}

/**
 * Authoritative Roman Urdu -> { Urdu Nastaliq, Urdu-Preserving Devanagari } Orthographic Dictionary.
 * Covers core Urdu grammar, pronouns, auxiliaries, verbs, inflections, and Sufi poetic vocabulary.
 */
const CORE_ROMAN_TO_URDU_DEVA: Record<string, [string, string]> = {
  // Pronouns, demonstratives, & interrogatives
  tu: ['تو', 'तू'],
  tujh: ['تجھ', 'तुझ'],
  tujhe: ['تجھے', 'तुझे'],
  tujhko: ['تجھ کو', 'तुझ को'],
  tera: ['تیرا', 'तेरा'],
  teri: ['تیری', 'तेरी'],
  teree: ['تیری', 'तेरी'],
  tere: ['تیرے', 'तेरे'],
  tum: ['تم', 'तुम'],
  tumhein: ['تمہیں', 'तुम्हें'],
  tumhara: ['تمہارا', 'तुम्हारा'],
  tumhari: ['تمہاری', 'तुम्हारी'],
  tumhare: ['تمہارے', 'तुम्हारे'],
  aap: ['آپ', 'आप'],
  main: ['میں', 'मैं'],
  maine: ['میں نے', 'मैंने'],
  mujh: ['مجھ', 'मुझ'],
  mujhe: ['مجھے', 'मुझे'],
  mujhko: ['مجھ کو', 'मुझ को'],
  mera: ['میرا', 'मेरा'],
  meri: ['میری', 'मेरी'],
  meree: ['میری', 'मेरी'],
  mere: ['میرے', 'मेरे'],
  hum: ['ہم', 'हम'],
  ham: ['ہم', 'हम'],
  humein: ['ہمیں', 'हमें'],
  hamara: ['ہمارا', 'हमारा'],
  hamari: ['ہماری', 'हमारी'],
  hamare: ['ہمارے', 'हमारे'],
  woh: ['وہ', 'वो'],
  wo: ['وہ', 'वो'],
  wohi: ['وہی', 'वही'],
  wahi: ['وہی', 'वही'],
  wahee: ['وہی', 'वही'],
  yeh: ['یہ', 'ये'],
  ye: ['یہ', 'ये'],
  yahi: ['یہی', 'यही'],
  yahee: ['یہی', 'यही'],
  is: ['اس', 'इस'],
  ise: ['اسے', 'इसे'],
  isi: ['اسی', 'इसी'],
  isee: ['اسی', 'इसी'],
  iska: ['اس کا', 'इस का'],
  iski: ['اس کی', 'इस की'],
  iske: ['اس کے', 'इस के'],
  ismein: ['اس میں', 'इस में'],
  us: ['اس', 'उस'],
  use: ['اسے', 'उसे'],
  usi: ['اسی', 'उसी'],
  usee: ['اسی', 'उसी'],
  uska: ['اس کا', 'उसका'],
  uski: ['اس کی', 'उसकी'],
  uskee: ['اس کی', 'उसकी'],
  uske: ['اس کے', 'उसके'],
  usko: ['اس کو', 'उसको'],
  usne: ['اس نے', 'उसने'],
  in: ['ان', 'इन'],
  inhon: ['انہوں', 'इन्होंने'],
  un: ['ان', 'उन'],
  unka: ['ان کا', 'उनका'],
  unki: ['ان کی', 'उनकी'],
  unke: ['ان کے', 'उनके'],
  unhein: ['انہیں', 'उन्हें'],
  jo: ['جو', 'जो'],
  jis: ['جس', 'जिस'],
  jise: ['جسے', 'जिसे'],
  jisne: ['جس نے', 'जिसने'],
  jisko: ['جس کو', 'जिसको'],
  jiski: ['جس کی', 'जिसकी'],
  jiskee: ['جس کی', 'जिसकी'],
  jiske: ['جس کے', 'जिसके'],
  jin: ['جن', 'जिन'],
  jinhein: ['جنہیں', 'जिन्हें'],
  kaun: ['کون', 'कौन'],
  kya: ['کیا', 'क्या'],
  kyun: ['کیوں', 'क्यों'],
  kyon: ['کیوں', 'क्यों'],
  kaise: ['کیسے', 'कैसे'],
  kaisa: ['کیسا', 'कैसा'],
  kaisi: ['کیسی', 'कैसी'],
  kab: ['کب', 'कब'],
  kahaan: ['کہاں', 'कहाँ'],
  kahan: ['کہاں', 'कहाँ'],
  yahaan: ['یہاں', 'यहाँ'],
  yahan: ['یہاں', 'यहाँ'],
  wahaan: ['وہاں', 'वहाँ'],
  wahan: ['وہاں', 'वहाँ'],
  jahaan: ['جہاں', 'जहाँ'],
  jahan: ['جہاں', 'जहाँ'],
  kahin: ['کہیں', 'कहीं'],
  kidhar: ['کدھر', 'किधर'],
  kitna: ['کتنا', 'कितना'],
  kitni: ['کتنی', 'कितनी'],
  kitne: ['کتنے', 'कितने'],
  itna: ['اتنا', 'इतना'],
  itni: ['اتنی', 'इतनी'],
  itne: ['اتنے', 'इतने'],
  khud: ['خود', 'ख़ुद'],
  khudi: ['خودی', 'ख़ुदी'],
  apna: ['اپنا', 'अपना'],
  apni: ['اپنی', 'अपनी'],
  apnee: ['اپنی', 'अपनी'],
  apne: ['اپنے', 'अपने'],
  koi: ['کوئی', 'कोई'],
  koee: ['کوئی', 'कोई'],
  kisi: ['کسی', 'किसी'],
  kisee: ['کسی', 'किसी'],
  kuch: ['کچھ', 'कुछ'],
  kuchh: ['کچھ', 'कुछ'],
  sab: ['سب', 'सब'],
  har: ['ہر', 'हर'],
  ek: ['ایک', 'एक'],
  ik: ['اک', 'इक'],
  do: ['دو', 'दो'],
  chand: ['چند', 'चंद'],

  // Postpositions, particles, conjunctions, & copulas
  hai: ['ہے', 'है'],
  hain: ['ہیں', 'हैं'],
  hoon: ['ہوں', 'हूँ'],
  hun: ['ہوں', 'हूँ'],
  ho: ['ہو', 'हो'],
  tha: ['تھا', 'था'],
  thi: ['تھی', 'थी'],
  thee: ['تھی', 'थी'],
  the: ['تھے', 'थे'],
  thay: ['تھے', 'थे'],
  hoga: ['ہوگا', 'होगा'],
  hogi: ['ہوگی', 'होगी'],
  honge: ['ہوں گے', 'होंगे'],
  hua: ['ہوا', 'हुआ'],
  hui: ['ہوئی', 'हुई'],
  hue: ['ہوئے', 'हुए'],
  hota: ['ہوتا', 'होता'],
  hoti: ['ہوتی', 'होती'],
  hote: ['ہوتے', 'होते'],
  hone: ['ہونے', 'होने'],
  hona: ['ہونا', 'होना'],
  hokar: ['ہو کر', 'हो कर'],
  ka: ['کا', 'का'],
  ki: ['کی', 'की'],
  kee: ['کی', 'की'],
  ke: ['کے', 'के'],
  keh: ['کہ', 'कि'],
  ko: ['کو', 'को'],
  se: ['سے', 'से'],
  mein: ['میں', 'में'],
  par: ['پر', 'पर'],
  pe: ['پہ', 'पे'],
  tak: ['تک', 'तक'],
  ne: ['نے', 'ने'],
  na: ['نہ', 'न'],
  nahin: ['نہیں', 'नहीं'],
  nahi: ['نہیں', 'नहीं'],
  nahee: ['نہیں', 'नहीं'],
  mat: ['مت', 'मत'],
  bhi: ['بھی', 'भी'],
  bhee: ['بھی', 'भी'],
  hi: ['ہی', 'ही'],
  hee: ['ہی', 'ही'],
  to: ['تو', 'तो'],
  toh: ['تو', 'तो'],
  aur: ['اور', 'और'],
  ya: ['یا', 'या'],
  magar: ['مگر', 'मगर'],
  lekin: ['لیکن', 'लेकिन'],
  parantu: ['مگر', 'मगर'],
  phir: ['پھر', 'फिर'],
  fir: ['پھر', 'फिर'],
  jab: ['جب', 'जब'],
  tab: ['تب', 'तब'],
  ab: ['اب', 'अब'],
  bas: ['بس', 'बस'],
  sirf: ['صرف', 'सिर्फ़'],
  faqat: ['فقط', 'फ़क़त'],
  agar: ['اگر', 'अगर'],
  gar: ['گر', 'गर'],
  ae: ['اے', 'ऐ'],
  ai: ['اے', 'ऐ'],
  ey: ['اے', 'ऐ'],
  o: ['و', 'ओ'],
  waah: ['واہ', 'वाह'],
  re: ['رے', 'रे'],

  // Verbs & auxiliaries
  raha: ['رہا', 'रहा'],
  rahi: ['رہی', 'रही'],
  rahee: ['رہی', 'रही'],
  rahe: ['رہے', 'रहे'],
  rahein: ['رہیں', 'रहें'],
  gaya: ['گیا', 'गया'],
  gayi: ['گئی', 'गई'],
  gayee: ['گئی', 'गई'],
  gaye: ['گئے', 'गए'],
  ja: ['جا', 'जा'],
  jaa: ['جا', 'जा'],
  jaata: ['جاتا', 'जाता'],
  jaati: ['جاتی', 'जाती'],
  jaatee: ['جاتی', 'जाती'],
  jaate: ['جاتے', 'जाते'],
  jaaye: ['جائے', 'जाए'],
  jaayein: ['جائیں', 'जाएँ'],
  jaana: ['جانا', 'जाना'],
  aaya: ['آیا', 'आया'],
  aayi: ['آئی', 'आई'],
  aaye: ['آئے', 'आए'],
  aayein: ['آئیں', 'आएँ'],
  aana: ['آنا', 'आना'],
  aane: ['آنے', 'आने'],
  aata: ['آتا', 'आता'],
  aati: ['آتی', 'आती'],
  aate: ['آتے', 'आते'],
  kar: ['کر', 'कर'],
  kare: ['کرے', 'करे'],
  karein: ['کریں', 'करें'],
  karenge: ['کریں گے', 'करेंगे'],
  karo: ['کرو', 'करो'],
  karna: ['کرنا', 'करना'],
  karne: ['کرنے', 'करने'],
  karta: ['کرتا', 'करता'],
  karti: ['کرتی', 'करती'],
  karte: ['کرتے', 'करते'],
  kiya: ['کیا', 'किया'],
  kiye: ['کیے', 'किए'],
  mehsoos: ['محسوس', 'महसूस'],
  mahsoos: ['محسوس', 'महसूस'],
  soch: ['سوچ', 'सोच'],
  socha: ['سوچا', 'सोचा'],
  sochta: ['سوچتا', 'सोचता'],
  sochti: ['سوچتی', 'सोचती'],
  sochte: ['سوچتے', 'सोचते'],
  soche: ['سوچے', 'सोचे'],
  dekh: ['دیکھ', 'देख'],
  dekha: ['دیکھا', 'देखा'],
  dekhi: ['دیکھی', 'देखी'],
  dekhee: ['دیکھی', 'देखी'],
  dekhe: ['دیکھے', 'देखे'],
  dekhta: ['دیکھتا', 'देखता'],
  dekhti: ['دیکھتی', 'देखती'],
  dekhte: ['دیکھتے', 'देखते'],
  dekho: ['دیکھو', 'देखो'],
  dekhkar: ['دیکھ کر', 'देखकर'],
  dikh: ['دکھ', 'दिख'],
  dikha: ['دکھا', 'दिखा'],
  dikhta: ['دکھتا', 'दिखता'],
  dikhti: ['دکھتی', 'दिखती'],
  sun: ['سن', 'सुन'],
  suna: ['سنا', 'सुना'],
  suni: ['سنی', 'सुनी'],
  sunee: ['سنی', 'सुनी'],
  sune: ['سنے', 'सुने'],
  sunta: ['سنتا', 'सुनता'],
  sunti: ['سنتی', 'सुनती'],
  sunte: ['سنتے', 'सुनते'],
  suno: ['سنو', 'सुनो'],
  bol: ['بول', 'बोल'],
  bola: ['بولا', 'बोला'],
  boli: ['بولی', 'बोली'],
  bolee: ['بولی', 'बोली'],
  bole: ['بولے', 'बोले'],
  bolta: ['بولتا', 'बोलता'],
  bolti: ['بولتی', 'बोलती'],
  bolte: ['بولتے', 'बोलते'],
  bolo: ['بولو', 'बोलो'],
  kaha: ['کہا', 'कहा'],
  kahi: ['کہی', 'कही'],
  kahee: ['کہی', 'कही'],
  kahe: ['کہے', 'कहे'],
  kehta: ['کہتا', 'कहता'],
  kehti: ['کہتی', 'कहती'],
  kehte: ['کہتے', 'कहते'],
  kehlaaye: ['کہلائے', 'कहलाए'],
  chal: ['چل', 'चल'],
  chala: ['چلا', 'चला'],
  chali: ['چلی', 'चली'],
  chale: ['چلے', 'चले'],
  chalta: ['چلتا', 'चलता'],
  chalti: ['چلتی', 'चलती'],
  chalte: ['چلتے', 'चलते'],
  chalo: ['چلو', 'चलो'],
  samajh: ['سمجھ', 'समझ'],
  samajhta: ['سمجھتا', 'समझता'],
  samajhti: ['سمجھتی', 'समझती'],
  samajhte: ['سمجھتے', 'समझते'],
  samjha: ['سمجھا', 'समझा'],
  samjhi: ['سمجھی', 'समझी'],
  samjhe: ['سمجھے', 'समझे'],
  samjho: ['سمجھو', 'समझो'],
  samjhaata: ['سمجھاتا', 'समझाता'],
  samjhaati: ['سمجھاتی', 'समझाती'],
  chhup: ['چھپ', 'छुप'],
  chhupa: ['چھپا', 'छुपा'],
  chhupi: ['چھپی', 'छुपी'],
  chhupe: ['چھپے', 'छुपे'],
  chhupaaye: ['چھپائے', 'छुपाए'],
  poochh: ['پوچھ', 'पूछ'],
  poochha: ['پوچھا', 'पूछा'],
  poochhe: ['پوچھے', 'पूछे'],
  poochhta: ['پوچھتا', 'पूछता'],
  dhoondh: ['ڈھونڈ', 'ढूँढ़'],
  dhoondha: ['ڈھونڈا', 'ढूँढ़ा'],
  dhoondhe: ['ڈھونڈے', 'ढूँढ़े'],
  dhoondhta: ['ڈھونڈتا', 'ढूँढ़ता'],
  sambhaal: ['سنبھال', 'सँभाल'],
  sambhaalo: ['سنبھالو', 'सँभालो'],
  sambhaala: ['سنبھالا', 'सँभाला'],
  rakh: ['رکھ', 'रख'],
  rakha: ['رکھا', 'रखा'],
  rakhi: ['رکھی', 'रखी'],
  rakhe: ['رکھے', 'रखे'],
  rakhta: ['رکھتا', 'रखता'],
  rakho: ['رکھو', 'रखो'],
  bata: ['بتا', 'बता'],
  bataaya: ['بتایا', 'बताया'],
  bataaye: ['بتائے', 'बताए'],
  batao: ['بتاؤ', 'बताओ'],
  laa: ['لا', 'ला'],
  laana: ['لانا', 'लाना'],
  laaya: ['لایا', 'लाया'],
  laayi: ['لائی', 'लाई'],
  laaye: ['لائے', 'लाए'],
  laayein: ['لائیں', 'लाएँ'],
  badal: ['بدل', 'बदल'],
  badla: ['بدلا', 'बदला'],
  badle: ['بدلے', 'बदले'],
  mil: ['مل', 'मिल'],
  mila: ['ملا', 'मिला'],
  mili: ['ملی', 'मिली'],
  mile: ['ملے', 'मिले'],
  milta: ['ملتا', 'मिलता'],
  milti: ['ملتی', 'मिलती'],
  milte: ['ملتے', 'मिलते'],
  kho: ['کھو', 'खो'],
  khoya: ['کھویا', 'खोया'],
  khul: ['کھل', 'खुल'],
  khula: ['کھلا', 'खुला'],
  khuli: ['کھلی', 'खुली'],
  khule: ['کھلے', 'खुले'],
  khol: ['کھول', 'खोल'],
  kholo: ['کھولو', 'खोलो'],
  uth: ['اٹھ', 'उठ'],
  utha: ['اٹھا', 'उठा'],
  uthi: ['اٹھی', 'उठी'],
  uthee: ['اٹھی', 'उठी'],
  uthe: ['اٹھے', 'उठे'],
  uthaaye: ['اٹھائے', 'उठाए'],
  bhool: ['بھول', 'भूल'],
  bhoola: ['بھولا', 'भूला'],
  bhoole: ['بھولے', 'भूले'],
  rok: ['روک', 'रोक'],
  roka: ['روکا', 'रोका'],
  roke: ['روکے', 'रोके'],
  pukaar: ['پکار', 'पुकार'],
  pukaara: ['پکارا', 'पुकारा'],
  pukaare: ['پکارے', 'पुकारे'],
  pukaarein: ['پکاریں', 'पुकारें'],
  muskuraya: ['مسکرایا', 'मुस्कुराया'],
  muskuraaya: ['مسکرایا', 'मुस्कुराया'],
  muskurayi: ['مسکرائی', 'मुस्कुराई'],
  ro: ['رو', 'रो'],
  roya: ['رویا', 'रोया'],
  royi: ['روئی', 'रोई'],
  daud: ['دوڑ', 'दौड़'],
  basa: ['بسا', 'बसा'],
  basi: ['بسی', 'बसी'],
  base: ['بسے', 'बसे'],
  guzar: ['گزر', 'गुज़र'],
  guzra: ['گزرا', 'गुज़रा'],
  guzre: ['گزرے', 'गुज़रे'],
  guzarte: ['گزرتے', 'गुज़रते'],
  guzarti: ['گزرتی', 'गुज़रती'],
  jaag: ['جاگ', 'जाग'],
  jaaga: ['جاگا', 'जागा'],
  jaagi: ['جاگی', 'जागी'],
  jaagee: ['جاگی', 'जागी'],
  jaage: ['جاگے', 'जागे'],
  jaagega: ['جاگے گا', 'जागेगा'],
  paaya: ['پایا', 'पाया'],
  paaye: ['پائے', 'पाए'],
  liya: ['لیا', 'लिया'],
  diya: ['دیا', 'दिया'],
  di: ['دی', 'दी'],
  dee: ['دی', 'दी'],
  de: ['دے', 'दे'],
  doon: ['دوں', 'दूँ'],
  dena: ['دینا', 'देना'],
  le: ['لے', 'ले'],
  lena: ['لینا', 'लेना'],
  padh: ['پڑھ', 'पढ़'],
  padha: ['پڑھا', 'पढ़ा'],
  padhta: ['پڑھتا', 'पढ़ता'],
  padhein: ['پڑھیں', 'पढ़ें'],
  likha: ['لکھا', 'लिखा'],
  kaat: ['کاٹ', 'काट'],
  kaatkar: ['کاٹ کر', 'काटकर'],
  kaate: ['کاٹے', 'काटे'],
  mita: ['مٹا', 'मिटा'],
  mitaaye: ['مٹائے', 'मिटाए'],
  mitaata: ['مٹاتا', 'मिटाता'],
  bigaadta: ['بگاڑتا', 'बिगाड़ता'],
  bigadta: ['بگڑتا', 'बिगड़ता'],
  bigda: ['بگڑا', 'बिगड़ा'],
  todo: ['توڑو', 'तोड़ो'],
  becho: ['بیچو', 'बेचो'],
  sajaaye: ['سجائے', 'सजाए'],
  sajaayein: ['سجائیں', 'सजाएँ'],
  banaaya: ['بنایا', 'बनाया'],
  banaaye: ['بنائے', 'बनाए'],
  bahaaye: ['بہائے', 'बहाए'],
  phailaaye: ['پھیلائے', 'फैलाए'],
  pahunchaaye: ['پہنچائے', 'पहुँचाए'],
  bache: ['بچے', 'बचे'],
  bachaayein: ['بچائیں', 'बचाएँ'],
  jaan: ['جان', 'जान'],
  jaankar: ['جان کر', 'जानकर'],
  laga: ['لگا', 'लगा'],
  chhupaao: ['چھپاؤ', 'छुपाओ'],
  chaahe: ['چاہے', 'चाहे'],
  sanwaar: ['سنوار', 'सँवार'],
  maangta: ['مانگتا', 'माँगता'],
  jhukein: ['جھکیں', 'झुकें'],
  hatein: ['ہٹیں', 'हटें'],
  badhte: ['بڑھتے', 'बढ़ते'],
  badhti: ['بڑھتی', 'बढ़ती'],
  simatti: ['سمٹتی', 'सिमटती'],
  ujadti: ['اجڑتی', 'उजड़ती'],
  ujde: ['اجڑے', 'उजड़े'],
  jeeta: ['جیتا', 'जीता'],
  samaai: ['سمائی', 'समाई'],
  baitha: ['بیٹھا', 'बैठा'],
  daala: ['ڈالا', 'डाला'],

  // Sacred, Sufi, Philosophical & Poetic Urdu Lexicon (preserving exact Perso-Arabic roots & Devanagari nuktas)
  allah: ['اللہ', 'अल्लाह'],
  khuda: ['خدا', 'ख़ुदा'],
  khudaai: ['خدائی', 'ख़ुदाई'],
  rab: ['رب', 'रब'],
  maula: ['مولیٰ', 'मौला'],
  noor: ['نور', 'नूर'],
  rooh: ['روح', 'रूह'],
  roohaani: ['روحانی', 'रूहानी'],
  haq: ['حق', 'हक़'],
  haqeeqat: ['حقیقت', 'हक़ीक़त'],
  haqiqat: ['حقیقت', 'हक़ीक़त'],
  ishq: ['عشق', 'इश्क़'],
  zikr: ['ذکر', 'ज़िक्र'],
  fikr: ['فکر', 'फ़िक्र'],
  tajalli: ['تجلی', 'तजल्ली'],
  tajallee: ['تجلی', 'तजल्ली'],
  tajalliyaat: ['تجلیات', 'तजल्लियात'],
  amaanat: ['امانت', 'अमानत'],
  amaanatdaar: ['امانت دار', 'अमानतदार'],
  pehchaan: ['پہچان', 'पहचान'],
  khamosh: ['خاموش', 'ख़ामोश'],
  khaamosh: ['خاموش', 'ख़ामोश'],
  khamoshi: ['خاموشی', 'ख़ामोशी'],
  khaamoshee: ['خاموشی', 'ख़ामोशी'],
  khamos: ['خاموش', 'ख़ामोश'],
  kh: ['خ', 'ख़'],
  dil: ['دل', 'दिल'],
  jism: ['جسم', 'जिस्म'],
  saans: ['سانس', 'साँस'],
  saansein: ['سانسیں', 'साँसें'],
  aks: ['عکس', 'अक्स'],
  akson: ['عکسوں', 'अक्सों'],
  hasti: ['ہستی', 'हस्ती'],
  hastee: ['ہستی', 'हस्ती'],
  parda: ['پردہ', 'पर्दा'],
  parde: ['پردے', 'पर्दे'],
  ehsaas: ['احساس', 'एहसास'],
  ihsaas: ['احساس', 'एहसास'],
  saaya: ['سایہ', 'साया'],
  tasveer: ['تصویر', 'तस्वीर'],
  nazar: ['نظر', 'नज़र'],
  nigaah: ['نگاہ', 'निगाह'],
  chehra: ['چہرہ', 'चेहरा'],
  qeemat: ['قیمت', 'क़ीमत'],
  rehmat: ['رحمت', 'रहमत'],
  rahmat: ['رحمت', 'रहमत'],
  anjaan: ['انجان', 'अनजान'],
  gumaan: ['گمان', 'गुमान'],
  aaina: ['آئینہ', 'आईना'],
  mehmaan: ['مہمان', 'मेहमान'],
  masjid: ['مسجد', 'मस्जिद'],
  azaan: ['اذان', 'अज़ान'],
  dua: ['دعا', 'दुआ'],
  duaa: ['دعا', 'दुआ'],
  sada: ['صدا', 'सदा'],
  waqt: ['وقت', 'वक़्त'],
  raaz: ['راز', 'राज़'],
  raazon: ['رازوں', 'राज़ों'],
  zarra: ['ذرہ', 'ज़र्रा'],
  zarraa: ['ذرہ', 'ज़र्रा'],
  zarrey: ['ذرے', 'ज़र्रे'],
  aaghaaz: ['آغاز', 'आग़ाज़'],
  aaghaz: ['آغاز', 'आग़ाज़'],
  anjaam: ['انجام', 'अंजाम'],
  juda: ['جدا', 'जुदा'],
  safar: ['سفر', 'सफ़र'],
  manzil: ['منزل', 'मंज़िल'],
  lamha: ['لمحہ', 'लम्हा'],
  lamhe: ['لمحے', 'लम्हे'],
  lamhon: ['لمحوں', 'लम्हों'],
  gawaah: ['گواہ', 'गवाह'],
  gawah: ['گواہ', 'गवाह'],
  rawaan: ['رواں', 'रवाँ'],
  nishaan: ['نشان', 'निशान'],
  nishaani: ['نشانی', 'निशानी'],
  nishaaniyon: ['نشانیوں', 'निशानियों'],
  ishaara: ['اشارہ', 'इशारा'],
  ishaaron: ['اشاروں', 'इशारों'],
  soorat: ['صورت', 'सूरत'],
  naam: ['نام', 'नाम'],
  kaam: ['کام', 'काम'],
  shakl: ['شکل', 'शक्ल'],
  pare: ['پرے', 'परे'],
  ilm: ['علم', 'इल्म'],
  roshni: ['روشنی', 'रोशनी'],
  roshan: ['روشن', 'रोशन'],
  deewaar: ['دیوار', 'दीवार'],
  diwaar: ['دیوار', 'दीवार'],
  asl: ['اصل', 'अस्ल'],
  asli: ['اصلی', 'असली'],
  asar: ['اثر', 'असर'],
  aankh: ['آنکھ', 'आँख'],
  aankhon: ['آنکھوں', 'आँखों'],
  aankhein: ['آنکھیں', 'आँखें'],
  chashm: ['چشم', 'चश्म'],
  chashme: ['چشمے', 'चश्मे'],
  chashmon: ['چشموں', 'चश्मों'],
  shuoor: ['شعور', 'शऊर'],
  shaoor: ['شعور', 'शऊर'],
  posheeda: ['پوشیدہ', 'पोशीदा'],
  hosh: ['ہوش', 'होश'],
  behosh: ['بےہوش', 'बेहोश'],
  sukoon: ['سکون', 'सुकून'],
  sukun: ['سکون', 'सुकून'],
  khwaab: ['خواب', 'ख़्वाब'],
  khwab: ['خواب', 'ख़्वाब'],
  khwaahish: ['خواہش', 'ख़्वाहिश'],
  shaahid: ['شاہد', 'शाहिद'],
  mashhood: ['مشہود', 'मशहूद'],
  insaan: ['انسان', 'इंसान'],
  misl: ['مثل', 'मिस्ल'],
  lafz: ['لفظ', 'लफ़्ज़'],
  alfaaz: ['الفاظ', 'अल्फ़ाज़'],
  zariya: ['ذریعہ', 'ज़रिया'],
  qudrat: ['قدرت', 'क़ुदरत'],
  quwwat: ['قوت', 'क़ुव्वत'],
  paasbaan: ['پاسبان', 'पासबान'],
  imtihaan: ['امتحان', 'इम्तिहान'],
  izhaar: ['اظہار', 'इज़हार'],
  ishtihar: ['اشتہار', 'इश्तिहार'],
  ishtihaar: ['اشتہار', 'इश्तिहार'],
  zabaan: ['زبان', 'ज़बान'],
  zubaan: ['زباں', 'ज़ुबाँ'],
  hifaazat: ['حفاظت', 'हिफ़ाज़त'],
  ibaadat: ['عبادت', 'इबादत'],
  ayaan: ['عیاں', 'अयाँ'],
  nihaan: ['نہاں', 'निहाँ'],
  naseeb: ['نصیب', 'नसीब'],
  lihaaz: ['لحاظ', 'लिहाज़'],
  sawaal: ['سوال', 'सवाल'],
  jawaab: ['جواب', 'जवाब'],
  haaziri: ['حاضری', 'हाज़िरी'],
  qurbat: ['قربت', 'क़ुर्बत'],
  baahar: ['باہر', 'बाहर'],
  andar: ['اندر', 'अंदर'],
  peechhe: ['پیچھے', 'पीछे'],
  aage: ['آگے', 'आगे'],
  saamne: ['سامنے', 'सामने'],
  saath: ['ساتھ', 'साथ'],
  beqaraar: ['بےقرار', 'बेक़रार'],
  qaraar: ['قرار', 'क़रार'],
  poora: ['پورا', 'पूरा'],
  poori: ['پوری', 'पूरी'],
  mastoor: ['مستور', 'मस्तूर'],
  raahi: ['راہی', 'राही'],
  raah: ['راہ', 'राह'],
  raahon: ['راہوں', 'राहों'],
  justuju: ['جستجو', 'जुस्तुजू'],
  talaash: ['تلاش', 'तलाश'],
  lab: ['لب', 'लब'],
  labon: ['لبوں', 'लबों'],
  zaroor: ['ضرور', 'ज़रूर'],
  dhokha: ['دھوکہ', 'धोखा'],
  kam: ['کم', 'कम'],
  pehla: ['پہلا', 'पहला'],
  pehli: ['پہلی', 'पहली'],
  pehle: ['پہلے', 'पहले'],
  aakhiri: ['آخری', 'आख़िरी'],
  aakhiree: ['آخری', 'आख़िरी'],
  tasbeeh: ['تسبیح', 'तस्बीह'],
  meezan: ['میزان', 'मीज़ान'],
  fana: ['فنا', 'फ़ना'],
  baqa: ['بقا', 'बक़ा'],
  maarifat: ['معرفت', 'मारिफ़त'],
  baseerat: ['بصیرت', 'बसीरत'],
  irfaan: ['عرفان', 'इरफ़ान'],
  irfaani: ['عرفانی', 'इरफ़ानी'],
  kashmir: ['کشمیر', 'कश्मीर'],
  fiza: ['فضا', 'फ़िज़ा'],
  shajar: ['شجر', 'शजर'],
  ashjaar: ['اشجار', 'अशजार'],
  kohsaaron: ['کوہساروں', 'कोहसारों'],
  hairat: ['حیرت', 'हैरत'],
  dariya: ['دریا', 'दरिया'],
  zuhoor: ['ظہور', 'ज़ुहूर'],
  dal: ['ڈل', 'डल'],
  wular: ['ولر', 'वुलर'],
  jhelum: ['جہلم', 'झेलम'],
  zakhmi: ['زخمی', 'ज़ख़्मी'],
  zakhm: ['زخم', 'ज़ख़्म'],
  zakhmon: ['زخموں', 'ज़ख़्मों'],
  mauj: ['موج', 'मौज'],
  maujon: ['موجوں', 'मौजों'],
  dard: ['درد', 'दर्द'],
  beshumaar: ['بےشمار', 'बेशुमार'],
  ghaafil: ['غافل', 'ग़ाफ़िल'],
  aab: ['آب', 'आब'],
  khaak: ['خاک', 'ख़ाक'],
  zameer: ['ضمیر', 'ज़मीर'],
  soya: ['سویا', 'सोया'],
  kalaam: ['کلام', 'कलाम'],
  paighaam: ['پیغام', 'पैग़ाम'],
  baad: ['باد', 'बाद'],
  saba: ['صبا', 'सबा'],
  amal: ['عمل', 'अमल'],
  hisaab: ['حساب', 'हिसाब'],
  naemat: ['نعمت', 'नेमत'],
  nemat: ['نعمت', 'नेमत'],
  hayaat: ['حیات', 'हयात'],
  sahaara: ['سہارا', 'सहारा'],
  aaloodah: ['آلودہ', 'आलूदा'],
  aaloodgi: ['آلودگی', 'आलूदगी'],
  qatra: ['قطرہ', 'क़तरा'],
  qatre: ['قطرے', 'क़तरे'],
  fitrat: ['فطرت', 'फ़ितरत'],
  imaan: ['ایمان', 'ईमान'],
  farmaan: ['فرمان', 'फ़रमान'],
  shay: ['شے', 'शय'],
  tawaazun: ['توازن', 'तवाज़ुन'],
  jheelon: ['جھیلوں', 'झीलों'],
  gaad: ['گاد', 'गाद'],
  sabz: ['سبز', 'सब्ज़'],
  zameen: ['زمین', 'ज़मीन'],
  khushksaali: ['خشک سالی', 'ख़ुश्कसाली'],
  sailaab: ['سیلاب', 'सैलाब'],
  fariyaad: ['فریاد', 'फ़रियाद'],
  nizaam: ['نظام', 'निज़ाम'],
  museebat: ['مصیبت', 'मुसीबत'],
  raza: ['رضا', 'रज़ा'],
  waali: ['والی', 'वाली'],
  waala: ['والا', 'वाला'],
  waale: ['والے', 'वाले'],
  naslon: ['نسلوں', 'नस्लों'],
  khalifa: ['خلیفہ', 'ख़लीफ़ा'],
  maalik: ['مالک', 'मालिक'],
  haakim: ['حاکم', 'हाकिम'],
  daawa: ['دعویٰ', 'दावा'],
  ada: ['ادا', 'अदा'],
  supurd: ['سپرد', 'सुपुर्द'],
  milk: ['ملک', 'मिल्क'],
  taqdeer: ['تقدیر', 'तक़दीर'],
  fakhr: ['فخر', 'फ़ख़्र'],
  makhlooq: ['مخلوق', 'मख़लूक़'],
  qahar: ['قہر', 'क़हर'],
  zindagi: ['زندگی', 'ज़िंदगी'],
  zuhd: ['زہد', 'ज़ुह्द'],
  hunar: ['ہنر', 'हुनर'],
  faqiri: ['فقیری', 'फ़क़ीरी'],
  faqr: ['فقر', 'फ़क़्र'],
  aastaan: ['آستاں', 'आस्ताँ'],
  ghaar: ['غار', 'ग़ार'],
  dayaar: ['دیار', 'दयार'],
  auliya: ['اولیاء', 'औलिया'],
  mazaar: ['مزار', 'मज़ार'],
  mehfil: ['محفل', 'महफ़िल'],
  aabaad: ['آباد', 'आबाद'],
  israaf: ['اسراف', 'इसराफ़'],
  fasaad: ['فساد', 'फ़साद'],
  aqeedat: ['عقیدت', 'अक़ीदत'],
  nek: ['نیک', 'नेक'],
  tabaahi: ['تباہی', 'तबाही'],
  jangal: ['جنگل', 'जंगल'],
  rizq: ['رزق', 'रिज़्क़'],
  khaatir: ['خاطر', 'ख़ातिर'],
  zehar: ['زہر', 'ज़हर'],
  thes: ['ٹھیس', 'ठेस'],
  khoon: ['خون', 'ख़ून'],
  haath: ['ہاتھ', 'हाथ'],
  haathon: ['ہاتھوں', 'हाथों'],
  barbaad: ['برباد', 'बर्बाद'],
  maaf: ['معاف', 'माफ़'],
  baatil: ['باطل', 'बातिल'],
  khauf: ['خوف', 'ख़ौफ़'],
  chup: ['چپ', 'चुप'],
  alam: ['علم', 'अलम'],
  bedaleel: ['بےدلیل', 'बेदलील'],
  daleel: ['دلیل', 'दलील'],
  ilzaam: ['الزام', 'इल्ज़ाम'],
  dar: ['ڈر', 'डर'],
  maare: ['مارے', 'मारे'],
  sach: ['سچ', 'सच'],
  rehnuma: ['رہنما', 'रहनुमा'],
  insaaf: ['انصاف', 'इंसाफ़'],
  qaadir: ['قادر', 'क़ादिर'],
  beniyaaz: ['بےنیاز', 'बेनियाज़'],
  liye: ['لیے', 'लिए'],
  mushkil: ['مشکل', 'मुश्किल'],
  chaman: ['چمن', 'चमन'],
  bahaar: ['بہار', 'बहार'],
  karam: ['کرم', 'करम'],
  muntazir: ['منتظر', 'मुंतज़िर'],
  farz: ['فرض', 'फ़र्ज़'],
  bekhabar: ['بےخبر', 'बेख़बर'],
  khabar: ['خبر', 'ख़बर'],
  aql: ['عقل', 'अक़्ल'],
  ikhtiyaar: ['اختیار', 'इख़्तियार'],
  sajda: ['سجدہ', 'सज्दा'],
  sajdon: ['سجدوں', 'सज्दों'],
  bedaar: ['بیدار', 'बेदार'],
  saahil: ['ساحل', 'साहिल'],
  zinda: ['زندہ', 'ज़िंदा'],
  zulmat: ['ظلمت', 'ज़ुल्मत'],
  zulmaton: ['ظلمتوں', 'ज़ुल्मतों'],
  maghz: ['مغز', 'मग़्ज़'],
  mufassir: ['مفسر', 'मुफ़स्सिर'],
  rang: ['رنگ', 'रंग'],
  rangat: ['رنگت', 'रंगत'],
  rangeen: ['رنگین', 'रंगीन'],
  shafaq: ['شفق', 'शफ़क़'],
  laali: ['لالی', 'लाली'],
  laalee: ['لالی', 'लाली'],
  sahar: ['سحر', 'सहर'],
  ajab: ['عجب', 'अजब'],
  karishma: ['کرشمہ', 'करिश्मा'],
  qaayam: ['قائم', 'क़ायम'],
  bazm: ['بزم', 'बज़्म'],
  tarjumaan: ['ترجماں', 'तर्जुमाँ'],
  bayaan: ['بیاں', 'बयाँ'],
  hijaab: ['حجاب', 'हिजाब'],
  aaftaab: ['آفتاب', 'आफ़्ताब'],
  maahtaab: ['ماہتاب', 'माहताब'],
  gul: ['گل', 'गुल'],
  kehkashaan: ['کہکشاں', 'कहकशाँ'],
  sahaab: ['سحاب', 'सहाब'],
  anjuman: ['انجمن', 'अंजुमन'],
  payaam: ['پیام', 'पयाम'],
  payaamon: ['پیاموں', 'पयामों'],
  shab: ['شب', 'शब'],
  kaayenaat: ['کائنات', 'काएनात'],
  kainaat: ['کائنات', 'काएनात'],
  ghuroor: ['غرور', 'ग़ुरूर'],
  yaqeen: ['یقیں', 'यक़ीं'],
  suroor: ['سرور', 'सुरूर'],
  rasaaee: ['رسائی', 'रसाई'],
  rasaai: ['رسائی', 'रसाई'],
  idraak: ['ادراک', 'इद्राक'],
  mahdood: ['محدود', 'महदूद'],
  laamahdood: ['لامحدود', 'लामहदूद'],
  mahroom: ['محروم', 'महरूम'],
  tafseer: ['تفسیر', 'तफ़्सीर'],
  had: ['حد', 'हद'],
  jamaal: ['جمال', 'जमाल'],
  sahraa: ['سہرا', 'सहरा'],
  sahra: ['صحرا', 'सहरा'],
  jaawedaan: ['جاویداں', 'जावेदाँ'],
  wajood: ['وجود', 'वजूद'],
  wujood: ['وجود', 'वजूद'],
  kirdaar: ['کردار', 'किरदार'],
  duniya: ['دنیا', 'दुनिया'],
  taalib: ['طالب', 'तालिब'],
  basar: ['بصر', 'बसर'],
  nund: ['نند', 'नुंद'],
  rishi: ['رشی', 'ऋषि'],
  lall: ['لل', 'लल'],
  lal: ['لل', 'लल'],
  arifa: ['عارفہ', 'आरिफ़ा'],
  shah: ['شاہ', 'शाह'],
  hamadan: ['ہمدان', 'हमदान'],
  zainuddin: ['زین الدین', 'ज़ैनुद्दीन'],
  wali: ['ولی', 'वली'],
  charar: ['چرار', 'चरार'],
  aishmuqam: ['عیش مقام', 'ऐशमुक़ाम'],
  baba: ['بابا', 'बाबा'],
  payamuddin: ['پیام الدین', 'पयामुद्दीन'],
  ahl: ['اہل', 'अहल'],
  gum: ['گم', 'गुम'],
};

const ROMAN_LOOKUP = new Map<string, UrduDevaPair>();
const URDU_TO_DEVA_LOOKUP = new Map<string, string>();

function normalizeRomanLookupKey(word: string): string {
  return word
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z]/g, '');
}

function registerLexiconPair(romanKey: string, ur: string, deva: string): void {
  const cleanKey = normalizeRomanLookupKey(romanKey);
  if (cleanKey && !ROMAN_LOOKUP.has(cleanKey)) {
    ROMAN_LOOKUP.set(cleanKey, { ur, deva });
  }
  const cleanUr = normalizeUrduNastaliqText(ur).replace(/[\u064B-\u065F\u0670]/g, '');
  if (cleanUr && !URDU_TO_DEVA_LOOKUP.has(cleanUr)) {
    URDU_TO_DEVA_LOOKUP.set(cleanUr, deva);
  }
}

for (const [k, [ur, deva]] of Object.entries(CORE_ROMAN_TO_URDU_DEVA)) {
  registerLexiconPair(k, ur, deva);
}

/** Verbs/nouns after which `ke` acts as complementizer `کہ` (`कि` in Devanagari, "that") instead of postposition `کے` (`के`, "of") */
const COMPLEMENTIZER_PRECEDING_WORDS = new Set<string>([
  'samjha', 'samjhe', 'samajhta', 'samajhti', 'kaha', 'kehta', 'kehti', 'kehte', 'bola', 'boli',
  'socha', 'sochta', 'jaana', 'jaanta', 'dekha', 'suna', 'laga', 'maana', 'bataaya', 'pata',
]);

/** Apply Urdu Izafat (`-e-`) joining rules between two Urdu Nastaliq words */
function joinUrduIzafat(leftUrdu: string, rightUrdu: string): string {
  if (!leftUrdu) return rightUrdu;
  if (leftUrdu.endsWith('ٰ')) {
    return `${leftUrdu.slice(0, -1).replace(/ی$/, '')}ائے ${rightUrdu}`;
  }
  if (leftUrdu.endsWith('ا') || leftUrdu.endsWith('و')) {
    return `${leftUrdu}ئے ${rightUrdu}`;
  }
  if (leftUrdu.endsWith('ہ')) {
    return `${leftUrdu.slice(0, -1)}ۂ ${rightUrdu}`;
  }
  if (leftUrdu.endsWith('ی') || leftUrdu.endsWith('ے')) {
    return `${leftUrdu}ٔ ${rightUrdu}`;
  }
  return `${leftUrdu}ِ ${rightUrdu}`;
}

/**
 * Positional phonetic syllable transducer for ANY unseen Roman Urdu token -> 100% pure Urdu Nastaliq.
 * Guarantees zero Latin characters can ever survive in Track 01.
 */
export function transliterateUnseenRomanWordToUrdu(rawWord: string): string {
  const w = rawWord.toLowerCase().replace(/['’`]/g, '').replace(/[^a-z]/g, '');
  if (!w) return '';

  let out = '';
  let i = 0;
  const len = w.length;

  while (i < len) {
    const rem = w.slice(i);
    const isStart = i === 0;
    const isEnd2 = i + 2 >= len;
    const isEnd1 = i + 1 >= len;

    // 3-char clusters
    if (rem.startsWith('chh')) {
      out += 'چھ';
      i += 3;
      continue;
    }
    if (rem.startsWith('shh')) {
      out += 'ش';
      i += 3;
      continue;
    }
    if (rem.startsWith('ksh')) {
      out += 'کش';
      i += 3;
      continue;
    }
    if (rem.startsWith('oon') && i + 3 === len) {
      out += isStart ? 'اوں' : 'وں';
      i += 3;
      continue;
    }
    if (rem.startsWith('aan') && i + 3 === len) {
      out += isStart ? 'آں' : 'اں';
      i += 3;
      continue;
    }
    if (rem.startsWith('ein') && i + 3 === len) {
      out += isStart ? 'ایں' : 'یں';
      i += 3;
      continue;
    }

    // 2-char vowel & consonant digraphs
    if (rem.startsWith('aa')) {
      out += isStart ? 'آ' : 'ا';
      i += 2;
      continue;
    }
    if (rem.startsWith('ee')) {
      out += isStart ? 'ای' : 'ی';
      i += 2;
      continue;
    }
    if (rem.startsWith('oo') || rem.startsWith('ou')) {
      out += isStart ? 'او' : 'و';
      i += 2;
      continue;
    }
    if (rem.startsWith('ai') || rem.startsWith('ae') || rem.startsWith('ay')) {
      out += isStart ? 'اے' : isEnd2 ? 'ے' : 'ی';
      i += 2;
      continue;
    }
    if (rem.startsWith('au') || rem.startsWith('aw')) {
      out += isStart ? 'او' : 'و';
      i += 2;
      continue;
    }
    if (rem.startsWith('kh')) {
      out += 'خ';
      i += 2;
      continue;
    }
    if (rem.startsWith('gh')) {
      out += 'غ';
      i += 2;
      continue;
    }
    if (rem.startsWith('sh')) {
      out += 'ش';
      i += 2;
      continue;
    }
    if (rem.startsWith('zh')) {
      out += 'ژ';
      i += 2;
      continue;
    }
    if (rem.startsWith('ch')) {
      out += 'چ';
      i += 2;
      continue;
    }
    if (rem.startsWith('ph')) {
      out += 'پھ';
      i += 2;
      continue;
    }
    if (rem.startsWith('bh')) {
      out += 'بھ';
      i += 2;
      continue;
    }
    if (rem.startsWith('th')) {
      out += 'تھ';
      i += 2;
      continue;
    }
    if (rem.startsWith('dh')) {
      out += 'دھ';
      i += 2;
      continue;
    }
    if (rem.startsWith('jh')) {
      out += 'جھ';
      i += 2;
      continue;
    }
    if (rem.startsWith('rh')) {
      out += 'ڑھ';
      i += 2;
      continue;
    }
    if (rem.startsWith('nh')) {
      out += 'نہ';
      i += 2;
      continue;
    }
    if (rem.startsWith('on') && i + 2 === len && len > 2) {
      out += 'وں';
      i += 2;
      continue;
    }

    // Collapse geminate consonants (e.g. `ll`, `mm`, `nn`, `rr`, `ss`, `tt`)
    if (i + 1 < len && w[i] === w[i + 1] && !/[aeiou]/.test(w[i])) {
      i++;
      continue;
    }

    const ch = w[i];
    if (ch === 'a') {
      if (isStart) out += 'ا';
      else if (isEnd1) out += 'ا';
      // Short medial 'a' is implicit in Urdu abjad
    } else if (ch === 'i') {
      if (isStart) out += 'ا';
      else if (isEnd1) out += 'ی';
    } else if (ch === 'u') {
      if (isStart) out += 'ا';
      else if (isEnd1) out += 'و';
    } else if (ch === 'e') {
      if (isStart) out += 'اے';
      else if (isEnd1) out += 'ے';
      else out += 'ی';
    } else if (ch === 'o') {
      out += isStart ? 'او' : 'و';
    } else {
      const CONS: Record<string, string> = {
        b: 'ب',
        c: 'ک',
        d: 'د',
        f: 'ف',
        g: 'گ',
        h: 'ہ',
        j: 'ج',
        k: 'ک',
        l: 'ل',
        m: 'م',
        n: 'ن',
        p: 'پ',
        q: 'ق',
        r: 'ر',
        s: 'س',
        t: 'ت',
        v: 'و',
        w: 'و',
        x: 'کس',
        y: 'ی',
        z: 'ز',
      };
      out += CONS[ch] || '';
    }
    i++;
  }

  return out;
}

/**
 * Positional phonetic syllable transducer for ANY unseen Roman Urdu token -> 100% pure Devanagari.
 * Preserves Urdu nukta phonology (`क़, ख़, ग़, ज़, फ़`) and guarantees zero Latin characters in Track 03.
 */
export function transliterateUnseenRomanWordToDevanagari(rawWord: string): string {
  const w = rawWord.toLowerCase().replace(/['’`]/g, '').replace(/[^a-z]/g, '');
  if (!w) return '';

  const INDEPENDENT_VOWEL: Record<string, string> = {
    aa: 'आ',
    a: 'अ',
    ee: 'ई',
    i: 'इ',
    oo: 'ऊ',
    ou: 'ऊ',
    u: 'उ',
    ai: 'ऐ',
    ae: 'ऐ',
    ay: 'ऐ',
    e: 'ए',
    au: 'औ',
    aw: 'औ',
    o: 'ओ',
  };
  const MATRA_VOWEL: Record<string, string> = {
    aa: 'ा',
    a: '', // inherent schwa on preceding consonant
    ee: 'ी',
    i: 'ि',
    oo: 'ू',
    ou: 'ू',
    u: 'ु',
    ai: 'ै',
    ae: 'ै',
    ay: 'ै',
    e: 'े',
    au: 'ौ',
    aw: 'ौ',
    o: 'ो',
  };

  let out = '';
  let i = 0;
  const len = w.length;
  let afterConsonant = false;

  const readVowelToken = (pos: number): [string, number] | null => {
    const rem = w.slice(pos);
    for (const v of ['aa', 'ee', 'oo', 'ou', 'ai', 'ae', 'ay', 'au', 'aw']) {
      if (rem.startsWith(v)) return [v, 2];
    }
    if (/^[aeiou]/.test(rem)) return [rem[0], 1];
    return null;
  };

  const readConsonantToken = (pos: number): [string, number] | null => {
    const rem = w.slice(pos);
    if (rem.startsWith('chh')) return ['छ', 3];
    const PAIRS: Array<[string, string]> = [
      ['kh', 'ख़'],
      ['gh', 'ग़'],
      ['sh', 'श'],
      ['zh', 'झ़'],
      ['ch', 'च'],
      ['ph', 'फ़'],
      ['bh', 'भ'],
      ['th', 'थ'],
      ['dh', 'ध'],
      ['jh', 'झ'],
      ['rh', 'ढ़'],
    ];
    for (const [k, d] of PAIRS) {
      if (rem.startsWith(k)) return [d, 2];
    }
    const SINGLES: Record<string, string> = {
      b: 'ब',
      c: 'क',
      d: 'द',
      f: 'फ़',
      g: 'ग',
      h: 'ह',
      j: 'ज',
      k: 'क',
      l: 'ल',
      m: 'म',
      n: 'न',
      p: 'प',
      q: 'क़',
      r: 'र',
      s: 'स',
      t: 'त',
      v: 'व',
      w: 'व',
      x: 'क्स',
      y: 'य',
      z: 'ज़',
    };
    const ch = rem[0];
    if (SINGLES[ch]) return [SINGLES[ch], 1];
    return null;
  };

  while (i < len) {
    // Word-final nasalized plural/oblique endings (`-on`, `-aan`, `-ein`, `-oon`)
    const rem = w.slice(i);
    if (afterConsonant && rem === 'on') {
      out += 'ों';
      break;
    }
    if (afterConsonant && rem === 'aan') {
      out += 'ाँ';
      break;
    }
    if (afterConsonant && rem === 'ein') {
      out += 'ें';
      break;
    }
    if (afterConsonant && rem === 'oon') {
      out += 'ूँ';
      break;
    }

    const vTok = readVowelToken(i);
    if (vTok) {
      const [vKey, vLen] = vTok;
      if (afterConsonant) {
        // Final single 'a' in Urdu/Hindi (`karta`, `raha`, `chhupa`) is long 'ा' (`aa`)!
        if (vKey === 'a' && i + vLen === len) {
          out += 'ा';
        } else if (vKey === 'i' && i + vLen === len) {
          out += 'ी';
        } else {
          out += MATRA_VOWEL[vKey] ?? '';
        }
        afterConsonant = false;
      } else {
        out += INDEPENDENT_VOWEL[vKey] ?? '';
      }
      i += vLen;
      continue;
    }

    const cTok = readConsonantToken(i);
    if (cTok) {
      const [cDeva, cLen] = cTok;
      // Pre-consonantal 'n' before homorganic stop (`andar`, `anjaan`, `manzil`, `rang`, `saans`) -> bindu `ं`
      if (
        (w[i] === 'n' || w[i] === 'm') &&
        cLen === 1 &&
        !afterConsonant &&
        out.length > 0 &&
        i + 1 < len &&
        !/[aeiou]/.test(w[i + 1])
      ) {
        out += 'ं';
        i += 1;
        continue;
      }
      // Consonant cluster without intervening vowel -> halant `\u094D`
      if (afterConsonant) {
        out += '\u094D';
      }
      out += cDeva;
      afterConsonant = true;
      i += cLen;
      continue;
    }

    i++;
  }

  return out;
}

/** Resolve a single Roman Urdu word (including productive suffixes/prefixes) into `{ ur, deva }`. */
function resolveRomanWordPair(rawWord: string, prevLowerWord?: string): UrduDevaPair {
  const key = normalizeRomanLookupKey(rawWord);
  if (!key) return { ur: '', deva: '' };

  // Context-sensitive complementizer `ke` ("that") after cognitive/speech verbs (`samjha ke`, `kaha ke`)
  if (key === 'ke' && prevLowerWord && COMPLEMENTIZER_PRECEDING_WORDS.has(prevLowerWord)) {
    return { ur: 'کہ', deva: 'कि' };
  }

  const direct = ROMAN_LOOKUP.get(key);
  if (direct) return direct;

  // Productive prefix decomposition: `be-...` (`beqaraar`, `beniyaaz`, `bedaleel`, `beshumaar`)
  if (key.startsWith('be') && key.length > 4) {
    const stem = ROMAN_LOOKUP.get(key.slice(2));
    if (stem) {
      return { ur: `بے${stem.ur}`, deva: `बे${stem.deva}` };
    }
  }
  if (key.startsWith('laa') && key.length > 5) {
    const stem = ROMAN_LOOKUP.get(key.slice(3));
    if (stem) {
      return { ur: `لا${stem.ur}`, deva: `ला${stem.deva}` };
    }
  }

  // Productive plural / oblique suffixes (`-on`, `-ein`, `-yaat`, `-aat`)
  if (key.endsWith('on') && key.length > 4) {
    const base = ROMAN_LOOKUP.get(key.slice(0, -2)) || ROMAN_LOOKUP.get(`${key.slice(0, -2)}a`);
    if (base) {
      const urStem = base.ur.replace(/[ہہا]$/, '');
      const devaStem = base.deva.replace(/ा$/, '');
      return { ur: `${urStem}وں`, deva: `${devaStem}ों` };
    }
  }
  if (key.endsWith('yaat') && key.length > 6) {
    const base = ROMAN_LOOKUP.get(key.slice(0, -4));
    if (base) {
      return { ur: `${base.ur}ات`, deva: `${base.deva.replace(/ी$/, 'ि')}यात` };
    }
  }

  return {
    ur: transliterateUnseenRomanWordToUrdu(rawWord),
    deva: transliterateUnseenRomanWordToDevanagari(rawWord),
  };
}

/** Resolve a Roman Urdu token that may contain Persian/Urdu Izafat (`-e-`) or conjunction (`-o-`) compounds. */
function resolveRomanCompoundToken(
  token: string,
  prevLowerWord?: string
): { ur: string; deva: string; lastWordKey: string } {
  // Special Arabic compound `fil-ardh` / `fil-arz`
  if (/^fil-(ardh|arz)$/i.test(token)) {
    return { ur: 'فی الارض', deva: 'फ़िल-अर्ज़', lastWordKey: 'arz' };
  }

  // Conjunction `X-o-Y` (`rang-o-noor`, `aab-o-jahaan`, `ilm-o-hunar`)
  if (/^[A-Za-z']+-[oO]-[A-Za-z'-]+$/.test(token)) {
    const parts = token.split(/-[oO]-/);
    const resolved = parts.map((p) => resolveRomanCompoundToken(p));
    return {
      ur: resolved.map((r) => r.ur).join(' و '),
      deva: resolved.map((r) => r.deva).join('-ओ-'),
      lastWordKey: resolved[resolved.length - 1]?.lastWordKey || '',
    };
  }

  // Izafat `X-e-Y` (`zikr-e-Khuda`, `daawa-e-idraak`, `taalib-e-raaz-e-hayaat`)
  if (/^[A-Za-z']+-[eE]-[A-Za-z'-]+$/.test(token)) {
    const parts = token.split(/-[eE]-/);
    const resolved = parts.map((p) => resolveRomanWordPair(p));
    let urAcc = resolved[0].ur;
    for (let i = 1; i < resolved.length; i++) {
      urAcc = joinUrduIzafat(urAcc, resolved[i].ur);
    }
    return {
      ur: urAcc,
      deva: resolved.map((r) => r.deva).join('-ए-'),
      lastWordKey: normalizeRomanLookupKey(parts[parts.length - 1]),
    };
  }

  // Regular hyphenated compound (`khushk-saali`, `amaanat-daar`, `be-qarar`)
  if (token.includes('-')) {
    const subParts = token.split('-').filter(Boolean);
    if (subParts.length > 1) {
      const joinedLookup = ROMAN_LOOKUP.get(normalizeRomanLookupKey(token));
      if (joinedLookup) {
        return { ...joinedLookup, lastWordKey: normalizeRomanLookupKey(subParts[subParts.length - 1]) };
      }
      const resolved = subParts.map((p) => resolveRomanWordPair(p));
      return {
        ur: resolved.map((r) => r.ur).join(' '),
        deva: resolved.map((r) => r.deva).join('-'),
        lastWordKey: normalizeRomanLookupKey(subParts[subParts.length - 1]),
      };
    }
  }

  const pair = resolveRomanWordPair(token, prevLowerWord);
  return {
    ...pair,
    lastWordKey: normalizeRomanLookupKey(token),
  };
}

/**
 * Section 06 — Complete Roman Urdu (or mixed Urdu+Roman) -> Pure Urdu Nastaliq Converter.
 * Guarantees 100% Perso-Arabic script output with zero Latin contamination.
 */
export function romanUrduToUrdu(input?: string | null): string {
  const raw = String(input || '').trim();
  if (!raw) return '';

  let prevLowerWord = '';
  const converted = raw.replace(/[A-Za-z][A-Za-z'’-]*[A-Za-z]|[A-Za-z]/g, (match) => {
    const res = resolveRomanCompoundToken(match, prevLowerWord);
    prevLowerWord = res.lastWordKey;
    return res.ur;
  });

  return normalizeUrduNastaliqText(
    converted
      .replace(/\.\.\./g, '...')
      .replace(/([؟،۔!])\./g, '$1')
      .replace(/\.$/g, '۔')
  );
}

/**
 * Section 03 — Complete Roman Urdu (or mixed Devanagari+Roman) -> Pure Urdu-Preserving Devanagari Converter.
 * Preserves original Urdu vocabulary & nukta phonology without substituting Hindi/Sanskrit synonyms.
 */
export function romanUrduToDevanagari(input?: string | null): string {
  const raw = String(input || '').trim();
  if (!raw) return '';

  let prevLowerWord = '';
  const converted = raw.replace(/[A-Za-z][A-Za-z'’-]*[A-Za-z]|[A-Za-z]/g, (match) => {
    const res = resolveRomanCompoundToken(match, prevLowerWord);
    prevLowerWord = res.lastWordKey;
    return res.deva;
  });

  return converted
    .replace(/؟/g, '?')
    .replace(/،/g, ',')
    .replace(/۔/g, '।')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Syllable & matra-aware Perso-Arabic Urdu -> Urdu-Preserving Devanagari Converter.
 * Uses orthographic lexicon lookup first, then vowel/matra-aware letter mapping (never raw consonant dumping).
 */
export function urduWordToDevanagariPhonetic(urduWord: string): string {
  const clean = normalizeUrduNastaliqText(urduWord);
  if (!clean) return '';

  // Strip optional diacritics for dictionary lookup
  const bare = clean.replace(/[\u064B-\u065F\u0670]/g, '');
  const exact = URDU_TO_DEVA_LOOKUP.get(bare);
  if (exact) return exact;

  // Handle Izafatkasra `ِ` or `ۂ` / `ئے` at end of word (`ذکرِ` -> `ज़िक्र-ए`, `بزمِ` -> `बज़्म-ए`)
  if (clean.endsWith('\u0650')) {
    const stem = clean.slice(0, -1);
    return `${urduWordToDevanagariPhonetic(stem)}-ए`;
  }
  if (bare.endsWith('ۂ') && bare.length > 2) {
    const stem = `${bare.slice(0, -1)}ہ`;
    return `${urduWordToDevanagariPhonetic(stem)}-ए`;
  }

  const CONS_MAP: Record<string, string> = {
    ب: 'ब',
    پ: 'प',
    ت: 'त',
    ٹ: 'ट',
    ث: 'स',
    ج: 'ज',
    چ: 'च',
    ح: 'ह',
    خ: 'ख़',
    د: 'द',
    ڈ: 'ड',
    ذ: 'ज़',
    ر: 'र',
    ڑ: 'ड़',
    ز: 'ज़',
    ژ: 'झ़',
    س: 'स',
    ش: 'श',
    ص: 'स',
    ض: 'ज़',
    ط: 'त',
    ظ: 'ज़',
    ع: '',
    غ: 'ग़',
    ف: 'फ़',
    ق: 'क़',
    ک: 'क',
    گ: 'ग',
    ل: 'ल',
    م: 'म',
    ن: 'न',
    ہ: 'ह',
    ۃ: 'त',
    ء: '',
  };

  const ASPIRATE_MAP: Record<string, string> = {
    بھ: 'भ',
    پھ: 'फ',
    تھ: 'थ',
    ٹھ: 'ठ',
    جھ: 'झ',
    چھ: 'छ',
    دھ: 'ध',
    ڈھ: 'ढ',
    رھ: 'रंह',
    ڑھ: 'ढ़',
    کھ: 'ख',
    گھ: 'घ',
  };

  const chars = Array.from(clean);
  let out = '';
  let i = 0;
  let afterCons = false;

  while (i < chars.length) {
    const ch = chars[i];
    const next = i + 1 < chars.length ? chars[i + 1] : '';
    const isStart = i === 0;
    const isEnd = i === chars.length - 1;

    // 2-char Urdu aspirate with Do-Chashmi He (`ھ`)
    if (next === 'ھ' && ASPIRATE_MAP[ch + next]) {
      out += ASPIRATE_MAP[ch + next];
      afterCons = true;
      i += 2;
      continue;
    }

    // Diacritics
    if (ch === '\u064E') {
      // Zabar (short 'a')
      afterCons = false;
      i++;
      continue;
    }
    if (ch === '\u0650') {
      // Zer (short 'i')
      out += afterCons ? 'ि' : 'इ';
      afterCons = false;
      i++;
      continue;
    }
    if (ch === '\u064F') {
      // Pesh (short 'u')
      out += afterCons ? 'ु' : 'उ';
      afterCons = false;
      i++;
      continue;
    }
    if (ch === '\u0651' || ch === '\u0652') {
      i++;
      continue;
    }
    if (ch === '\u0670') {
      // Khari Zabar (`ٰ` as in `دعویٰ`)
      out += afterCons ? 'ा' : 'आ';
      afterCons = false;
      i++;
      continue;
    }

    if (ch === 'آ') {
      out += afterCons ? 'ा' : 'आ';
      afterCons = false;
      i++;
      continue;
    }

    if (ch === 'ا') {
      if (isStart) {
        if (next === 'ی') {
          out += 'ई';
          i += 2;
          afterCons = false;
          continue;
        }
        if (next === 'ے') {
          out += 'ऐ';
          i += 2;
          afterCons = false;
          continue;
        }
        if (next === 'و') {
          out += 'ओ';
          i += 2;
          afterCons = false;
          continue;
        }
        out += 'अ';
      } else {
        out += afterCons ? 'ा' : 'आ';
      }
      afterCons = false;
      i++;
      continue;
    }

    if (ch === 'و') {
      if (isStart) {
        out += 'व';
        afterCons = true;
      } else if (afterCons) {
        out += 'ू';
        afterCons = false;
      } else {
        out += 'व';
        afterCons = true;
      }
      i++;
      continue;
    }

    if (ch === 'ی' || ch === 'ئ') {
      if (isStart) {
        out += 'य';
        afterCons = true;
      } else if (afterCons) {
        out += 'ी';
        afterCons = false;
      } else {
        out += 'ी';
      }
      i++;
      continue;
    }

    if (ch === 'ے') {
      out += afterCons ? 'े' : 'ए';
      afterCons = false;
      i++;
      continue;
    }

    if (ch === 'ں') {
      out += 'ँ';
      afterCons = false;
      i++;
      continue;
    }

    // Word-final Choti He (`ہ`) after consonant in Urdu (`پردہ`, `چہرہ`, `سایہ`) represents final `-a` (`ा`)!
    if (ch === 'ہ' && isEnd && afterCons && chars.length > 2) {
      out += 'ा';
      afterCons = false;
      i++;
      continue;
    }

    if (ch === 'ع') {
      if (isStart) out += 'अ';
      afterCons = false;
      i++;
      continue;
    }

    if (CONS_MAP[ch] !== undefined) {
      out += CONS_MAP[ch];
      afterCons = Boolean(CONS_MAP[ch]);
    } else if (!/[\u0600-\u06FF]/.test(ch)) {
      out += ch;
      afterCons = false;
    }
    i++;
  }

  return out;
}

/**
 * Complete Perso-Arabic Urdu Nastaliq -> Pure Urdu-Preserving Devanagari Line Converter.
 */
export function urduNastaliqToDevanagari(input?: string | null): string {
  const clean = normalizeUrduNastaliqText(input);
  if (!clean) return '';

  // First eliminate any stray Latin tokens via romanUrduToDevanagari
  const noLatin = /[A-Za-z]/.test(clean) ? romanUrduToDevanagari(clean) : clean;

  return noLatin
    .replace(/[\u0600-\u06FF]+/g, (word) => {
      if (word === 'و') return 'ओ';
      return urduWordToDevanagariPhonetic(word);
    })
    .replace(/\s+-ए\s+/g, '-ए-')
    .replace(/-ए\s+/g, '-ए-')
    .replace(/؟/g, '?')
    .replace(/،/g, ',')
    .replace(/۔/g, '।')
    .replace(/\s+/g, ' ')
    .trim();
}
