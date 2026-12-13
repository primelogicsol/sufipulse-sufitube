export function applyCanonicalLyricsWorkflow(existingLyrics: any, incomingLyrics: any, actorId: string, now: string) {
  if (!incomingLyrics) return undefined;

  const editorialOverrideApproved = incomingLyrics.editorialOverrideApproved === true;
  delete incomingLyrics.editorialOverrideApproved;
  delete incomingLyrics.reviewedAt;
  delete incomingLyrics.reviewedBy;
  delete incomingLyrics.approvedAt;
  delete incomingLyrics.approvedBy;

  if (!incomingLyrics.languages || !Array.isArray(incomingLyrics.languages)) {
    incomingLyrics.languages = [];
  }
  if (!incomingLyrics.primaryLanguage) {
    incomingLyrics.primaryLanguage = 'ur';
  }
  const langSet = new Set(incomingLyrics.languages);
  langSet.add(incomingLyrics.primaryLanguage);
  incomingLyrics.languages = Array.from(langSet);

  const oldL = existingLyrics;
  const newL = incomingLyrics;

  const isNewLyrics = !oldL;
  const textChanged = oldL && oldL.text !== newL.text;
  const primaryLangChanged = oldL && oldL.primaryLanguage !== newL.primaryLanguage;

  const oldLangsStr = oldL ? JSON.stringify([...(oldL.languages || [])].sort()) : '';
  const newLangsStr = JSON.stringify([...newL.languages].sort());
  const langsChanged = oldL && oldLangsStr !== newLangsStr;

  const contentChanged = isNewLyrics || textChanged || primaryLangChanged || langsChanged;

  if (contentChanged) {
    if (newL.status === 'APPROVED' && editorialOverrideApproved) {
      newL.reviewedAt = now;
      newL.reviewedBy = actorId;
      newL.approvedAt = now;
      newL.approvedBy = actorId;
    } else if (newL.status === 'REVIEWED') {
      newL.reviewedAt = now;
      newL.reviewedBy = actorId;
    } else {
      newL.status = 'DRAFT';
    }
  } else if (oldL) {
    if (newL.status === 'APPROVED') {
      newL.reviewedAt = oldL.reviewedAt || now;
      newL.reviewedBy = oldL.reviewedBy || actorId;
      newL.approvedAt = oldL.status === 'APPROVED' && oldL.approvedAt ? oldL.approvedAt : now;
      newL.approvedBy = oldL.status === 'APPROVED' && oldL.approvedBy ? oldL.approvedBy : actorId;
    } else if (newL.status === 'REVIEWED') {
      newL.reviewedAt = oldL.status === 'REVIEWED' && oldL.reviewedAt ? oldL.reviewedAt : now;
      newL.reviewedBy = oldL.status === 'REVIEWED' && oldL.reviewedBy ? oldL.reviewedBy : actorId;
    } else if (newL.status === 'DRAFT') {
      // Explicit demotion
    } else {
      newL.status = oldL.status;
      if (oldL.reviewedAt) newL.reviewedAt = oldL.reviewedAt;
      if (oldL.reviewedBy) newL.reviewedBy = oldL.reviewedBy;
      if (oldL.approvedAt) newL.approvedAt = oldL.approvedAt;
      if (oldL.approvedBy) newL.approvedBy = oldL.approvedBy;
    }
  }

  return newL;
}
