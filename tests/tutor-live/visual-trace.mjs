// The only caller is the disposable fixture's failed-illustration hook.
// Observe the saved state at response time. Never log the body, lesson,
// receipt, identifiers, course text, student work or exception details.
import { illustrationAnchor } from "../../packages/backend/dist/tutor-illustration.js";
import { voiceDisplay } from "../../packages/backend/dist/tutor-live-question.js";
import { spokenTaskVersion } from "../../packages/backend/dist/tutor-live-support.js";
import { sessionIntent } from "../../packages/backend/dist/tutor-session-intent.js";

export async function changedConversation(pool,request) {
  try {
    const { rows:[row] } = await pool.query(
      "select state,version from knowledge.tutor_sessions where user_id=$1 and id=$2",
      [request.knowledgeUserID,request.params.sessionID]);
    if (!row) return { available:false };
    const { state:lesson,version } = row, input = request.body;
    const phrase = lesson.history.findLast(m => m.live?.streamID === input.streamID && m.live.phraseID === input.phraseID);
    const live = phrase?.live, display = voiceDisplay(lesson);
    let stillRejected = false;
    try { illustrationAnchor(lesson,input); }
    catch (error) { stillRejected = error.code === "TUTOR_VISUAL_CHANGED"; }
    const flags = {
      differentBoard:lesson.current.board.id !== input.boardID,
      differentTask:spokenTaskVersion(lesson) !== input.promptVersion,
      differentPrompt:live && live.promptVersion !== input.promptVersion,
      closed:lesson.current.wrapped, sourceScope:lesson.settings.sourceIDs.length > 0,
      pendingGoal:"pendingGoal" in lesson, suspended:lesson.suspended, suggestion:lesson.suggestion,
      spokenBoundary:lesson.spokenBoundary, draft:lesson.current.draft.trim(),
      missingPhrase:!live, withdrawn:live?.withdrawn, uncertain:live?.uncertain && !live?.visualOnly,
      alreadyVisual:live?.visual || live?.visualOutcome, blocked:live?.blocked,
      finish:phrase && sessionIntent(phrase.text) === "finish",
      retired:display.retired, newerPage:display.page?.version > input.expectedVersion,
      newerSpeech:phrase && lesson.history.at(-1) !== phrase,
      revised:live && (phrase.version !== input.expectedVersion || live.revision !== input.revision),
    };
    return { available:true,stillRejected,expected:input.expectedVersion,saved:version,
      observations:Object.keys(flags).filter(key => !!flags[key]) };
  } catch {
    // Diagnostic collection must never change the failed response.
    return { available:false };
  }
}
