enum SessionDetailEventKind {
  sessionStatus,
  content,
  approval,
  inputRequest,
  finished,
  other,
}

SessionDetailEventKind classifySessionDetailEvent(String type) {
  return switch (type) {
    'session-status' => SessionDetailEventKind.sessionStatus,
    'approval-requested' ||
    'approval-resolved' => SessionDetailEventKind.approval,
    'input-requested' ||
    'input-resolved' => SessionDetailEventKind.inputRequest,
    'session-finished' => SessionDetailEventKind.finished,
    'session-output' ||
    'session-generated-image' ||
    'session-memory-citation' ||
    'session-plan-updated' ||
    'session-subagents-updated' ||
    'session-user-input' ||
    'schedule-draft' ||
    'schedule-draft-updated' ||
    'schedule-run-result' => SessionDetailEventKind.content,
    _ => SessionDetailEventKind.other,
  };
}
