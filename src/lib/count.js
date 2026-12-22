// The one way TokenPulse counts tokens. By default the tokenizer refuses text that contains a
// special token such as <|endoftext|> and throws, so a single message that mentions one went
// uncounted and stopped the whole chat from being measured. Here it is counted as ordinary text.

import { countTokens as count } from '../../vendor/o200k.js';

const PLAIN = { disallowedSpecial: new Set() };
export const countTokens = (text) => (typeof text === 'string' && text ? count(text, PLAIN) : 0);
