function projectionTitle(row) {
  const title = row?.projections?.values?.title;
  return typeof title === 'string' && title.trim() ? title.trim() : '';
}

function isBlankSession(session) {
  const metaBlank = session?.projections?.values?.sessionListMetadata?.blank;
  if (metaBlank === false) return false;
  return session?.blank === true || metaBlank === true;
}

function sessionTitle(row) {
  const titled = projectionTitle(row);
  if (titled) return titled;
  if (isBlankSession(row)) return '新会话';
  const id = String(row?.sessionId || '');
  return id.slice(0, 7) || '会话';
}

export { isBlankSession, sessionTitle };
