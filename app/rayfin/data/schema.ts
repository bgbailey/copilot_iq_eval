import { ReviewNote } from './ReviewNote.js';

export { ReviewNote } from './ReviewNote.js';

export const schema = [ReviewNote] as const;

export type ScorecardDataSchema = {
  ReviewNote: ReviewNote;
};
