import { entity, uuid, text, date, set, role } from '@microsoft/rayfin-core';

// Direct authenticated viewer access is read-only. Mutations require the server-enforced
// admin role claim plus a matching reviewer email claim so signed-in viewers cannot bypass
// `submitReviewNote` or forge approvals with spoofed `reviewer` strings against GraphQL.
// Note: Rayfin 1.36.2 `@role()` accepts only built-in 'authenticated' | 'anonymous' role names
// and expresses elevated role/claim policies via the typed DAB policy DSL.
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
  @set('approved', 'needs_model_fix', 'investigating') status!: 'approved' | 'needs_model_fix' | 'investigating';
  @text({ max: 2000 }) comment!: string;
  @text({ max: 254 }) reviewer!: string;
  @date() createdAt!: Date;
}
