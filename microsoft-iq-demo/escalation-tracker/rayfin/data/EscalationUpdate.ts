import { entity, uuid, text, date, set, role } from '@microsoft/rayfin-core';

// Append-only history: nobody gets update or delete, and the server only accepts a
// new row whose updatedBy matches the signed-in user's email claim.
@role('authenticated', ['read'])
@role<EscalationUpdate>('authenticated', ['create'], {
  policy: (claims, item) => claims.email.eq(item.updatedBy),
})
@entity()
export class EscalationUpdate {
  @uuid() id!: string;
  @text({ max: 16 }) fiscalQuarter!: string;
  @text({ max: 64 }) region!: string;
  @set('not_started', 'drafted', 'submitted')
  status!: 'not_started' | 'drafted' | 'submitted';
  @text({ max: 128 }) owner!: string;
  @text({ max: 2000 }) commentary!: string;
  @text({ max: 254 }) updatedBy!: string;
  @date() createdAt!: Date;
}
