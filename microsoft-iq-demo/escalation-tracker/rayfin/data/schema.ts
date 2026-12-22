import { EscalationUpdate } from './EscalationUpdate.js';

export { EscalationUpdate } from './EscalationUpdate.js';

export const schema = [EscalationUpdate] as const;

export type TrackerDataSchema = {
  EscalationUpdate: EscalationUpdate;
};
