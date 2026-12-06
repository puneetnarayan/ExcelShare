import { isOkWord } from './ok-words.js';

/** Green in the comparison and the only wording that completes a row: "Point closed" (any case). Row completion also needs the Admin as author. */
export const isClosedText = (v: unknown): boolean => isOkWord(v);
export const isPointClosed = (v: unknown): boolean => isOkWord(v);
