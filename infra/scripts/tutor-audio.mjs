// Run with Node on stdin inside the API container. Read only the configured
// developer's archived calls. No model requests, audio files or public route.
import { AIService, connectDatabase, TutorService } from "@knowledge/backend";
import { z } from "zod";

export async function diagnosticAudio({ db, pool }, args) {
  const owner = z.uuid().parse(process.env.KNOWLEDGE_TUTOR_AUDIO_OWNER);
  if (!args.length) {
    const { rows } = await pool.query(`
      select r.session_id, r.created_at, r.status, c.ordinal as call, c.duration_ms, c.issue
        from knowledge.tutor_recordings r join knowledge.tutor_recording_calls c on c.recording_id = r.id
        where r.user_id = $1 and r.diagnostic_audio and c.ended_at is not null and c.chunks > 0
        order by r.created_at desc, c.ordinal limit 100`, [owner]);
    return JSON.stringify(rows) + "\n";
  } else {
    const integer = z.coerce.number().int().nonnegative();
    const [session, number, track, from, to] = z.tuple([
      z.uuid(), integer, z.enum(["learner", "tutor", "both"]), integer, integer,
    ]).parse(args);
    const { recordings } = new TutorService(db, new AIService(db, pool));
    const review = await recordings.inspect(owner, session);
    const stream = review.streams?.find(s => s.call === number && s.endedAt);
    if (!review.diagnosticAudioReview || !review.id || !stream) throw Error("No saved diagnostic call.");
    return recordings.playback(owner, session, review.id, stream.id, track, from, to);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length && process.stdout.isTTY) throw Error("Pipe binary WAV output to a player.");
  const connection = connectDatabase();
  try { process.stdout.write(await diagnosticAudio(connection, args)); }
  finally { await connection.pool.end(); }
}
