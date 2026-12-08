import { entity, uuid, text, date, set, role } from '@microsoft/rayfin-core';

// Preserve this exact entity schema so in-place redeployment to copilot-eval-scorecard
// retains 100% of existing reviewer notes in the app-managed MSSQL database.
// Authenticated viewers can read notes; creating or updating requires the server-enforced
// admin role claim plus a matching reviewer email claim.
@role('authenticated', ['read'])
@role<ReviewNote>('authenticated', ['create', 'update'], {
  policy: (claims, item) =>
    claims.role.eq('admin').and(claims.email.eq(item.reviewer)),
})
@entity()
export class ReviewNote {
  @uuid() id!: string;
  @text({ max: 128 }) runId!: string;
  @text({ optional: true, max: 64 }) questionId?: string;
  @set('approved', 'needs_model_fix', 'investigating')
  status!: 'approved' | 'needs_model_fix' | 'investigating';
  @text({ max: 2000 }) comment!: string;
  @text({ max: 254 }) reviewer!: string;
  @date() createdAt!: Date;
}
