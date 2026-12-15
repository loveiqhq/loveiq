-- Brain search: find candidates through the words that tell documents apart, and bound the
-- title matching of long questions. Scoring is unchanged.
--
-- WHY. Every word of a question was OR-ed into the candidate query, so one common word pulled
-- in most of the corpus and ts_rank scored ~22,000 chunks a question; long questions also ran
-- up to 40 per-word title trigram scans and a trigram match of the whole question. On the
-- 2-vCPU database that made searches slow and, in bursts, longer than the 8 s limit.
--
-- MEASURED 2026-12-15 on production data, read-only, every variant on one snapshot:
--   250 real questions from brain_query (30 days): p50 1.54 -> 0.62 s, p90 6.56 -> 0.99 s,
--   8 over 8 s -> 0, database time -77%; the same top result for 245 of 250, the top five
--   98.6% the same. The 237-check retrieval battery: 223 before and after, no new failure.
--
-- brain_lexeme_df counts how many chunks hold each lexeme. pg_cron refreshes it nightly inside
-- the database (an app cron would hit PostgREST's 8 s limit; the count takes ~40 s).
--
-- Rollback: re-apply public.brain_search from 20261016150000_brain_search_one_copy_of_a_file.sql,
-- then SELECT cron.unschedule('refresh-brain-lexeme-df'); DROP FUNCTION
-- public.refresh_brain_lexeme_df(); DROP MATERIALIZED VIEW public.brain_lexeme_df;
--
-- migration-lint: ignore. The only index is on the materialized view this migration creates,
-- read by nothing yet, so a plain CREATE INDEX blocks no one; CONCURRENTLY cannot run inside the
-- migration's transaction.

CREATE MATERIALIZED VIEW public.brain_lexeme_df AS
  SELECT s.word, s.ndoc, (s.ndoc::real / greatest(t.total, 1))::real AS share
    FROM ts_stat('SELECT fts FROM public.brain_chunk') s,
         (SELECT count(*) AS total FROM public.brain_chunk) t;

CREATE UNIQUE INDEX brain_lexeme_df_word_idx ON public.brain_lexeme_df (word);

-- Lexemes of internal documents: the search's caller only, never the public roles.
REVOKE ALL ON public.brain_lexeme_df FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.brain_lexeme_df TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_brain_lexeme_df()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $refresh$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.brain_lexeme_df;
END;
$refresh$;

REVOKE ALL ON FUNCTION public.refresh_brain_lexeme_df() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_brain_lexeme_df() TO service_role;

CREATE OR REPLACE FUNCTION public.brain_search(query_text text, k integer DEFAULT 30, per_source integer DEFAULT 0, query_embedding halfvec DEFAULT NULL::halfvec, sources text[] DEFAULT NULL::text[], exclude_sources text[] DEFAULT NULL::text[], since date DEFAULT NULL::date, until date DEFAULT NULL::date, meta_filter jsonb DEFAULT NULL::jsonb, anchor_date date DEFAULT NULL::date, anchor_grain text DEFAULT NULL::text)
 RETURNS TABLE(id bigint, source text, source_id text, title text, url text, body text, meta jsonb, updated_at timestamp with time zone, period_end date, score real, content_score real)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH q AS (SELECT left(query_text, 1000) AS qt),
  parsed AS (
    SELECT (SELECT string_agg(quote_literal(lexeme), ' | ')
              FROM unnest(to_tsvector('english', q.qt)))::tsquery AS tsq FROM q
  ),
  -- CANDIDATES COME FROM THE WORDS THAT TELL DOCUMENTS APART (2026-12-15). Every word was
  -- OR-ed in before, so one common word pulled in most of the corpus ("part" is in 69% of
  -- chunks, "loveiq" in 41%) and ts_rank scored ~22,000 rows a question. Kept: lexemes in at
  -- most 10% of chunks, always the 3 rarest, at most 12. SCORING IS UNCHANGED: ts_rank below
  -- still uses every word of the question (parsed), so a candidate scores exactly as before.
  -- A word new since the nightly count reads as rare, so a stale count only adds candidates.
  parsed_cand AS (
    SELECT coalesce((SELECT string_agg(quote_literal(r.lexeme), ' | ')
              FROM (SELECT t.lexeme, coalesce(d.share, 0) AS share,
                           row_number() OVER (ORDER BY coalesce(d.ndoc, 0), t.lexeme) AS rk
                      FROM unnest(to_tsvector('english', q.qt)) t
                      LEFT JOIN public.brain_lexeme_df d ON d.word = t.lexeme) r
             WHERE r.rk <= 12 AND (r.rk <= 3 OR r.share <= 0.10))::tsquery, p.tsq) AS tsq
      FROM q, parsed p
  ),
  -- THE 12 RAREST TITLE WORDS, not the first 40: each is its own trigram scan, and a long
  -- question's common words matched titles that its rare words already found.
  words AS (
    SELECT w FROM (
      SELECT DISTINCT w, coalesce((SELECT d.ndoc FROM unnest(to_tsvector('english', w)) t
                                     JOIN public.brain_lexeme_df d ON d.word = t.lexeme LIMIT 1), 0) AS nd
        FROM q, regexp_split_to_table(lower(q.qt), '\W+') AS w
       WHERE length(w) > 3 AND to_tsvector('english', w) <> ''::tsvector
         AND NOT EXISTS (SELECT 1 FROM public.brain_title_stopword s WHERE s.word = w AND s.skip)
    ) d ORDER BY nd, w LIMIT 12
  ),
  -- RECALL, not ranking. This arm exists to surface documents that share no words
  -- with the question at all, which is the whole point of embeddings.
  --
  -- FILTERED HERE, not only downstream: this is a top-120 over the whole corpus, so
  -- filtering after it would leave a narrow request with almost no semantic
  -- candidates.
  vec AS (
    SELECT c.id FROM public.brain_chunk c
     WHERE query_embedding IS NOT NULL AND c.embedding IS NOT NULL
       AND (sources         IS NULL OR c.source = ANY(sources))
       AND (exclude_sources IS NULL OR NOT (c.source = ANY(exclude_sources)))
       AND (c.source <> 'corporate' OR 'corporate' = ANY(sources))
       AND (c.source <> 'paper' OR 'paper' = ANY(sources))
       AND (c.source <> 'book' OR 'book' = ANY(sources))
       AND (since           IS NULL OR c.period_end >= since)
       AND (until           IS NULL OR c.period_end <= until)
       AND (meta_filter     IS NULL OR c.meta @> meta_filter)
     ORDER BY c.embedding <=> query_embedding
     LIMIT 120
  ),
  hits AS MATERIALIZED (
    SELECT c.id FROM public.brain_chunk c, parsed_cand p WHERE c.fts @@ p.tsq
    -- Past 120 characters the whole question matched almost no title, at the cost of a trigram
    -- scan over every trigram in it.
    UNION SELECT c.id FROM public.brain_chunk c, q WHERE length(q.qt) <= 120 AND c.title %> q.qt
    UNION SELECT c.id FROM words w JOIN public.brain_chunk c ON c.title %> w.w
    UNION SELECT id FROM vec
  ),
  -- STAGE 1 — cheap. Touches no wide column, so no TOAST page is read.
  cheap AS (
   SELECT * FROM (
    SELECT c.id,
           -- SPLIT OUT so the caller can see it, summed back into s0 unchanged.
           (coalesce(ts_rank(c.fts, p.tsq), 0) * 4.0
            + word_similarity(q.qt, coalesce(c.title, '')) * 2.0
            -- `gte-small` similarities cluster around 0.7-0.95, so the raw value
            -- shifts every row by roughly the same amount and ranks nothing.
            -- Measuring from a 0.7 floor is what turns it into a discriminating
            -- signal rather than a constant.
            + CASE WHEN query_embedding IS NULL OR c.embedding IS NULL THEN 0
                   ELSE greatest(0, (1 - (c.embedding <=> query_embedding)) - 0.7) * 8.0 END
           )::REAL AS c0,
           (-- DEMOTED, NOT EXCLUDED. Bulk mail stays fully indexed and fully
            -- searchable; it just stops outranking a colleague's actual answer on
            -- a vague question. 0.25 is measured, not chosen. Re-verified 2026-09-06
            -- with the vector arm live: 0 of 8 work questions carry bulk in the
            -- top 5, while newsletter questions still return it at rank 1-2.
            - CASE WHEN c.source = 'gmail' AND c.meta->>'bulk' = 'true'
                   THEN CASE
                     WHEN (c.title || ' ' || c.body) ~* '(^|[^@[:alnum:]._-])loveiq'
                       THEN 0.25
                     ELSE 0.55
                   END
                   ELSE 0 END
            -- Reference sources — the shipped report copy and the glossary/survey/scoring
            -- vocabulary — are undated and always current, so they contend on every
            -- question rather than only the ones they answer. 0.5 settles a close tie
            -- towards a dated record; measured 2026-09-15, it returns the battery to
            -- 222/222 while definitional questions still rank the definition first.
            - CASE WHEN c.source IN ('domain', 'report') THEN 0.5 WHEN c.source = 'doc' THEN 0.25 WHEN c.source IN ('evidence', 'research', 'notice') THEN 0.5 WHEN c.source = 'drive' AND coalesce(c.meta->>'kind','') <> 'meeting-notes' AND c.title ~* '(agreement|contract)([ _.]|$)|vsop|terms[ _]of[ _]options|articles of association' THEN 0.5 ELSE 0 END

            -- FINER THAN THE QUESTION ASKED FOR. A day inside the month someone named
            -- is not an answer to a question about the month, and it was winning:
            -- measured across nine months, the monthly total led only 3 times. "how
            -- many sessions in june 2026" returned the week of 22-28 June -- 90
            -- sessions against the month's 3,969. Right month, wrong number, same
            -- confidence.
            --
            -- 0.5 is sized from the gaps it has to close, not chosen: the largest was
            -- 0.313 (May, whose name is an English stopword so the month word
            -- contributes nothing to ts_rank), and most were under 0.16. February's was
            -- 0.001, which is noise deciding the answer.
            --
            -- A PENALTY ON THE FINER ROW, never a bonus on the matching one. A bonus
            -- would lift analytics above sources that carry no grain at all, and that
            -- is exactly how the query-hint version of this fix pushed the June pricing
            -- decision out of the top 8. Only 726 chunks in the corpus carry a grain --
            -- the analytics, ga4 and gsc series -- so this reorders within those three
            -- and cannot move anything else.
            --
            -- SUPERSEDED BY ITS OWN TITLE. See the migration comment for the measurement;
            -- in short, "[OLD]" and "Copy of" are how this team marks retired work, and
            -- retired copies were taking the top four slots away from the live document.
            - CASE WHEN c.title ~* '\[OLD\]|Copy of ' THEN 0.6 ELSE 0 END
            -- ANY GRAIN THAT IS NOT THE ONE ASKED FOR, not just a finer one.
            --
            -- The old rule fired only for a month anchor, on the stated assumption that
            -- "a day-grain anchor is left alone: nothing was measured wrong there". That
            -- was measured against the wrong competitor. A day's rival is not the month
            -- above it, it is the WEEK -- and weeks were winning on noise: 3.590 against
            -- 3.584, and 2.949 against 2.922. Worse, the winner did not have to contain
            -- the day at all: "how much money did we earn on 19 August 2026" answered
            -- with the week of 10-16 August, which is a different week entirely.
            --
            -- 0.8, up from 0.5, sized from the gaps that remain after the weekly title
            -- stopped spelling the month name twice. Measured 2026-09-09: for "revenue
            -- in June 2026" the daily row leads the monthly total by 0.686 on content,
            -- and for "paying customers in August 2026" by 0.549, so 0.5 left a single
            -- day answering a question about a whole month.
            --
            -- STILL A PENALTY ON THE MISMATCHED ROW, never a bonus on the matching one:
            -- a bonus lifts analytics above sources carrying no grain at all, which is
            -- how an earlier attempt pushed the June pricing decision out of the top 8.
            -- Only ~726 chunks carry a grain, and the per-grain cap in `retrieve` still
            -- reserves a slot for each, so every grain stays reachable -- this decides
            -- which one leads, not which ones appear.
            - CASE WHEN anchor_grain IS NOT NULL
                    AND c.meta->>'grain' IS NOT NULL
                    AND c.meta->>'grain' <> anchor_grain
                   THEN 0.8 ELSE 0 END
            -- RECENCY, weight 0.6, measured -- and RE-AIMED, not removed, when the
            -- caller names a period. The term is a prior about what is wanted when the
            -- question does not say which period it means; when it does say, the same
            -- decay is measured from THAT period instead of from today. Unanchored
            -- arithmetic is unchanged, so every question naming no period is untouched.
            --
            -- coalesce(period_end, <the anchor>) is load-bearing: `doc` chunks are the
            -- repo's own markdown, current by construction, and scoring their NULL as
            -- maximally old was measured to destroy every documentation lookup -- so
            -- they sit AT whatever the anchor is.
            --
            -- ABS ON BOTH BRANCHES. Distance either side of the reference date is what
            -- a date means. The unanchored branch used to clamp a future date to zero
            -- distance, which scored a meeting in 2027 as maximally fresh and let it
            -- answer "what happened in the last team meeting".
            + 0.6 * exp(-abs(CASE
                           WHEN anchor_date IS NULL
                             THEN CURRENT_DATE - coalesce(c.period_end, CURRENT_DATE)
                           ELSE anchor_date - coalesce(c.period_end, anchor_date)
                         END)::real / 45.0)
           )::REAL AS adj
      FROM public.brain_chunk c
      JOIN hits h ON h.id = c.id
      CROSS JOIN parsed p CROSS JOIN q
     WHERE (sources         IS NULL OR c.source = ANY(sources))
       AND (exclude_sources IS NULL OR NOT (c.source = ANY(exclude_sources)))
       AND (c.source <> 'corporate' OR 'corporate' = ANY(sources))
       AND (c.source <> 'paper' OR 'paper' = ANY(sources))
       AND (c.source <> 'book' OR 'book' = ANY(sources))
       AND (since           IS NULL OR c.period_end >= since)
       AND (until           IS NULL OR c.period_end <= until)
       AND (meta_filter     IS NULL OR c.meta @> meta_filter)
   ) x ORDER BY (x.c0 + x.adj) DESC LIMIT 400
  ),
  -- STAGE 2 — the body term, for only the 400 that could still win.
  scored AS (
    SELECT c.id, c.source, c.source_id, c.title, c.url, c.body, c.meta, c.updated_at, c.period_end,
           (ch.c0 + ch.adj + word_similarity(q.qt, c.body))::REAL AS score,
           (ch.c0 + word_similarity(q.qt, c.body))::REAL           AS content_score
      FROM cheap ch JOIN public.brain_chunk c ON c.id = ch.id CROSS JOIN q
  ),
  -- One row per DOCUMENT, not per chunk.
  --
  -- Two different things were putting near-duplicates in the results:
  --   * a long email or doc is stored as `<id>#2`, `<id>#3`... so a single
  --     newsletter could take three of five slots;
  --   * one broadcast email reaches ten mailboxes and is indexed once per
  --     mailbox -- measured, 40.8% of gmail threads share a subject with another.
  -- Collapsing gmail on the subject line handles both at once.
  deduped AS (
    SELECT s.*, row_number() OVER (
             PARTITION BY s.source,
               CASE WHEN s.source = 'gmail' AND coalesce(s.title,'') <> ''
                      THEN regexp_replace(s.title, ' \(part \d+ of \d+\)$', '')
                    WHEN s.meta->>'part' IS NOT NULL THEN split_part(s.source_id, '#', 1)
                    ELSE s.source_id END
             -- PREFER THE DECISION RECORD OVER THE TRANSCRIPT.
             --
             -- A Gemini meeting note is two documents in one file, and this dedup
             -- keeps exactly one part per document. Measured across all 114 notes
             -- on four decision-shaped questions, the winner was a TRANSCRIPT part
             -- 24-46% of the time -- so on roughly a third of meetings the
             -- decisions were discarded at random in favour of "I give you 20
             -- seconds because I also need to get shoes".
             --
             -- A deterministic preference, not a weight: the spread between the two
             -- halves is noise, and no coefficient separates noise reliably. The
             -- transcript is not lost -- `fetch_document` returns the whole file --
             -- which is why this can be a preference rather than a reserved slot,
             -- and why it costs no retrieval budget.
             --
             -- coalesce() is load-bearing: `meta->>'section'` is NULL for every
             -- other source, and `NULL = 'transcript'` is NULL, which sorts LAST
             -- under ASC and would push every non-meeting chunk to the bottom.
             ORDER BY (coalesce(s.meta->>'section','') = 'transcript') ASC,
                      s.score DESC) AS rn_in_doc
      FROM scored s
  ),
  -- ONE COPY OF A FILE, not every copy someone saved.
  --
  -- A new version of a Drive file is often saved as a new FILE with the same name, and
  -- every copy came back, so an answer could quote a stale version. Measured 2026-10-16:
  -- 29 groups, three "LoveIQ_Grants_Workbook" (edited 12, 13 and 15 Oct) among them.
  -- `deduped` has already picked each copy's part; this keeps the most recently edited
  -- copy of each owner's file name.
  --
  -- Never across owners or sources, and never for a name that says nothing about its
  -- content: "Untitled document" is eight different files, and a "Copy of" is a fork that
  -- may have diverged. Every other row is a partition of its own (its id), so nothing
  -- else moves: an older copy leaves and the next result comes up.
  --
  -- `edited` is the Drive API's RFC 3339 UTC stamp on every drive row, so as text it
  -- sorts in time order, and no cast can fail in the middle of a search.
  copies AS (
    SELECT d.*, row_number() OVER (
             PARTITION BY CASE
               WHEN d.source = 'drive' AND d.meta->>'owner' IS NOT NULL
                AND d.title !~* '^(drive|meeting notes): (untitled|unbenannt|copy of |kopie von )'
               THEN d.meta->>'owner' || ' ' || regexp_replace(d.title, ' \(part \d+ of \d+\)$', '')
               ELSE d.id::text END
             ORDER BY coalesce(d.meta->>'edited', d.period_end::text) DESC NULLS LAST,
                      (coalesce(d.meta->>'section','') = 'transcript') ASC,
                      d.score DESC) AS rn_in_copy
      FROM deduped d WHERE d.rn_in_doc = 1
  ),
  ranked AS (
    SELECT d.*, row_number() OVER (
             PARTITION BY d.source, coalesce(d.meta->>'grain','')
             ORDER BY d.score DESC, d.period_end DESC NULLS LAST) AS rn_in_bucket
      FROM copies d WHERE d.rn_in_copy = 1
  )
  SELECT r.id, r.source, r.source_id, r.title, r.url, r.body, r.meta, r.updated_at, r.period_end,
         r.score, r.content_score
    FROM ranked r WHERE per_source <= 0 OR r.rn_in_bucket <= per_source
   ORDER BY r.score DESC, r.period_end DESC NULLS LAST
   LIMIT least(greatest(k,1), 200);
$function$;

-- Nightly count, scheduled as the login user like the other pg_cron jobs (a job owned by the
-- migration's SET ROLE would run as that role). Last in the file: RESET ROLE stays in effect.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    EXECUTE 'RESET ROLE';
    PERFORM cron.schedule('refresh-brain-lexeme-df', '40 2 * * *', 'SELECT public.refresh_brain_lexeme_df();');
  END IF;
END
$cron$;
