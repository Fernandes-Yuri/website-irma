-- Use the same day boundary as the writes to study_daily_logs.
WITH students AS (
    SELECT id, slug, display_name, daily_goal_minutes FROM users WHERE role = 'student'
), active_days AS (
    SELECT user_id, study_date,
           max(study_date) OVER (PARTITION BY user_id) AS latest,
           row_number() OVER (PARTITION BY user_id ORDER BY study_date DESC) AS position
    FROM study_daily_logs
    WHERE study_date <= current_date AND
          (minutes_studied > 0 OR questions_answered > 0 OR flashcards_reviewed > 0)
), week AS (
    SELECT u.id, current_date - n AS day, coalesce(l.minutes_studied, 0) AS minutes,
           coalesce(l.questions_answered, 0) AS questions, coalesce(l.flashcards_reviewed, 0) AS cards
    FROM students u CROSS JOIN generate_series(0,6) n
    LEFT JOIN study_daily_logs l ON l.user_id = u.id AND l.study_date = current_date - n
), totals AS (
    SELECT id, sum(minutes) AS minutes_last_7d, sum(questions) AS questions_last_7d,
           sum(cards) AS flashcards_last_7d,
           jsonb_agg(jsonb_build_object('date',day,'minutes',minutes) ORDER BY day) AS daily
    FROM week GROUP BY id
), results AS (
    SELECT a.user_id, q.discipline, q.topic_id, count(*) AS answered,
           count(*) FILTER (WHERE is_correct) AS correct
    FROM quiz_answers a JOIN questions q ON q.id = a.question_id
    WHERE a.selected_index IS NOT NULL GROUP BY a.user_id, q.discipline, q.topic_id
), disciplines AS (
    SELECT user_id, discipline, sum(answered) AS answered, sum(correct) AS correct,
           round(100.0 * sum(correct) / sum(answered),1) AS pct
    FROM results GROUP BY user_id, discipline
), coverage AS (
    SELECT t.id, t.discipline, trim(t.summary_md) <> '' AS sheet,
           (SELECT count(*) FROM questions WHERE active AND topic_id=t.id) AS questions,
           (SELECT count(*) FROM flashcards WHERE active AND topic_id=t.id) AS cards
    FROM topics t
), counts AS (
    SELECT discipline, sum(questions) AS questions, sum(cards) AS cards FROM coverage GROUP BY discipline
), profiles AS (
    SELECT u.slug, u.display_name, u.daily_goal_minutes, w.minutes_last_7d, w.questions_last_7d,
           w.flashcards_last_7d, w.daily,
           (SELECT max(last_seen_at) FROM sessions WHERE user_id=u.id) AS last_seen_at,
           (SELECT count(*) FROM active_days WHERE user_id=u.id AND latest >= current_date-1
             AND latest-study_date = position-1) AS streak_days,
           (SELECT count(*) FROM topic_progress WHERE user_id=u.id AND status IN ('revisado','dominado')) AS topics_completed,
           (SELECT count(*) FROM topic_progress WHERE user_id=u.id AND status='estudando') AS topics_in_progress,
           (SELECT count(*) FROM coverage) AS topics_total,
           ARRAY(SELECT jsonb_build_object('finished_at',finished_at,'mode',mode,
                       'score_pct',score_pct,'total_questions',total_questions)
                 FROM quiz_attempts WHERE user_id=u.id ORDER BY finished_at DESC, id DESC LIMIT 10) AS recent_attempts,
           coalesce((SELECT jsonb_object_agg(d.discipline,to_jsonb(d)-'user_id'-'discipline')
                     FROM disciplines d WHERE d.user_id=u.id),'{}') AS accuracy_by_discipline,
           ARRAY(SELECT jsonb_build_object('topic_id',r.topic_id,'title',t.title,'answered',answered,
                        'correct',correct,'pct',round(100.0*correct/answered,1))
                 FROM results r JOIN topics t ON t.id=r.topic_id
                 WHERE r.user_id=u.id AND 100*correct < 70*answered
                 ORDER BY correct::numeric/answered, answered DESC, t.id LIMIT 10) AS weak_topics
    FROM students u JOIN totals w USING (id)
)
SELECT jsonb_build_object(
    'students', ARRAY(SELECT to_jsonb(p) FROM profiles p ORDER BY p.display_name),
    'content_coverage', jsonb_build_object(
        'topics_total',count(*),'topics_with_sheet',count(*) FILTER (WHERE sheet),
        'questions_total',coalesce(sum(questions),0),'flashcards_total',coalesce(sum(cards),0),
        'questions_by_discipline',(SELECT jsonb_object_agg(discipline,questions) FROM counts),
        'flashcards_by_discipline',(SELECT jsonb_object_agg(discipline,cards) FROM counts),
        'topics_without_questions',ARRAY(SELECT id FROM coverage WHERE questions=0 ORDER BY id)),
    'system',jsonb_build_object(
        'active_sessions',(SELECT count(*) FROM sessions WHERE expires_at>now()),
        'db_size_pretty',pg_size_pretty(pg_database_size(current_database()))))
FROM coverage
