import type { FormEvent } from 'react';
import type { ReviewNoteRow, ReviewStatus } from '../lib/types';

export type NoteScope = 'run' | 'question';

interface ReviewTabProps {
  notes: ReviewNoteRow[];
  notesError: string | null;
  runIds: string[];
  availableQuestions: string[];
  selectedRunId: string;
  isSample: boolean;
  authEmail: string | null;
  noteRunFilter: string;
  noteQuestionFilter: string;
  noteScope: NoteScope;
  formRunId: string;
  formQuestionId: string;
  formStatus: ReviewStatus;
  formReviewer: string;
  formComment: string;
  savingNote: boolean;
  saveMessage: { kind: 'pass' | 'fail'; text: string } | null;
  fmtTimestamp: (iso: string) => string;
  onChangeNoteRunFilter: (v: string) => void;
  onChangeNoteQuestionFilter: (v: string) => void;
  onChangeNoteScope: (v: NoteScope) => void;
  onChangeFormRunId: (v: string) => void;
  onChangeFormQuestionId: (v: string) => void;
  onChangeFormStatus: (v: ReviewStatus) => void;
  onChangeFormReviewer: (v: string) => void;
  onChangeFormComment: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
}

export function ReviewTab(props: ReviewTabProps) {
  const {
    notes,
    notesError,
    runIds,
    availableQuestions,
    selectedRunId,
    isSample,
    authEmail,
    noteRunFilter,
    noteQuestionFilter,
    noteScope,
    formRunId,
    formQuestionId,
    formStatus,
    formReviewer,
    formComment,
    savingNote,
    saveMessage,
    fmtTimestamp,
  } = props;

  return (
    <section className="rv-review-grid">
      <div className="rv-card">
        <div className="rv-card-head">
          <h2>Saved Review Notes ({notes.length})</h2>
          <div className="rv-filters">
            <label className="rv-field">
              Run
              <select
                value={noteRunFilter}
                onChange={(e) => props.onChangeNoteRunFilter(e.target.value)}
              >
                <option value="all">All runs</option>
                {runIds.map((id) => (
                  <option key={id} value={id}>{id}</option>
                ))}
              </select>
            </label>
            <label className="rv-field">
              Question Scope
              <select
                value={noteQuestionFilter}
                onChange={(e) => props.onChangeNoteQuestionFilter(e.target.value)}
              >
                <option value="all">All scopes</option>
                <option value="__run__">Whole Run (questionId = null)</option>
                {availableQuestions.map((qId) => (
                  <option key={qId} value={qId}>Question {qId}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {notesError && (
          <div className="rv-banner rv-banner-fail" style={{ marginBottom: 12 }}>
            <span>Could not load ReviewNote records: {notesError}</span>
          </div>
        )}

        {notes.length === 0 ? (
          <p className="rv-muted">No review notes match the selected run and question filters.</p>
        ) : (
          <ul className="rv-note-list">
            {notes.map((note) => (
              <li key={note.id} className="rv-note-card">
                <div className="rv-note-meta">
                  <span className={`rv-chip rv-chip-${note.status}`}>{note.status}</span>
                  <span className={`rv-chip ${note.questionId ? 'rv-chip-info' : 'rv-chip-neutral'}`}>
                    {note.questionId ? `Question ${note.questionId}` : 'Whole Run'}
                  </span>
                  <span className="rv-mono">{note.runId}</span>
                  <span className="rv-muted">{note.reviewer}</span>
                  <span className="rv-muted">{fmtTimestamp(note.createdAt)}</span>
                </div>
                <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{note.comment}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form className="rv-card rv-stack" onSubmit={props.onSubmit}>
        <div className="rv-card-head" style={{ marginBottom: 0 }}>
          <h2>Add Sign-Off Note</h2>
        </div>

        <label className="rv-field">
          Run ID
          <select
            value={formRunId || selectedRunId}
            onChange={(e) => props.onChangeFormRunId(e.target.value)}
            required
          >
            {runIds.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </label>

        <label className="rv-field">
          Note Scope
          <select
            value={noteScope}
            onChange={(e) => props.onChangeNoteScope(e.target.value as NoteScope)}
          >
            <option value="run">Whole Run (questionId = null)</option>
            <option value="question">Specific Question</option>
          </select>
        </label>

        {noteScope === 'question' && (
          <label className="rv-field">
            Question ID
            <select
              value={formQuestionId}
              onChange={(e) => props.onChangeFormQuestionId(e.target.value)}
            >
              {availableQuestions.map((qId) => (
                <option key={qId} value={qId}>{qId}</option>
              ))}
            </select>
          </label>
        )}

        <label className="rv-field">
          Verdict
          <select
            value={formStatus}
            onChange={(e) => props.onChangeFormStatus(e.target.value as ReviewStatus)}
          >
            <option value="approved">approved</option>
            <option value="needs_model_fix">needs_model_fix</option>
            <option value="investigating">investigating</option>
          </select>
        </label>

        <label className="rv-field">
          Reviewer Email
          <input
            type="email"
            value={formReviewer}
            onChange={(e) => props.onChangeFormReviewer(e.target.value)}
            readOnly={!isSample && Boolean(authEmail)}
            required
          />
        </label>

        <label className="rv-field">
          Comment
          <textarea
            value={formComment}
            onChange={(e) => props.onChangeFormComment(e.target.value)}
            placeholder="Record findings, required semantic-model fixes, or release sign-off rationale..."
            required
          />
        </label>

        {saveMessage && (
          <div className={`rv-banner ${saveMessage.kind === 'pass' ? 'rv-banner-pass' : 'rv-banner-fail'}`}>
            <span>{saveMessage.text}</span>
          </div>
        )}

        <button type="submit" className="rv-btn rv-btn-primary" disabled={savingNote}>
          {savingNote ? 'Saving...' : 'Save Review Note'}
        </button>
        <p className="rv-muted" style={{ margin: 0 }}>
          {isSample
            ? 'Synthetic Fixture mode stores notes locally in your browser.'
            : 'Live mode persists notes to Fabric SQL (ReviewNote) with admin + signed-in email enforcement.'}
        </p>
      </form>
    </section>
  );
}
