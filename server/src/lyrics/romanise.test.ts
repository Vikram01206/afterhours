import { describe, expect, it } from 'vitest';
import { indicLanguage, romanise, syllables } from './romanise.js';

describe('Tamil in English letters', () => {
  it.each([
    ['முன்பே வா என் அன்பே வா', 'munbe vaa en anbe vaa'],
    ['கண்ணே கலைமானே', 'kanne kalaimaane'],
    ['தென்றல் வந்து', 'thendral vandhu'],
    ['காற்று', 'kaatru'],
    ['என்று', 'endru'],
    ['நெஞ்சு', 'nenju'],
    ['பக்கம்', 'pakkam'],
    ['தங்கம்', 'thangam'],
    ['அழகு மழை', 'azhagu mazhai'],
    ['சின்ன சின்ன ஆசை', 'sinna sinna aasai'],
    ['காட்சி', 'kaatchi'],
    ['பட்டு', 'pattu'],
  ])('%s', (tamil, latin) => expect(romanise(tamil)).toBe(latin));
});

describe('Hindi and others', () => {
  it.each([
    ['अपने', 'apne'],
    ['जहाँ', 'jahaan'],
    ['तुम', 'tum'],
    ['करना', 'karnaa'],
    ['ज़िंदगी', 'zindagee'],
    ['నీవే', 'neeve'],
  ])('%s', (word, latin) => expect(romanise(word)).toBe(latin));
});

it('leaves English alone and knows which is which', () => {
  expect(romanise('Hukum thalaivar')).toBe('Hukum thalaivar');
  expect(indicLanguage('அந்த rules')).toBe('ta');
  expect(indicLanguage('Blinding lights')).toBeNull();
  expect(syllables('கலைமானே')).toBe(4);
});
