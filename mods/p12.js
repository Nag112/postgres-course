// Phase 12: ten concepts for senior engineers. Everything runs in one session, so queues, pools, servers and replicas are modelled with tables.
export const P12 = [
  { id: "m51",
    n: "51",
    phase: 12,
    title: "p99 latency and why averages lie",
    mins: 30,
    sub: "Measure the slowest part of a workload, combine measurements from several servers and judge whether a sample is large enough.",
    learn: ["Mean latency and the slow tail", "Discrete percentiles with percentile_disc", "Histograms with width_bucket", "Why server percentiles cannot be averaged", "Merging counts to recover a percentile", "Sample size and percentile ranks"],
    setup: `CREATE TABLE IF NOT EXISTS m51_requests (
  request_id int PRIMARY KEY,
  server_name text NOT NULL,
  latency_ms int NOT NULL CHECK (latency_ms >= 0)
);
TRUNCATE m51_requests;`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Individual requests</b><span>How long did each customer wait?</span></div><div class='arrow'>↓</div><div><b>Distribution</b><span>How many requests took each amount of time?</span></div><div class='arrow'>↓</div><div class='hi'><b>Percentiles</b><span>Where do the middle and the slow tail begin?</span></div></div>" },
        text: "<p>Customers say the order page sometimes takes ages to open. The dashboard shows a healthy average. Both observations can be true. Module 50 introduced benchmark percentiles. Here we work out what those numbers represent and how a dashboard can accidentally hide slow requests.</p><dl class='topics'><div><dt>Latency</dt><dd>The time between sending a request and receiving its response. We use made-up measurements in milliseconds.</dd></div><div><dt>Mean and tail</dt><dd>The mean is the total latency divided by the request count. The tail is the slow end of the distribution, where a small share of requests can have very different experiences.</dd></div><div><dt>Discrete percentiles</dt><dd>Sort the measurements from fastest to slowest. The p99 is the first observed value at or below which at least 99% of measurements fall. The p50 and p95 use the same rule with 50% and 95%.</dd></div><div><dt>Histogram</dt><dd>A histogram groups measurements into ranges called buckets. Each bucket records how many observations fall inside it.</dd></div><div><dt>Combining servers</dt><dd>A server percentile leaves out much of the distribution. Counts for matching values or ranges can be added across servers.</dd></div><div><dt>Sample size</dt><dd>A sample is the set of requests you measured. Its size determines which observation supplies the percentile and how much influence a single unusual request can have.</dd></div></dl><p class='small'>Sources: <a href='https://www.postgresql.org/docs/18/functions-aggregate.html' target='_blank' rel='noopener'>postgresql.org / functions-aggregate</a>, <a href='https://www.postgresql.org/docs/18/functions-math.html' target='_blank' rel='noopener'>postgresql.org / functions-math</a>, <a href='https://www.postgresql.org/docs/18/functions-srf.html' target='_blank' rel='noopener'>postgresql.org / functions-srf</a>, <a href='https://prometheus.io/docs/practices/histograms/' target='_blank' rel='noopener'>prometheus.io / histograms</a>, <a href='https://sre.google/sre-book/monitoring-distributed-systems/' target='_blank' rel='noopener'>sre.google / monitoring-distributed-systems</a></p>" },
      { kind: "try",
        title: "Give two workloads the same average",
        short: "Same mean",
        scene: { type: "data",
          items: [
            { sql: `SELECT server_name, latency_ms, count(*)::int AS requests
FROM m51_requests
GROUP BY server_name, latency_ms
ORDER BY server_name, latency_ms
LIMIT 12`,
              title: "Made-up request measurements by server" },
          ],
          caption: "Each row groups requests that took exactly the same amount of time." },
        text: "<p>Generate a model of requests handled by two servers. Most requests finish quickly, while a few take much longer. Compare this workload with a second one in which every request takes the same time. We have chosen the values so the means match. Use <code>percentile_disc</code> to pick actual observations from each sorted workload and see where their behaviour differs.</p>",
        sql: `TRUNCATE m51_requests;
INSERT INTO m51_requests (request_id, server_name, latency_ms)
SELECT i,
       CASE WHEN i <= 900 THEN 'A' ELSE 'B' END,
       CASE
         WHEN i <= 810 THEN 10
         WHEN i <= 900 THEN 30
         WHEN i <= 980 THEN 10
         WHEN i <= 990 THEN 110
         WHEN i <= 999 THEN 210
         ELSE 410
       END
FROM generate_series(1, 1000) AS g(i);

WITH workloads AS (
  SELECT 'Variable' AS workload, latency_ms AS ms
  FROM m51_requests
  UNION ALL
  SELECT 'Steady', 15 FROM m51_requests
)
SELECT workload,
       count(*)::int AS requests,
       round(avg(ms), 2) AS mean_ms,
       percentile_disc(0.50) WITHIN GROUP (ORDER BY ms) AS p50_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY ms) AS p95_ms,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY ms) AS p99_ms,
       max(ms) AS worst_ms
FROM workloads
GROUP BY workload
ORDER BY workload;`,
        insight: "The means match exactly. The variable workload has a faster middle and a slower tail. Its worst request also lies beyond its p99. Keep the mean when you need the average wait, and use percentiles alongside it when individual customer experiences matter." },
      { kind: "try",
        title: "Count requests in latency buckets",
        short: "Histogram",
        scene: { type: "html",
          html: "<div class='tw' style='border:0'><table><thead><tr><th>Bucket</th><th>Lower edge</th><th>Upper edge</th></tr></thead><tbody><tr><td>First</td><td>Included</td><td>Excluded</td></tr><tr><td>Next</td><td>Previous upper edge</td><td>Excluded</td></tr><tr><td>Overflow</td><td>Final upper edge</td><td>No limit</td></tr></tbody></table></div>" },
        text: "<p>A percentile tells you where a particular position falls. A histogram shows how the rest of the requests are spread out. Use <code>width_bucket</code> to divide a range into equal parts. The lower edge belongs to a bucket and the upper edge belongs to the next one. Include empty buckets and an overflow bucket so unusually slow requests remain visible.</p>",
        sql: `WITH measured AS (
  SELECT server_name,
         width_bucket(latency_ms::numeric, 0, 400, 8) AS bucket
  FROM m51_requests
), counts AS (
  SELECT bucket,
         count(*) FILTER (WHERE server_name = 'A')::int AS server_a,
         count(*) FILTER (WHERE server_name = 'B')::int AS server_b,
         count(*)::int AS requests
  FROM measured
  GROUP BY bucket
)
SELECT b AS bucket,
       (b - 1) * 50 AS from_ms,
       CASE WHEN b <= 8 THEN b * 50 END AS below_ms,
       coalesce(server_a, 0) AS server_a,
       coalesce(server_b, 0) AS server_b,
       coalesce(requests, 0) AS requests
FROM generate_series(1, 9) AS g(b)
LEFT JOIN counts ON counts.bucket = b
ORDER BY b;`,
        insight: "Most requests occupy the first bucket. The later occupied buckets all come from server B. A blank upper edge means the bucket has no upper limit. Narrower buckets reveal finer differences, while wider buckets need fewer counters and lose more detail." },
      { kind: "try",
        title: "Catch a misleading dashboard calculation",
        short: "Average p99",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Server A</b><span>Its own request count and p99</span></div><div><b>Server B</b><span>Its own request count and p99</span></div><div class='arrow'>↓</div><div class='hi'><b>Whole service</b><span>Which request occupies the combined p99 position?</span></div></div>" },
        text: "<p>Suppose each server sends its request count and p99 to a dashboard. The dashboard averages the two percentiles. Someone suggests giving the busier server more weight, meaning its value contributes in proportion to its request count. Try both calculations. Then use the original request rows to calculate the service p99 directly and check which answers agree.</p>",
        sql: `WITH per_server AS (
  SELECT server_name,
         count(*)::int AS requests,
         percentile_disc(0.99) WITHIN GROUP (ORDER BY latency_ms) AS p99_ms
  FROM m51_requests
  GROUP BY server_name
), combined AS (
  SELECT percentile_disc(0.99) WITHIN GROUP (ORDER BY latency_ms) AS p99_ms
  FROM m51_requests
)
SELECT max(p.requests) FILTER (WHERE p.server_name = 'A') AS a_requests,
       max(p.p99_ms) FILTER (WHERE p.server_name = 'A') AS a_p99_ms,
       max(p.requests) FILTER (WHERE p.server_name = 'B') AS b_requests,
       max(p.p99_ms) FILTER (WHERE p.server_name = 'B') AS b_p99_ms,
       round(avg(p.p99_ms), 2) AS average_p99_ms,
       round(sum(p.requests * p.p99_ms)::numeric / sum(p.requests), 2) AS weighted_p99_ms,
       (SELECT p99_ms FROM combined) AS actual_p99_ms
FROM per_server AS p;`,
        insight: "Both averages miss the service p99. Even the weighted calculation has lost the number of requests at each latency. A weighted mean works for combining means when the weights are request counts. A percentile needs the positions of observations in the combined distribution." },
      { kind: "try",
        title: "Merge counts and find the right position",
        short: "Merge counts",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Count locally</b><span>Requests per observed latency on each server</span></div><div class='arrow'>↓</div><div><b>Add matching counts</b><span>One count per latency across the service</span></div><div class='arrow'>↓</div><div class='hi'><b>Accumulate in order</b><span>Stop when the running count reaches the target rank</span></div></div>" },
        text: "<p>Imagine the servers keep counts for each distinct latency instead of sending individual requests. Add matching counts, then use a running total to find the position of each group in the sorted results. The target rank is the request count multiplied by the percentile fraction, rounded upwards. Mark the first group that reaches that rank and compare it with the direct calculation.</p>",
        sql: `WITH local_counts AS (
  SELECT server_name, latency_ms, count(*)::int AS requests
  FROM m51_requests
  GROUP BY server_name, latency_ms
), merged AS (
  SELECT latency_ms, sum(requests)::int AS requests
  FROM local_counts
  GROUP BY latency_ms
), ranked AS (
  SELECT latency_ms, requests,
         (sum(requests) OVER (ORDER BY latency_ms))::int AS through_rank,
         ceil(0.99 * sum(requests) OVER ())::int AS target_rank
  FROM merged
)
SELECT latency_ms, requests,
       through_rank - requests + 1 AS first_rank,
       through_rank AS last_rank,
       target_rank,
       CASE WHEN target_rank > through_rank - requests
                  AND target_rank <= through_rank
            THEN 'p99' ELSE '' END AS selected,
       width_bucket(latency_ms::numeric, 0, 400, 8) AS histogram_bucket
FROM ranked
ORDER BY latency_ms;`,
        insight: "The target is rank 990. The marked observation agrees with the direct p99. Exact value counts preserve enough information to recover it. With the earlier histogram alone, you could locate its bucket. Any finer estimate would require assumptions about the values inside that bucket. Merge only matching boundaries, units and measurement periods." },
      { kind: "try",
        title: "See when p99 becomes the maximum",
        short: "Sample size",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>Sample size</b>How many requests were measured?</div><div><b>Target rank</b>Which sorted request supplies p99?</div><div><b>Remaining ranks</b>How many positions lie above it?</div></div>" },
        text: "<p>Build several made-up samples. Each contains one unusually slow request and otherwise identical fast requests. Change only the sample size. Calculate the position chosen by <code>percentile_disc</code> and count how many sorted positions remain above it. This separates the arithmetic of choosing a percentile from the harder question of whether the sample represents normal traffic.</p>",
        sql: `WITH sizes(n) AS (
  VALUES (20), (50), (99), (100), (1000)
), samples AS (
  SELECT n, i,
         CASE WHEN i = n THEN 410 ELSE 10 END AS ms
  FROM sizes
  CROSS JOIN LATERAL generate_series(1, n) AS g(i)
)
SELECT n AS sample_size,
       ceil(0.99 * n)::int AS p99_rank,
       n - ceil(0.99 * n)::int AS ranks_above,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY ms) AS p99_ms,
       max(ms) AS worst_ms,
       round(100.0 / n, 2) AS unusual_pct
FROM samples
GROUP BY n
ORDER BY n;`,
        insight: "Below 100 observations, the discrete p99 selects the maximum. At 100 observations, one position lies above it. Reaching 100 gives no guarantee of a stable estimate. Show the count alongside p99 and avoid drawing strong conclusions from sparse traffic or a window that misses busy periods." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "Two workloads have the same mean latency. What can you conclude about their p99 values?",
            o: ["Their p99 values must also match.", "Their p99 values can differ considerably.", "The larger workload must have a higher p99.", "The smaller workload must have a higher p99."],
            a: 1,
            why: "The mean describes the total wait per request. Different distributions can produce the same mean while placing very different values at the p99 position. Request count alone does not determine which p99 is higher." },
          { q: "Two servers report counts for identical latency buckets over the same period. How can you locate the service p99 bucket?",
            o: ["Average the two reported server p99 values.", "Weight each server p99 by its request count.", "Take the bucket containing the larger server p99.", "Add matching counts and find the target rank."],
            a: 3,
            why: "Add the counts for each matching range, then accumulate them from fastest to slowest until you reach the combined target rank. The bucket identifies a range. The individual server percentiles cannot reconstruct those counts." },
          { q: "A report uses percentile_disc(0.99) on 50 non-null request latencies. Which observation does it select?",
            o: ["The last observation in ascending order.", "The second last observation in ascending order.", "The middle observation in ascending order.", "The average of the two largest observations."],
            a: 0,
            why: "Multiplying 50 by 0.99 gives 49.5. Rounding upwards selects rank 50, the maximum. The discrete percentile chooses an observed value and performs no interpolation between observations." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A colleague wants to display the average of every server's p99 and alert whenever it rises. Explain how this could hide customer problems, how you would calculate a service percentile from counts, what information a histogram loses and how sample size would affect your confidence in the alert." },
    ] },
  { id: "m52",
    n: "52",
    phase: 12,
    title: "Tail latency amplification",
    mins: 30,
    sub: "Model how several individually reliable calls can make a page slow, then compare ways to reduce the risk.",
    learn: ["Fan-out and the slowest required call", "Probability of at least one slow call", "Independent and correlated delays", "Sequential and parallel page latency", "Hedged requests and extra work", "N+1 queries as database fan-out", "Batch size and slow-query risk"],
    setup: `CREATE TABLE IF NOT EXISTS m52_calls (
  pattern text NOT NULL,
  page_id int NOT NULL,
  call_no int NOT NULL,
  latency_ms int NOT NULL,
  PRIMARY KEY (pattern, page_id, call_no)
);
TRUNCATE m52_calls;
CREATE TABLE IF NOT EXISTS m52_offers (
  product_id int NOT NULL,
  seller_id int NOT NULL,
  price numeric(8,2) NOT NULL,
  PRIMARY KEY (product_id, seller_id)
);
TRUNCATE m52_offers;
INSERT INTO m52_offers (product_id, seller_id, price)
SELECT p, s, (100 + p * 3 + s * 2)::numeric(8,2)
FROM generate_series(1, 100) AS products(p)
CROSS JOIN generate_series(1, 3) AS sellers(s);`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Product page</b><span>One customer request</span></div><div class='arrow'>↓</div><div><b>Prices, stock, delivery and reviews</b><span>Several calls can run at the same time</span></div><div class='arrow'>↓</div><div class='hi'><b>Complete page</b><span>Wait for the last required answer</span></div></div>" },
        text: "<p>A shop shows a list of products with prices and stock levels. Each lookup is usually quick, yet customers regularly wait for the page. Module 51 measured the slow tail of individual requests. Now we follow those requests into a page that depends on several answers.</p><dl class='topics'><div><dt>Fan-out</dt><dd>One incoming request creates several smaller calls. If every answer is required, any slow call can delay the page.</dd></div><div><dt>Tail latency amplification</dt><dd>A rare delay on an individual call can become a common experience across pages that make many calls.</dd></div><div><dt>Independence</dt><dd>Calls are independent when knowing the outcome of one gives no information about the others. Shared resources can make their delays occur together, which we call correlation.</dd></div><div><dt>Sequential and parallel work</dt><dd>Sequential calls start one after another. Parallel calls overlap, so the wait depends on when the last required answer arrives.</dd></div><div><dt>Hedged request</dt><dd>If a call is still running after a chosen delay, send a second copy and use the first successful answer. This can reduce some waits and creates extra work.</dd></div><div><dt>N+1 queries</dt><dd>One query loads a list of N items and another query runs for each item. Module 33 covered this application pattern. Here we measure how the number of calls changes the chance of encountering a delay.</dd></div></dl><p class='small'>Sources: <a href='https://research.google/pubs/the-tail-at-scale/' target='_blank' rel='noopener'>research.google / the-tail-at-scale</a>, <a href='https://sre.google/sre-book/monitoring-distributed-systems/' target='_blank' rel='noopener'>sre.google / monitoring-distributed-systems</a>, <a href='https://online.stat.psu.edu/stat414/Lesson05' target='_blank' rel='noopener'>online.stat.psu.edu / Lesson05</a>, <a href='https://grpc.io/docs/guides/request-hedging/' target='_blank' rel='noopener'>grpc.io / request-hedging</a>, <a href='https://docs.sqlalchemy.org/en/20/tutorial/orm_related_objects.html' target='_blank' rel='noopener'>docs.sqlalchemy.org / orm_related_objects</a>, <a href='https://www.postgresql.org/docs/18/functions-conditional.html' target='_blank' rel='noopener'>postgresql.org / functions-conditional</a>, <a href='https://www.postgresql.org/docs/18/functions-aggregate.html' target='_blank' rel='noopener'>postgresql.org / functions-aggregate</a>, <a href='https://www.postgresql.org/docs/18/functions-math.html' target='_blank' rel='noopener'>postgresql.org / functions-math</a></p>" },
      { kind: "try",
        title: "Calculate the chance of a slow page",
        short: "Fan-out risk",
        scene: { type: "html",
          html: "<div class='stack'><div><b>One call finishes quickly</b><span>Probability 1 - p</span></div><div class='arrow'>↓</div><div><b>All n independent calls finish quickly</b><span>Probability (1 - p) raised to n</span></div><div class='arrow'>↓</div><div class='hi'><b>At least one call is slow</b><span>Probability 1 - (1 - p) raised to n</span></div></div>" },
        text: "<p>Choose a limit beyond which a call counts as slow. Let <code>p</code> be the chance that a call exceeds it and <code>n</code> the number of required calls. In this model, every call has the same risk and calls are independent. Multiply their chances of finishing quickly, then subtract the result from one. PostgreSQL uses <code>power</code> for repeated multiplication.</p>",
        sql: `WITH assumptions AS (
  SELECT 0.01::numeric AS p
), fanout(n) AS (
  VALUES (1), (2), (5), (10), (20), (50), (100)
)
SELECT n AS required_calls,
       round(100 * p, 2) AS slow_call_pct,
       round(100 * power(1 - p, n::numeric), 2) AS all_quick_pct,
       round(100 * (1 - power(1 - p, n::numeric)), 2) AS any_slow_pct
FROM assumptions
CROSS JOIN fanout
ORDER BY n;`,
        insight: "The individual risk stays at 1%. With 100 independent calls, the chance of at least one slow call exceeds 60%. For calls that start together and must all finish, that is also the chance of exceeding the same page limit. Check the independence assumption before using this formula for real traffic." },
      { kind: "try",
        title: "Spread the same slow calls across different pages",
        short: "Shared delays",
        scene: { type: "data",
          items: [
            { sql: `SELECT pattern, page_id,
       count(*)::int AS calls,
       count(*) FILTER (WHERE latency_ms > 80)::int AS slow_calls
FROM m52_calls
WHERE page_id <= 5
GROUP BY pattern, page_id
ORDER BY pattern, page_id
LIMIT 12`,
              title: "Slow calls on the first few pages" },
          ],
          caption: "The two patterns differ in which calls experience a delay together." },
        text: "<p>Build a deterministic model of pages with several required calls. In the spread pattern, slow calls occur on different pages. In the clustered pattern, all calls on an affected page slow down together. Use the same total number of slow calls in both patterns. Group by page first, then count how many pages have at least one slow call.</p>",
        sql: `TRUNCATE m52_calls;
INSERT INTO m52_calls (pattern, page_id, call_no, latency_ms)
SELECT pattern, page_id, call_no,
       CASE
         WHEN pattern = 'spread'
              AND (page_id - 1) % 100 = call_no - 1 THEN 120
         WHEN pattern = 'clustered'
              AND (page_id - 1) % 100 = 0 THEN 120
         ELSE 8
       END
FROM (VALUES ('spread'), ('clustered')) AS layouts(pattern)
CROSS JOIN generate_series(1, 1000) AS pages(page_id)
CROSS JOIN generate_series(1, 10) AS calls(call_no);

WITH per_page AS (
  SELECT pattern, page_id,
         count(*)::int AS calls,
         count(*) FILTER (WHERE latency_ms > 80)::int AS slow_calls
  FROM m52_calls
  GROUP BY pattern, page_id
)
SELECT pattern,
       sum(calls)::int AS total_calls,
       sum(slow_calls)::int AS slow_calls,
       round(100.0 * sum(slow_calls) / sum(calls), 2) AS slow_call_pct,
       count(*)::int AS pages,
       count(*) FILTER (WHERE slow_calls > 0)::int AS slow_pages,
       round(100.0 * count(*) FILTER (WHERE slow_calls > 0) / count(*), 2) AS slow_page_pct
FROM per_page
GROUP BY pattern
ORDER BY pattern;`,
        insight: "Both patterns contain 100 slow calls among 10,000 calls. Spreading them affects 100 pages. Clustering them affects only 10 pages, each with several slow calls. These deliberately arranged patterns show why the individual slow-call rate alone cannot determine the slow-page rate." },
      { kind: "try",
        title: "Compare waiting in sequence with waiting in parallel",
        short: "Sum or max",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>Sequential</b>Start each call when the previous one finishes. Add the waits.</div><div><b>Parallel</b>Start every call together. Take the largest wait.</div><div><b>Limited capacity</b>Some calls may have to queue before they start.</div></div>" },
        text: "<p>Use the same call measurements to model two ways of building each page. For sequential calls, add their durations. For parallel calls that all start together, take the longest duration. Assume enough capacity to start every call immediately and ignore the time spent assembling the page. The SQL calculates both schedules on one connection.</p>",
        sql: `WITH per_page AS (
  SELECT pattern, page_id,
         count(*) FILTER (WHERE latency_ms > 80)::int AS slow_calls,
         sum(latency_ms)::int AS sequential_ms,
         max(latency_ms) AS parallel_ms
  FROM m52_calls
  GROUP BY pattern, page_id
)
SELECT pattern, slow_calls,
       count(*)::int AS pages,
       min(sequential_ms) AS sequential_ms,
       min(parallel_ms) AS parallel_ms,
       count(*) FILTER (WHERE sequential_ms > 80)::int AS late_sequential,
       count(*) FILTER (WHERE parallel_ms > 80)::int AS late_parallel
FROM per_page
GROUP BY pattern, slow_calls
ORDER BY pattern, slow_calls;`,
        insight: "Parallel execution removes the wait for earlier calls to finish before later ones start. A slow required call still determines the parallel finish. In this model, pages with the same number of slow calls have identical durations. Avoid unrestricted parallelism when connections or processing capacity are already scarce." },
      { kind: "try",
        title: "Race a delayed second request against the first",
        short: "Hedged reads",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Start the original read</b><span>Let ordinary requests finish normally</span></div><div class='arrow'>↓</div><div><b>Still waiting at the chosen delay?</b><span>Start another read if spare capacity is available</span></div><div class='arrow'>↓</div><div class='hi'><b>First successful answer</b><span>Use it and try to cancel the remaining work</span></div></div>" },
        text: "<p>Model a second server that can answer the same read. If the original is still running at the chosen delay, send a copy. Both reads succeed in this model, although some copies are also slow. Use <code>least</code> to choose the earlier finish, including the delay before the copy starts. Compare the number of extra calls with the number of pages that remain slow.</p>",
        sql: `WITH delays(delay_ms) AS (
  VALUES (5), (20), (75), (130)
), attempts AS (
  SELECT delay_ms, page_id, call_no,
         latency_ms AS original_ms,
         CASE WHEN page_id % 5 = 0 THEN 120 ELSE 8 END AS copy_ms
  FROM m52_calls
  CROSS JOIN delays
  WHERE pattern = 'spread'
), raced AS (
  SELECT delay_ms, page_id, original_ms,
         original_ms > delay_ms AS sent_copy,
         CASE WHEN original_ms > delay_ms
              THEN least(original_ms, delay_ms + copy_ms)
              ELSE original_ms END AS finish_ms
  FROM attempts
), per_page AS (
  SELECT delay_ms, page_id,
         count(*) FILTER (WHERE sent_copy)::int AS extra_calls,
         count(*) FILTER (WHERE finish_ms < original_ms)::int AS copies_won,
         max(original_ms) AS original_page_ms,
         max(finish_ms) AS hedged_page_ms
  FROM raced
  GROUP BY delay_ms, page_id
)
SELECT delay_ms,
       sum(extra_calls)::int AS extra_calls,
       sum(copies_won)::int AS copies_won,
       count(*) FILTER (WHERE original_page_ms > 80)::int AS slow_before,
       count(*) FILTER (WHERE hedged_page_ms > 80)::int AS slow_after,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY hedged_page_ms) AS page_p99_ms
FROM per_page
GROUP BY delay_ms
ORDER BY delay_ms;`,
        insight: "The earliest delay sends copies for every call. A later delay can save work while rescuing the same pages. A copy can also win too late to meet the page limit. Avoid hedging during overload or for operations whose repeated execution could cause harm. Cancellation may leave some work already done." },
      { kind: "try",
        title: "Turn N+1 queries into a page risk calculation",
        short: "Database fan-out",
        scene: { type: "data",
          items: [
            { sql: `SELECT product_id, count(*)::int AS offers,
       min(price) AS lowest_price
FROM m52_offers
WHERE product_id <= 10
GROUP BY product_id
ORDER BY product_id
LIMIT 12`,
              title: "Prices for a page of products in one grouped query" },
          ],
          caption: "A single query can fetch the lowest price for several products together." },
        text: "<p>Module 26 showed how to batch lookups. Now model the risk when a shop loads products and then asks for each product's lowest price separately. Compare that with fetching prices in groups. Use a larger assumed slow-query probability for each batch to allow for its extra work. The query sets the page limits, while the offer rows provide the matching product counts and basket totals. The probabilities are invented inputs, and the model assumes independent queries.</p>",
        sql: `WITH page_limits(page_size) AS (
  VALUES (5), (10), (25), (50), (100)
), prices AS (
  SELECT product_id, min(price) AS lowest_price
  FROM m52_offers
  GROUP BY product_id
), pages AS (
  SELECT page_size, count(*)::int AS products,
         sum(lowest_price) AS basket_total
  FROM page_limits
  JOIN prices ON product_id <= page_size
  GROUP BY page_size
), model AS (
  SELECT products, basket_total,
         ceil(products / 25.0)::int AS batches,
         0.01::numeric AS list_risk,
         0.01::numeric AS lookup_risk,
         0.03::numeric AS batch_risk
  FROM pages
)
SELECT products, basket_total,
       1 + products AS n_plus_one_queries,
       1 + batches AS batched_queries,
       round(100 * (1 - (1 - list_risk)
         * power(1 - lookup_risk, products::numeric)), 2) AS n_plus_one_slow_pct,
       round(100 * (1 - (1 - list_risk)
         * power(1 - batch_risk, batches::numeric)), 2) AS batched_slow_pct
FROM model
ORDER BY products;`,
        insight: "Batching reduces the chance of encountering a slow query in these examples, even with the higher assumed risk per batch. The percentages describe encountering any slow query. Sequential waits can also accumulate into a slow page. Measure the complete page and avoid batches so large that their own cost outweighs the saved calls." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "A page needs n independent calls. Each has probability p of being slow. Which expression gives the chance that at least one is slow?",
            o: ["power(p, n)", "power(1 - p, n)", "1 - power(1 - p, n)", "1 - power(p, n)"],
            a: 2,
            why: "The chance of one quick call is 1 - p. Independence lets you multiply that value across all required calls. Subtracting the chance that every call is quick from one gives the chance that at least one is slow." },
          { q: "Several required calls start together with enough capacity and no other page work. What determines when the page is ready?",
            o: ["The sum of the individual call durations.", "The maximum of the individual call durations.", "The mean of the individual call durations.", "The median of the individual call durations."],
            a: 1,
            why: "The page waits for its last required answer. The maximum gives that finish when every call starts together. The sum describes a sequential schedule. Neither the mean nor the median establishes when all answers have arrived." },
          { q: "A team proposes sending a second copy of every slow request while the database is already overloaded. What is the main concern?",
            o: ["Extra requests can increase the existing load.", "The original request will always finish first.", "The second request must use a different query.", "The slower request will always cancel itself."],
            a: 0,
            why: "Sending copies consumes capacity and can worsen queueing. Either request might win, and cancellation needs deliberate handling. Consider hedging only when duplicate execution is safe and the system has enough spare capacity." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A colleague says the product page must be fast because individual database queries are usually fast. Explain how fan-out changes the chance of a delay, why shared delays affect the calculation and how sequential and parallel waits differ. Describe when you would batch queries, when you might try a hedged read and what you would measure before keeping either change." },
    ] },
  { id: "m53",
    n: "53",
    phase: 12,
    title: "Connection pooling",
    mins: 35,
    sub: "Work out how many connections an application needs, where requests wait and which settings survive when connections are reused.",
    learn: ["Connection budgets across application replicas and workers", "Little's law and average connection demand", "Waiting when a pool is full", "Session and transaction pooling", "SET and SET LOCAL", "Prepared statements across connections", "Reading pg_stat_activity alongside pool measurements"],
    setup: `CREATE TABLE IF NOT EXISTS m53_deployments (
  scenario text PRIMARY KEY,
  replicas int NOT NULL,
  workers int NOT NULL,
  pool_size int NOT NULL,
  max_overflow int NOT NULL
);
TRUNCATE m53_deployments;
INSERT INTO m53_deployments VALUES
  ('Normal', 3, 4, 5, 2),
  ('Scaled up', 6, 4, 5, 2),
  ('Smaller pools', 6, 4, 3, 1);
CREATE TABLE IF NOT EXISTS m53_settings (
  position int PRIMARY KEY,
  observation text NOT NULL,
  borrower text
);
TRUNCATE m53_settings;
CREATE TABLE IF NOT EXISTS m53_sample (
  statement_name text,
  created_by_sql boolean,
  process_id int,
  activity_state text,
  wait_type text,
  wait_event text,
  sample_number int
);
TRUNCATE m53_sample;`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Application replicas</b><span>Each copy runs worker processes</span></div><div class='arrow'>↓</div><div><b>Worker pools</b><span>Borrow a connection or wait</span></div><div class='arrow'>↓</div><div><b>Optional PgBouncer</b><span>Share server connections between clients</span></div><div class='arrow'>↓</div><div class='hi'><b>PostgreSQL</b><span>A limited number of server connections</span></div></div>" },
        text: "<p>A shop adds more copies of its checkout service before a sale. Each copy starts its own connection pools. Suddenly the database refuses connections, even though nobody changed the database settings. Module 33 introduced application pools. Here we work out their combined demand and follow a request through them.</p><dl class='topics'><div><dt>Connection budget</dt><dd>A pool keeps connections available for reuse. Add up the limits of every independent pool that connects to the same server.</dd></div><div><dt>Little's law</dt><dd>For a stable flow of work, the average number of connections in use equals the checkout rate multiplied by the average time each connection is held.</dd></div><div><dt>Pool waiting</dt><dd>Checkout means borrowing a connection. If all connections are taken, another request may have to wait until a borrower returns one.</dd></div><div><dt>Pooling modes</dt><dd>PgBouncer is a service between clients and PostgreSQL. It can assign a server connection for a whole client session or for each transaction.</dd></div><div><dt>Session state</dt><dd>A session is the lifetime of a database connection. Settings can survive a commit and affect whoever uses that connection next.</dd></div><div><dt>Prepared statements</dt><dd>A prepared statement gives a reusable SQL command a name. Its availability depends on the connection and how the client prepared it.</dd></div><div><dt>Finding the wait</dt><dd>PostgreSQL reports activity on its own connections. The application and PgBouncer have separate information about clients waiting to borrow one.</dd></div></dl><p class='small'>Sources: <a href='https://docs.sqlalchemy.org/en/20/core/pooling.html' target='_blank' rel='noopener'>docs.sqlalchemy.org / pooling</a>, <a href='https://www.postgresql.org/docs/18/runtime-config-connection.html' target='_blank' rel='noopener'>postgresql.org / runtime-config-connection</a>, <a href='https://bpb-us-e1.wpmucdn.com/sites.mit.edu/dist/9/2055/files/2020/05/ContentServer.pdf' target='_blank' rel='noopener'>bpb-us-e1.wpmucdn.com / ContentServer</a>, <a href='https://www.pgbouncer.org/features.html' target='_blank' rel='noopener'>pgbouncer.org / features</a>, <a href='https://www.pgbouncer.org/config.html' target='_blank' rel='noopener'>pgbouncer.org / config</a>, <a href='https://www.postgresql.org/docs/18/sql-set.html' target='_blank' rel='noopener'>postgresql.org / sql-set</a>, <a href='https://www.postgresql.org/docs/18/runtime-config-custom.html' target='_blank' rel='noopener'>postgresql.org / runtime-config-custom</a>, <a href='https://www.postgresql.org/docs/18/sql-prepare.html' target='_blank' rel='noopener'>postgresql.org / sql-prepare</a>, <a href='https://www.postgresql.org/docs/18/view-pg-prepared-statements.html' target='_blank' rel='noopener'>postgresql.org / view-pg-prepared-statements</a>, <a href='https://www.postgresql.org/docs/18/monitoring-stats.html' target='_blank' rel='noopener'>postgresql.org / monitoring-stats</a></p>" },
      { kind: "try",
        title: "Count every pool before scaling up",
        short: "Connection budget",
        scene: { type: "data",
          items: [
            { sql: "SELECT scenario, replicas, workers, pool_size, max_overflow FROM m53_deployments ORDER BY replicas, pool_size DESC LIMIT 12",
              title: "Alternative application deployments" },
          ],
          caption: "Each application replica has several worker processes. Each worker owns an independent pool." },
        text: "<p>Model a service connecting directly to PostgreSQL. A replica is a running copy of the application. Each worker has a SQLAlchemy pool with a fixed size and an allowance for extra connections called overflow. Subtract reserved slots and other services from the server limit. Then compare each deployment's maximum demand with the remaining budget. The deployments are alternatives.</p>",
        sql: `WITH budget AS (
  SELECT 120 AS server_limit,
         5 AS reserved_slots,
         15 AS other_services
), demand AS (
  SELECT scenario,
         replicas * workers AS pools,
         replicas * workers * pool_size AS regular_limit,
         replicas * workers * (pool_size + max_overflow) AS peak_limit
  FROM m53_deployments
), limits AS (
  SELECT server_limit - reserved_slots - other_services AS available
  FROM budget
)
SELECT scenario, pools, regular_limit, peak_limit,
       available AS app_budget,
       available - peak_limit AS spare_slots
FROM demand CROSS JOIN limits
ORDER BY peak_limit;`,
        insight: "The normal deployment can open 84 connections. Scaling up raises the limit to 168 against a budget of 100. Smaller pools bring it down to 96. These are possible peaks. Pools can open connections as needed. Include overlapping deployments during releases when calculating the real peak." },
      { kind: "try",
        title: "Estimate how many connections are busy",
        short: "Little's law",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Checkout rate</b><span>Successful checkouts per second</span></div><div class='arrow'>↓</div><div><b>Multiply by mean holding time</b><span>Seconds from checkout to return</span></div><div class='arrow'>↓</div><div class='hi'><b>Average connections in use</b><span>Include waits for queries or external calls while the connection is held</span></div></div>" },
        text: "<p>Little's law relates the average amount of work in a system to the rate at which work passes through it and the average time it spends there. Model a stable service with enough connections. Count successful checkouts per second and measure the whole period from borrowing to returning a connection. Compare the effect of keeping a connection while calling another service.</p>",
        sql: `WITH workload(scenario, checkouts_per_second, sql_ms, other_held_ms) AS (
  VALUES
    ('Database work only', 200, 30, 0),
    ('External call while borrowed', 200, 30, 120),
    ('Higher checkout rate', 400, 30, 0),
    ('Both changes', 400, 30, 120)
)
SELECT scenario, checkouts_per_second,
       sql_ms + other_held_ms AS mean_hold_ms,
       round(checkouts_per_second *
             (sql_ms + other_held_ms) / 1000.0, 2) AS mean_busy
FROM workload
ORDER BY checkouts_per_second, other_held_ms;`,
        insight: "At the same checkout rate, holding the connection during the external call raises average demand from 6 to 30. Return it earlier when the transaction permits. The mean gives a starting point for sizing. Bursts and uneven demand across workers can still produce queues." },
      { kind: "try",
        title: "Follow requests through a full pool",
        short: "Pool waiting",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>Connection A</b>First request takes it</div><div><b>Connection B</b>Second request takes it</div><div><b>Waiting line</b>Next request takes the first connection returned</div></div>" },
        text: "<p>Model a pool with two connections and requests served in arrival order. Each request holds its connection for the same number of ticks. A tick is an invented unit of time. Requests arrive one tick apart. The recursive query follows each connection through successive borrowers. A borrower can start only after it arrives and its connection becomes free.</p>",
        sql: `WITH RECURSIVE requests AS (
  SELECT i AS request_id, i - 1 AS arrival_tick,
         5 AS hold_ticks
  FROM generate_series(1, 10) AS g(i)
), schedule AS (
  SELECT request_id, request_id AS connection_no,
         arrival_tick, arrival_tick AS start_tick,
         arrival_tick + hold_ticks AS return_tick
  FROM requests
  WHERE request_id <= 2
  UNION ALL
  SELECT r.request_id, s.connection_no, r.arrival_tick,
         greatest(r.arrival_tick, s.return_tick),
         greatest(r.arrival_tick, s.return_tick) + r.hold_ticks
  FROM schedule s
  JOIN requests r ON r.request_id = s.request_id + 2
)
SELECT request_id, connection_no, arrival_tick,
       start_tick, start_tick - arrival_tick AS wait_ticks,
       return_tick
FROM schedule
ORDER BY request_id;`,
        insight: "The first two requests start immediately. Request 3 waits 3 ticks. Request 10 waits 12 ticks. With equal holding times the connections take turns, which makes this schedule possible. A pool timeout limits how long callers wait. Increasing the pool can make matters worse if the database is already overloaded." },
      { kind: "try",
        title: "Watch a setting reach the next borrower",
        short: "Session state",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>Session pooling</b>The client keeps its server connection until it disconnects</div><div><b>Transaction pooling</b>The server connection returns to the pool after each transaction</div><div><b>SET LOCAL</b>The setting expires when the transaction ends</div></div>" },
        text: "<p>Run real transactions on this page's single connection. We model successive borrowers by giving them names. PostgreSQL accepts a custom setting with a two-part name, so we can observe its lifetime without changing query behaviour. The first borrower uses <code>SET</code>. The next uses <code>SET LOCAL</code>. Record the value before and after each commit, then clear the demonstration setting.</p>",
        sql: `TRUNCATE m53_settings;
BEGIN;
SET m53.borrower = 'Asha';
INSERT INTO m53_settings VALUES
  (1, 'During first transaction', current_setting('m53.borrower'));
COMMIT;
INSERT INTO m53_settings VALUES
  (2, 'After first commit', current_setting('m53.borrower'));
BEGIN;
SET LOCAL m53.borrower = 'Ravi';
INSERT INTO m53_settings VALUES
  (3, 'During second transaction', current_setting('m53.borrower'));
COMMIT;
INSERT INTO m53_settings VALUES
  (4, 'After second commit', current_setting('m53.borrower'));
RESET m53.borrower;
SELECT observation, borrower
FROM m53_settings
ORDER BY position;`,
        insight: "Asha survives the first commit. Ravi appears only inside the second transaction, then Asha returns. In transaction pooling, the next transaction may receive a different server connection. Set request-specific values locally inside the transaction that needs them. Choose session pooling when the client depends on persistent session state." },
      { kind: "try",
        title: "Find a prepared statement and its server process",
        short: "Inspect activity",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Application pool</b><span>Measure checkout waits and timeouts here</span></div><div class='arrow'>↓</div><div><b>PgBouncer</b><span>Inspect clients waiting for server connections here</span></div><div class='arrow'>↓</div><div class='hi'><b>PostgreSQL</b><span>Read pg_stat_activity and pg_prepared_statements here</span></div></div>" },
        text: "<p>Module 37 introduced <code>pg_stat_activity</code>. Now use it to locate the server process executing a named command. Prepare an insert that records its own entry from <code>pg_prepared_statements</code> and looks up the current process by its identifier. Execute it, remove the prepared statement and read the saved observation. The left join keeps the result visible even if the embedded server supplies no activity row.</p>",
        sql: `TRUNCATE m53_sample;
PREPARE m53_observe(int) AS
  INSERT INTO m53_sample
  SELECT p.name::text, p.from_sql, pg_backend_pid(),
         a.state, a.wait_event_type, a.wait_event, $1
  FROM pg_prepared_statements p
  LEFT JOIN pg_stat_activity a ON a.pid = pg_backend_pid()
  WHERE p.name = 'm53_observe';
EXECUTE m53_observe(1);
DEALLOCATE m53_observe;
SELECT statement_name, created_by_sql, process_id,
       coalesce(activity_state, 'unavailable') AS activity,
       coalesce(wait_type, 'none reported') AS wait_type,
       coalesce(wait_event, 'none reported') AS wait_event
FROM m53_sample
ORDER BY sample_number;`,
        insight: "SQL PREPARE belongs to one server session. PgBouncer transaction pooling can support named statements sent through the client protocol when max_prepared_statements is positive. SQL PREPARE lacks that support across transactions. An active server process can itself be waiting. Requests still waiting for an application connection have no server process of their own." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "Four application replicas each run three workers. Each worker has a direct pool of five connections and two overflow connections. What is the combined peak?",
            o: ["20 connections across the deployment", "28 connections across the deployment", "60 connections across the deployment", "84 connections across the deployment"],
            a: 3,
            why: "There are 12 independent pools. Each permits seven simultaneous connections including overflow. Multiply 12 by seven to get 84. The regular pool limit alone would give 60." },
          { q: "A stable service completes 300 checkouts per second. Each connection is held for 0.04 seconds on average. What does Little's law tell you?",
            o: ["The average number of busy connections is 12", "The maximum number of busy connections is 12", "A pool of 12 guarantees immediate checkout", "The average number of waiting requests is 12"],
            a: 0,
            why: "Multiplying 300 by 0.04 gives 12 connections in use on average. The holding interval begins at checkout, so it excludes the preceding queue. The calculation gives neither a peak nor a guarantee about waiting." },
          { q: "A client uses PgBouncer transaction pooling. It needs a request setting and wants to reuse named prepared statements across transactions. Which design fits?",
            o: ["Use SET once and SQL PREPARE once per client", "Use SET LOCAL per transaction and supported protocol preparation", "Use SET once and SQL PREPARE after each commit", "Use SET LOCAL before BEGIN and keep SQL PREPARE names"],
            a: 1,
            why: "SET LOCAL belongs inside the transaction that uses it. A compatible driver can use named protocol statements when PgBouncer has prepared statement tracking enabled. SQL PREPARE names cannot be assumed to follow a client between server connections." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A service doubles its application replicas and starts reporting checkout timeouts, although PostgreSQL shows some idle connections. Explain how you would calculate the connection budget, estimate average demand, locate the waiting requests and decide whether transaction pooling is safe for the service's settings and prepared statements." },
    ] },
  { id: "m54",
    n: "54",
    phase: 12,
    title: "Backpressure",
    mins: 35,
    sub: "Limit incoming work, measure how far consumers have fallen behind and decide which requests to accept during overload.",
    learn: ["Bounded queues and admission decisions", "Producer and consumer rates", "Backlog growth and refused work", "Oldest message age", "Drain time with continuing arrivals", "Priorities and starvation", "Atomic token bucket rate limiting"],
    setup: `CREATE TABLE IF NOT EXISTS m54_offers (
  job_id int PRIMARY KEY,
  submitted_second int NOT NULL,
  priority int NOT NULL CHECK (priority IN (1, 2)),
  task text NOT NULL
);
TRUNCATE m54_offers;
INSERT INTO m54_offers VALUES
  (101, 0, 1, 'Daily report'),
  (102, 1, 1, 'Search refresh'),
  (103, 2, 2, 'Receipt email'),
  (104, 3, 2, 'Booking alert'),
  (105, 4, 2, 'Payment notice'),
  (106, 5, 1, 'Report export'),
  (107, 6, 2, 'Dispatch alert');
CREATE TABLE IF NOT EXISTS m54_queue (
  slot int PRIMARY KEY CHECK (slot BETWEEN 1 AND 5),
  job_id int UNIQUE NOT NULL,
  submitted_second int NOT NULL,
  priority int NOT NULL CHECK (priority IN (1, 2)),
  task text NOT NULL
);
TRUNCATE m54_queue;
CREATE TABLE IF NOT EXISTS m54_buckets (
  client text PRIMARY KEY,
  capacity int NOT NULL CHECK (capacity > 0),
  refill_per_second int NOT NULL CHECK (refill_per_second >= 0),
  tokens int NOT NULL CHECK (tokens BETWEEN 0 AND capacity),
  last_second int NOT NULL CHECK (last_second >= 0)
);
TRUNCATE m54_buckets;
INSERT INTO m54_buckets VALUES
  ('Burst', 10, 2, 9, 5),
  ('Recovering', 10, 2, 1, 7),
  ('Too soon', 10, 2, 1, 9);`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Producers</b><span>Send new jobs</span></div><div class='arrow'>↓</div><div><b>Admission decision</b><span>Accept, refuse or ask the sender to slow down</span></div><div class='arrow'>↓</div><div class='hi'><b>Bounded queue</b><span>Keep a fixed limit on waiting work</span></div><div class='arrow'>↓</div><div><b>Consumers</b><span>Choose jobs and complete them</span></div></div>" },
        text: "<p>A booking service sends confirmation emails through a queue. The email provider slows down while new bookings keep arriving. Customers start receiving confirmations long after they need them. Module 30 showed how workers claim jobs. Here we decide how much work should enter the queue in the first place.</p><dl class='topics'><div><dt>Backpressure</dt><dd>A busy consumer signals that producers should slow down. Producers are the callers submitting work. Consumers are the workers processing it.</dd></div><div><dt>Bounded queues</dt><dd>A bounded queue has a fixed capacity. Refusing new work or dropping work under an explicit policy is called load shedding.</dd></div><div><dt>Rates and backlog</dt><dd>A rate measures jobs per unit of time. The backlog is the work still waiting after consumers finish what they can.</dd></div><div><dt>Message age</dt><dd>The age of a waiting message is the time since it entered the queue. An old message can reveal a problem even in a short queue.</dd></div><div><dt>Drain time</dt><dd>Drain time estimates how long it will take to clear a backlog. Continuing arrivals use some of the available processing capacity.</dd></div><div><dt>Priorities</dt><dd>Priority decides which work goes first. Starvation occurs when some work keeps losing its turn and may never run.</dd></div><div><dt>Token bucket</dt><dd>A bucket holds a limited number of credits called tokens. Tokens accumulate at a chosen rate and each accepted request spends some.</dd></div></dl><p class='small'>Sources: <a href='https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/' target='_blank' rel='noopener'>aws.amazon.com / avoiding-insurmountable-queue-backlogs</a>, <a href='https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/' target='_blank' rel='noopener'>aws.amazon.com / using-load-shedding-to-avoid-overload</a>, <a href='https://www.rfc-editor.org/rfc/rfc3290.html#section-5.1.3' target='_blank' rel='noopener'>rfc-editor.org / rfc3290</a>, <a href='https://www.postgresql.org/docs/18/ddl-constraints.html' target='_blank' rel='noopener'>postgresql.org / ddl-constraints</a>, <a href='https://www.postgresql.org/docs/18/sql-insert.html' target='_blank' rel='noopener'>postgresql.org / sql-insert</a>, <a href='https://www.postgresql.org/docs/18/queries-with.html' target='_blank' rel='noopener'>postgresql.org / queries-with</a>, <a href='https://www.postgresql.org/docs/18/sql-update.html' target='_blank' rel='noopener'>postgresql.org / sql-update</a>, <a href='https://www.postgresql.org/docs/18/transaction-iso.html' target='_blank' rel='noopener'>postgresql.org / transaction-iso</a></p>" },
      { kind: "try",
        title: "Give the queue a hard capacity",
        short: "Bounded queue",
        scene: { type: "data",
          items: [
            { sql: "SELECT slot, job_id, task, priority FROM m54_queue ORDER BY slot LIMIT 12",
              title: "Occupied queue slots" },
          ],
          caption: "Each slot can hold one waiting job. The queue accepts only slot numbers from 1 to 5." },
        text: "<p>Model a producer offering a batch of jobs in arrival order. The queue's primary key makes each slot unique. A check constraint limits the allowed slot numbers. Together they enforce the capacity even if different producers try to insert jobs. Match the offers to free slots and use the rows returned by the insert to tell the caller which offers succeeded.</p>",
        sql: `TRUNCATE m54_queue;
WITH free_slots AS (
  SELECT s AS slot, row_number() OVER (ORDER BY s) AS position
  FROM generate_series(1, 5) AS g(s)
  WHERE NOT EXISTS (
    SELECT 1 FROM m54_queue q WHERE q.slot = s
  )
), offers AS (
  SELECT o.*, row_number() OVER (
    ORDER BY submitted_second, job_id
  ) AS position
  FROM m54_offers o
), accepted AS (
  INSERT INTO m54_queue (slot, job_id, submitted_second, priority, task)
  SELECT f.slot, o.job_id, o.submitted_second, o.priority, o.task
  FROM offers o JOIN free_slots f USING (position)
  ORDER BY f.slot
  ON CONFLICT DO NOTHING
  RETURNING job_id, slot
)
SELECT o.job_id, o.task, a.slot,
       CASE WHEN a.job_id IS NULL THEN 'refused'
            ELSE 'accepted' END AS decision
FROM offers o LEFT JOIN accepted a USING (job_id)
ORDER BY o.submitted_second, o.job_id;`,
        insight: "Five jobs enter and two are refused. Even the urgent dispatch alert is turned away from this full queue. A producer must handle refusal explicitly. With competing producers, a slot conflict can also refuse an offer. Avoid silently dropping work that the business has promised to complete." },
      { kind: "try",
        title: "Run a burst through the queue second by second",
        short: "Changing rates",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Start of a model second</b><span>Carry forward the previous backlog</span></div><div class='arrow'>↓</div><div><b>Admit arrivals</b><span>Refuse any that cannot fit</span></div><div class='arrow'>↓</div><div><b>Process available work</b><span>Stop at the consumer limit</span></div><div class='arrow'>↓</div><div class='hi'><b>End of the second</b><span>Carry the remaining jobs forward</span></div></div>" },
        text: "<p>Simulate producers and consumers with a recursive query. Each model second starts with arrivals. The queue admits whatever fits, then consumers finish up to their processing limit. Producers initially send work faster than consumers can finish it. Later they slow down. Follow both the backlog and the refused count to see what the capacity limit hides.</p>",
        sql: `WITH RECURSIVE rates AS (
  SELECT s AS second_no,
         CASE WHEN s <= 4 THEN 4 ELSE 1 END AS offered,
         2 AS consumer_limit,
         5 AS capacity
  FROM generate_series(1, 8) AS g(s)
), flow(second_no, offered, admitted, refused, completed, backlog) AS (
  SELECT 0, 0, 0, 0, 0, 0
  UNION ALL
  SELECT r.second_no, r.offered,
         least(r.offered, r.capacity - f.backlog),
         greatest(0, f.backlog + r.offered - r.capacity),
         least(r.consumer_limit, least(r.capacity, f.backlog + r.offered)),
         greatest(0, least(r.capacity, f.backlog + r.offered) - r.consumer_limit)
  FROM flow f
  JOIN rates r ON r.second_no = f.second_no + 1
)
SELECT second_no, offered, admitted, refused, completed, backlog,
       (sum(refused) OVER (ORDER BY second_no))::int AS total_refused
FROM flow
WHERE second_no > 0
ORDER BY second_no;`,
        insight: "The end-of-second backlog stays at 3 during part of the burst while refusals continue. By the end, 5 jobs have been refused and the backlog is empty. A flat queue can hide overload. Track offered, admitted and completed work separately, and check whether producers actually slow down." },
      { kind: "try",
        title: "Measure age and estimate recovery",
        short: "Drain time",
        scene: { type: "data",
          items: [
            { sql: "SELECT job_id, task, submitted_second, 12 - submitted_second AS age_seconds FROM m54_queue ORDER BY submitted_second, job_id LIMIT 12",
              title: "Waiting messages at model second 12" },
          ],
          caption: "This uses the stored queue from the first exercise. The rate simulation left it unchanged." },
        text: "<p>Return to the stored queue. Use a model clock so every run measures the same message ages. Estimate recovery under several steady arrival rates. Spare capacity is the completion rate minus the incoming rate. Divide the backlog by positive spare capacity and round up to whole seconds. Assume equally costly jobs, continuing arrivals and no further refusals for this estimate.</p>",
        sql: `WITH backlog AS (
  SELECT count(*)::int AS waiting,
         12 - min(submitted_second) AS oldest_seconds,
         round(avg(12 - submitted_second), 1) AS mean_seconds
  FROM m54_queue
), rates(arrivals_per_second, completions_per_second) AS (
  VALUES (0, 3), (1, 3), (2, 3), (3, 3), (4, 3)
), recovery AS (
  SELECT b.*, r.*,
         completions_per_second - arrivals_per_second AS spare_rate
  FROM backlog b CROSS JOIN rates r
)
SELECT waiting, oldest_seconds, mean_seconds,
       arrivals_per_second, completions_per_second, spare_rate,
       CASE WHEN waiting = 0 THEN '0'
            WHEN spare_rate > 0
              THEN ceil(waiting::numeric / spare_rate)::text
            ELSE 'no recovery' END AS drain_seconds
FROM recovery
ORDER BY arrivals_per_second;`,
        insight: "The oldest message is 12 seconds old. With 5 jobs waiting and 3 completions per second, stopping arrivals gives a 2 second estimate. Continuing at 2 arrivals per second stretches it to 5 seconds. Equal or higher arrival rates leave no spare capacity for recovery under these assumptions." },
      { kind: "try",
        title: "Protect urgent work without forgetting old jobs",
        short: "Fair priorities",
        scene: { type: "data",
          items: [
            { sql: "SELECT job_id, task, CASE priority WHEN 2 THEN 'urgent' ELSE 'routine' END AS service_class, 12 - submitted_second AS age_seconds FROM m54_queue ORDER BY priority DESC, submitted_second, job_id LIMIT 12",
              title: "The queue in strict priority order" },
          ],
          caption: "Urgent jobs come first. Within each priority, the oldest job wins." },
        text: "<p>Compare two ways to choose the next batch of three jobs. Strict priority always chooses urgent work first. The second policy reserves a place for the oldest routine job if one exists, then fills the remaining places by priority. Model these decisions with ranks so you can compare both policies on exactly the same queue without removing any jobs.</p>",
        sql: `WITH ranked AS (
  SELECT q.*,
         row_number() OVER (
           PARTITION BY priority ORDER BY submitted_second, job_id
         ) AS position_in_class,
         row_number() OVER (
           ORDER BY priority DESC, submitted_second, job_id
         ) AS strict_position
  FROM m54_queue q
), compared AS (
  SELECT *, row_number() OVER (
    ORDER BY CASE WHEN priority = 1 AND position_in_class = 1
                  THEN 0 ELSE 1 END,
             priority DESC, submitted_second, job_id
  ) AS reserved_position
  FROM ranked
)
SELECT job_id, task, 12 - submitted_second AS age_seconds,
       CASE WHEN strict_position <= 3 THEN 'run' ELSE 'wait' END AS strict_policy,
       CASE WHEN reserved_position <= 3 THEN 'run' ELSE 'wait' END AS reserved_policy
FROM compared
ORDER BY submitted_second, job_id;`,
        insight: "Strict priority selects all three urgent jobs. Reserving a place lets the oldest routine job run and delays the payment notice. Continuous urgent arrivals could otherwise starve routine work. Avoid reserving capacity for routine jobs when doing so would break a firm deadline for urgent work." },
      { kind: "try",
        title: "Refill and spend tokens in one atomic update",
        short: "Token bucket",
        scene: { type: "data",
          items: [
            { sql: "SELECT client, capacity, refill_per_second, tokens, last_second FROM m54_buckets ORDER BY client LIMIT 12",
              title: "Stored credit and the last recorded refill" },
          ],
          caption: "Each client has a separate bucket. The exercise resets these starting balances before each run." },
        text: "<p>Limit work before it reaches the queue. Model each request at second 10 with a cost of five tokens. Calculate the credit earned since the last successful update, cap it at the bucket capacity and spend only if enough is available. Keep the calculation and the test in one atomic <code>UPDATE</code>. The other statements restore the example and display the decisions.</p>",
        sql: `TRUNCATE m54_buckets;
INSERT INTO m54_buckets VALUES
  ('Burst', 10, 2, 9, 5),
  ('Recovering', 10, 2, 1, 7),
  ('Too soon', 10, 2, 1, 9);
WITH request AS (
  SELECT 10 AS now_second, 5 AS cost
), spent AS (
  UPDATE m54_buckets b
  SET tokens = least(b.capacity,
        b.tokens + (r.now_second - b.last_second) * b.refill_per_second
      ) - r.cost,
      last_second = r.now_second
  FROM request r
  WHERE r.now_second >= b.last_second
    AND least(b.capacity,
        b.tokens + (r.now_second - b.last_second) * b.refill_per_second
      ) >= r.cost
  RETURNING b.client, b.tokens, b.last_second
)
SELECT b.client,
       least(b.capacity, b.tokens +
         (r.now_second - b.last_second) * b.refill_per_second
       ) AS available_before,
       r.cost,
       CASE WHEN s.client IS NULL THEN 'refused'
            ELSE 'accepted' END AS decision,
       coalesce(s.tokens, b.tokens) AS stored_tokens,
       coalesce(s.last_second, b.last_second) AS stored_second
FROM m54_buckets b CROSS JOIN request r
LEFT JOIN spent s ON s.client = b.client
ORDER BY b.client;`,
        insight: "Burst is capped at 10 tokens before spending. Recovering earns enough to pay. Too soon has only 3 available, so its stored row stays unchanged. At Read Committed, PostgreSQL rechecks the condition after a competing update. Avoid one shared bucket for unrelated clients because every successful spend would compete for the same row." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "A bounded queue stays at its capacity while producers keep submitting work. Which measurement best reveals whether new work is being refused?",
            o: ["Compare the offered count with the admitted count", "Compare the queue capacity with the worker count", "Compare the oldest age with the newest age", "Compare the queue depth with its previous depth"],
            a: 0,
            why: "For a policy that either accepts or refuses each offer, the difference between offered and admitted work counts refusals. A queue at its limit can keep the same depth while turning away many requests." },
          { q: "A backlog contains 60 equally costly jobs. Consumers finish 10 jobs per second and 7 new jobs enter per second. Assuming steady rates, how long will recovery take?",
            o: ["6 seconds using the completion rate", "9 seconds using the incoming rate", "20 seconds using the spare rate", "60 seconds using the backlog alone"],
            a: 2,
            why: "Continuing arrivals consume seven of the ten available completions each second. That leaves three per second for the backlog. Dividing 60 by three gives 20 seconds." },
          { q: "Two requests try to spend the last available tokens from the same bucket at Read Committed. Which approach protects the balance?",
            o: ["Read the tokens first and let each caller approve its spend", "Compute the refill and test the cost in one conditional UPDATE", "Read the tokens first and save each caller's new balance later", "Approve both requests and recalculate the balance afterwards"],
            a: 1,
            why: "The conditional update locks the row as it changes it. A competing updater that waits for a committed change rechecks its condition against the newer row. A caller should treat an update that returns no row as a refused spend." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "An email service receives urgent booking confirmations and routine reports. Its provider slows down and the oldest waiting message keeps getting older. Explain how you would bound the queue, signal producers to slow down, estimate recovery, prevent starvation and use an atomic token bucket to control bursts. Say what should happen to work that cannot be accepted." },
    ] },
  { id: "m55",
    n: "55",
    phase: 12,
    title: "Idempotency keys in production",
    mins: 30,
    sub: "Make retries safe when replies go missing, requests change, applications crash and old keys expire.",
    learn: ["Key scope and request hashes", "Atomic key reservation", "Recovery after a crash", "Storing and replaying responses", "Rejecting a changed request", "Expiry and safe clean-up"],
    setup: `CREATE TABLE IF NOT EXISTS m55_cards (
  member_id int PRIMARY KEY,
  stamps int NOT NULL CHECK (stamps >= 0)
);
CREATE TABLE IF NOT EXISTS m55_keys (
  member_id int NOT NULL REFERENCES m55_cards,
  request_key text NOT NULL,
  request_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (member_id, request_key)
);
CREATE TABLE IF NOT EXISTS m55_replies (
  member_id int NOT NULL,
  request_key text NOT NULL,
  status_code int NOT NULL,
  response_body jsonb NOT NULL,
  PRIMARY KEY (member_id, request_key),
  FOREIGN KEY (member_id, request_key)
    REFERENCES m55_keys ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS m55_attempts (
  attempt int PRIMARY KEY,
  member_id int NOT NULL,
  request_key text NOT NULL,
  amount int NOT NULL CHECK (amount > 0)
);
TRUNCATE m55_replies, m55_keys, m55_cards, m55_attempts;
INSERT INTO m55_cards VALUES (7, 8), (9, 4);
INSERT INTO m55_attempts VALUES
  (1, 7, 'order-A', 3),
  (2, 7, 'order-A', 3),
  (3, 7, 'order-A', 5),
  (4, 9, 'order-A', 3),
  (5, 7, 'order-B', 3);
CREATE OR REPLACE VIEW m55_requests AS
SELECT attempt, member_id, request_key, amount,
       sha256(convert_to('add-stamps:v1:' || amount::text, 'UTF8')) AS request_hash
FROM m55_attempts;
CREATE INDEX IF NOT EXISTS m55_keys_expiry ON m55_keys (expires_at);`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Customer earns stamps</b><span>Send a key and an amount</span></div><div class='arrow'>↓</div><div class='hi'><b>Reserve the key</b><span>Only the winning request changes the card</span></div><div class='arrow'>↓</div><div><b>Save the reply and commit</b><span>A matching retry gets the original reply</span></div><div class='arrow'>↓</div><div><b>Remove expired records</b><span>Keep the card and its earned stamps</span></div></div>" },
        text: "<p>A coffee shop adds stamps to a customer's loyalty card. The till loses its connection before the reply arrives. The cashier presses the button again. Module 30 introduced idempotency keys. Here we decide exactly what happens on each retry.</p><dl class='topics'><div><dt>Key scope</dt><dd>An idempotency key identifies one intended action. Scope means the customer and operation within which that key must be unique.</dd></div><div><dt>Request hash</dt><dd>A hash is a fixed-length fingerprint of some input. Save a fingerprint of the agreed request fields so a retry cannot silently change the amount.</dd></div><div><dt>Atomic reservation</dt><dd>Reserve the key by inserting a unique row. Only the request that inserts it may do the work.</dd></div><div><dt>Crash recovery</dt><dd>Keep the reservation, card change and reply in one transaction. A crash before commit leaves none of them committed.</dd></div><div><dt>Response replay</dt><dd>Replay means returning the saved status code and body. The card may have changed again since the original request.</dd></div><div><dt>Changed requests</dt><dd>Reject a reused key when its request hash differs. A genuinely new action needs a fresh key.</dd></div><div><dt>Expiry</dt><dd>Keep completed records for an agreed retry period. Removing a record ends the protection it provided.</dd></div></dl><p class='small'>Sources: <a href='https://www.postgresql.org/docs/18/sql-insert.html' target='_blank' rel='noopener'>postgresql.org / sql-insert</a>, <a href='https://www.postgresql.org/docs/18/transaction-iso.html' target='_blank' rel='noopener'>postgresql.org / transaction-iso</a>, <a href='https://www.postgresql.org/docs/18/tutorial-transactions.html' target='_blank' rel='noopener'>postgresql.org / tutorial-transactions</a>, <a href='https://www.postgresql.org/docs/18/queries-with.html' target='_blank' rel='noopener'>postgresql.org / queries-with</a>, <a href='https://www.postgresql.org/docs/18/functions-binarystring.html' target='_blank' rel='noopener'>postgresql.org / functions-binarystring</a>, <a href='https://www.postgresql.org/docs/18/ddl-constraints.html' target='_blank' rel='noopener'>postgresql.org / ddl-constraints</a>, <a href='https://docs.stripe.com/api/idempotent_requests' target='_blank' rel='noopener'>docs.stripe.com / idempotent_requests</a>, <a href='https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/' target='_blank' rel='noopener'>aws.amazon.com / making-retries-safe-with-idempotent-APIs</a></p>" },
      { kind: "try",
        title: "Decide what makes two requests the same",
        short: "Request identity",
        scene: { type: "data",
          items: [
            { sql: "SELECT attempt, member_id, request_key, amount FROM m55_attempts ORDER BY attempt LIMIT 12",
              title: "Requests received by the till" },
          ],
          caption: "Compare each request with the first. Look separately at the customer, the key and the amount." },
        text: "<p>The shop accepts a positive integer amount. Its request body is the data sent by the till. We turn the validated amount and operation version into a consistent string before calculating its SHA-256 hash. This avoids differences in how a till formats the same value. Compare each attempt with the original. The key table serves only the add-stamps operation.</p>",
        sql: `SELECT r.attempt, r.member_id, r.request_key, r.amount,
       (r.member_id, r.request_key) =
       (first_request.member_id, first_request.request_key) AS same_key_scope,
       r.request_hash = first_request.request_hash AS same_body,
       CASE
         WHEN (r.member_id, r.request_key) <>
              (first_request.member_id, first_request.request_key)
           THEN 'separate action'
         WHEN r.request_hash <> first_request.request_hash
           THEN 'reject change'
         WHEN r.attempt = 1 THEN 'original'
         ELSE 'matching retry'
       END AS decision
FROM m55_requests r
CROSS JOIN m55_requests first_request
WHERE first_request.attempt = 1
ORDER BY r.attempt;`,
        insight: "Attempt 2 is a retry. Attempt 3 changes the amount under the same key. Attempts 4 and 5 describe separate actions despite matching the original hash. A hash alone would merge legitimate purchases. Include every field that changes the intended effect when defining the fingerprint." },
      { kind: "try",
        title: "Crash after reserving the key",
        short: "Crash recovery",
        scene: { type: "data",
          items: [
            { sql: "SELECT member_id, stamps FROM m55_cards WHERE member_id = 7 LIMIT 12",
              title: "Customer's card" },
            { sql: "SELECT member_id, request_key FROM m55_keys ORDER BY member_id, request_key LIMIT 12",
              title: "Committed reservations" },
          ],
          caption: "The explicit rollback models an application losing its connection before commit." },
        text: "<p>Reserve the key with <code>INSERT ON CONFLICT DO NOTHING</code>. The primary key settles competing attempts. The <code>RETURNING</code> clause supplies a row only when the insert succeeds. Use that row to authorise the card update. Now model a crash before saving the reply by rolling back the transaction. This single connection can demonstrate the database outcome without disconnecting the page.</p>",
        sql: `BEGIN;
WITH claimed AS (
  INSERT INTO m55_keys (member_id, request_key, request_hash, expires_at)
  SELECT member_id, request_key, request_hash,
         timestamptz '2026-12-08 10:00:00+00'
  FROM m55_requests WHERE attempt = 1
  ON CONFLICT (member_id, request_key) DO NOTHING
  RETURNING member_id, request_key
)
UPDATE m55_cards c
SET stamps = c.stamps + r.amount
FROM claimed k
JOIN m55_requests r USING (member_id, request_key)
WHERE r.attempt = 1 AND c.member_id = k.member_id;
ROLLBACK;
SELECT c.member_id, c.stamps,
       (SELECT count(*)::int FROM m55_keys
        WHERE member_id = 7 AND request_key = 'order-A') AS reservations,
       (SELECT count(*)::int FROM m55_replies
        WHERE member_id = 7 AND request_key = 'order-A') AS replies
FROM m55_cards c WHERE c.member_id = 7;`,
        insight: "The card still holds 8 stamps. Both counts are zero. A retry can reserve the key again. Committing the reservation separately would leave a key without a reply after this crash. That design needs a recovery procedure to decide whether the original work happened." },
      { kind: "try",
        title: "Let the winning request save the result",
        short: "Atomic completion",
        scene: { type: "data",
          items: [
            { sql: "SELECT member_id, stamps FROM m55_cards WHERE member_id = 7 LIMIT 12",
              title: "Current card balance" },
            { sql: "SELECT member_id, request_key, status_code, response_body FROM m55_replies ORDER BY member_id, request_key LIMIT 12",
              title: "Saved replies" },
          ],
          caption: "Run the step twice. Check whether the second execution earns any more stamps." },
        text: "<p>Retry the purchase and finish it in one SQL statement. Each named part passes its result to the next through <code>RETURNING</code>. The reservation permits the update, and the updated card supplies the response body. The status code is the number the service returns to describe the outcome. Here 200 means success. The expiry date is fixed so the exercise is repeatable.</p>",
        sql: `WITH claimed AS (
  INSERT INTO m55_keys (member_id, request_key, request_hash, expires_at)
  SELECT member_id, request_key, request_hash,
         timestamptz '2026-12-08 10:00:00+00'
  FROM m55_requests WHERE attempt = 1
  ON CONFLICT (member_id, request_key) DO NOTHING
  RETURNING member_id, request_key
), credited AS (
  UPDATE m55_cards c
  SET stamps = c.stamps + r.amount
  FROM claimed k
  JOIN m55_requests r USING (member_id, request_key)
  WHERE r.attempt = 1 AND c.member_id = k.member_id
  RETURNING c.member_id, k.request_key, c.stamps
)
INSERT INTO m55_replies (member_id, request_key, status_code, response_body)
SELECT member_id, request_key, 200,
       jsonb_build_object('stamps', stamps)
FROM credited;
SELECT c.member_id, c.stamps AS current_stamps,
       p.request_key, p.status_code, p.response_body
FROM m55_cards c
JOIN m55_replies p USING (member_id)
WHERE c.member_id = 7 AND p.request_key = 'order-A';`,
        insight: "The first successful execution changes 8 stamps to 11 and saves the reply. Running it again produces no claimed row, so neither later write runs on any rows. A database rollback cannot undo an external payment or email. Use a separate delivery design for those effects." },
      { kind: "try",
        title: "Replay the original reply or reject the changed body",
        short: "Replay decisions",
        scene: { type: "data",
          items: [
            { sql: "SELECT c.member_id, c.stamps AS current_stamps, p.response_body AS original_reply FROM m55_cards c JOIN m55_replies p USING (member_id) WHERE c.member_id = 7 AND p.request_key = 'order-A' LIMIT 12",
              title: "Live state and the saved purchase result" },
          ],
          caption: "A later purchase changes the card. The first purchase still has its own saved reply." },
        text: "<p>Model another purchase by setting the current balance to 14. Then try both duplicate requests. After a reservation conflict, read the existing record in a fresh statement. Under Read Committed, a competing transaction can cause a conflict even when its row was invisible at the start of the insert. Compare hashes before returning any saved body. Our service uses 409 to report a conflicting request.</p>",
        sql: `UPDATE m55_cards SET stamps = 14 WHERE member_id = 7;
INSERT INTO m55_keys (member_id, request_key, request_hash, expires_at)
SELECT member_id, request_key, request_hash,
       timestamptz '2026-12-08 10:00:00+00'
FROM m55_requests WHERE attempt IN (2, 3)
ON CONFLICT (member_id, request_key) DO NOTHING;
SELECT r.attempt, r.amount, c.stamps AS current_stamps,
       CASE
         WHEN k.request_hash <> r.request_hash THEN 'reject change'
         WHEN p.status_code IS NULL THEN 'investigate pending'
         ELSE 'replay'
       END AS decision,
       CASE WHEN k.request_hash <> r.request_hash THEN 409
            ELSE p.status_code END AS reply_code,
       CASE WHEN k.request_hash = r.request_hash
            THEN p.response_body END AS saved_body
FROM m55_requests r
JOIN m55_keys k USING (member_id, request_key)
JOIN m55_cards c USING (member_id)
LEFT JOIN m55_replies p USING (member_id, request_key)
WHERE r.attempt IN (2, 3)
ORDER BY r.attempt;`,
        insight: "Attempt 2 gets the original balance of 11 even though the card now holds 14. Attempt 3 gets a conflict and no saved body. Rebuilding the reply from the current card would change the answer to an old purchase. If clean-up removes the key before lookup, restart the reservation decision." },
      { kind: "try",
        title: "Remove completed keys without losing unfinished work",
        short: "Expiry",
        scene: { type: "data",
          items: [
            { sql: "SELECT k.request_key, (k.expires_at AT TIME ZONE 'UTC')::date AS expiry_date, CASE WHEN p.status_code IS NULL THEN 'pending' ELSE 'complete' END AS state FROM m55_keys k LEFT JOIN m55_replies p USING (member_id, request_key) ORDER BY k.request_key LIMIT 12",
              title: "Records available for retry checks" },
            { sql: "SELECT member_id, stamps FROM m55_cards WHERE member_id = 7 LIMIT 12",
              title: "The customer's earned stamps" },
          ],
          caption: "The clean-up uses a fixed date. The unfinished example models an older service that committed reservations separately." },
        text: "<p>Suppose the agreed retry period has passed for order A. Add an unfinished reservation from an older design and a completed record whose expiry lies ahead. Delete only expired keys with a saved reply. The foreign key removes their replies automatically. In production, choose a retention period that covers delayed retries and run clean-up in small batches when the table is large.</p>",
        sql: `INSERT INTO m55_keys (member_id, request_key, request_hash, expires_at)
SELECT member_id, 'unfinished', request_hash,
       timestamptz '2026-12-05 10:00:00+00'
FROM m55_requests WHERE attempt = 1
ON CONFLICT DO NOTHING;
INSERT INTO m55_keys (member_id, request_key, request_hash, expires_at)
SELECT member_id, request_key, request_hash,
       timestamptz '2026-12-20 10:00:00+00'
FROM m55_requests WHERE attempt = 5
ON CONFLICT DO NOTHING;
INSERT INTO m55_replies VALUES (7, 'order-B', 200, '{"stamps": 14}'::jsonb)
ON CONFLICT DO NOTHING;
DELETE FROM m55_keys k
WHERE k.expires_at <= timestamptz '2026-12-10 10:00:00+00'
  AND EXISTS (
    SELECT 1 FROM m55_replies p
    WHERE p.member_id = k.member_id
      AND p.request_key = k.request_key
  );
SELECT k.request_key,
       (k.expires_at AT TIME ZONE 'UTC')::date AS expiry_date,
       CASE WHEN p.status_code IS NULL THEN 'review unfinished work'
            ELSE 'retain for retries' END AS action,
       c.stamps AS current_stamps
FROM m55_keys k
JOIN m55_cards c USING (member_id)
LEFT JOIN m55_replies p USING (member_id, request_key)
ORDER BY k.request_key;`,
        insight: "Order A has disappeared, order B remains, and the unfinished reservation needs investigation. The card still holds 14 stamps. A late retry of order A could now earn stamps again. If duplicate purchases must be prevented permanently, keep a durable unique purchase reference alongside the business record." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "A customer retries a completed purchase with the original key and a larger amount. What should the service do?",
            o: ["Apply the difference and replace the saved reply", "Return the saved reply without checking the amount", "Reject the changed request and preserve the record", "Replace the hash and repeat the entire purchase"],
            a: 2,
            why: "The original key already identifies an action with a particular request hash. Changing the amount changes that action. Reject the mismatch and require a fresh key for a new purchase." },
          { q: "The application crashes after updating the card and before saving the reply. All work was inside one uncommitted transaction. What happens after rollback?",
            o: ["The key and card change both disappear", "The key survives and the card change disappears", "The card change survives and the key disappears", "The key and card change both survive"],
            a: 0,
            why: "The reservation and update share a transaction. Rolling it back removes both changes. A later retry can claim the key and perform the purchase." },
          { q: "A completed key and its reply have been deleted after expiry. The original request arrives again. What happens in this design?",
            o: ["The old hash still identifies the original purchase", "The current balance reveals the original response", "The foreign key remembers the deleted reservation", "The request can reserve the same key again"],
            a: 3,
            why: "The unique constraint checks records that still exist. Once the record has gone, the same key can be inserted again. Permanent protection requires a separate lasting business rule." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A customer's till loses its connection while adding loyalty stamps. Explain how you would reserve the key, check the request hash and save the reply. Walk through a crash before commit, a lost reply after commit, a retry with a different amount and a retry after clean-up. When would you need a permanent purchase reference?" },
    ] },
  { id: "m56",
    n: "56",
    phase: 12,
    title: "Reading a slow query plan step by step",
    mins: 30,
    sub: "Trace a misleading row estimate through a delivery report, measure repeated work and verify a targeted statistics fix.",
    learn: ["Reading a plan from its scans upwards", "Finding the first bad row estimate", "Multiplying actual rows by loops", "Counting rows removed by a filter", "Testing whether columns are correlated", "Collecting joint value frequencies", "Verifying the original query after a fix"],
    setup: `CREATE TABLE IF NOT EXISTS m56_parcels (
  parcel_id int PRIMARY KEY,
  depot int NOT NULL,
  zone int NOT NULL
);
CREATE TABLE IF NOT EXISTS m56_events (
  parcel_id int NOT NULL,
  event_no int NOT NULL,
  event_type text NOT NULL
);
DROP STATISTICS IF EXISTS m56_depot_zone;
TRUNCATE m56_events, m56_parcels;
INSERT INTO m56_parcels (parcel_id, depot, zone)
SELECT i + 1,
       i % 25 + 1,
       101 + ((i % 25 + CASE WHEN i % 125 < 25 THEN 1 ELSE 0 END) % 25)
FROM generate_series(0, 9999) AS g(i);
INSERT INTO m56_events (parcel_id, event_no, event_type)
SELECT i / 5 + 1, i % 5 + 1,
       CASE WHEN i % 5 = 4 THEN 'late' ELSE 'scan' END
FROM generate_series(0, 49999) AS g(i);
CREATE INDEX IF NOT EXISTS m56_events_parcel ON m56_events (parcel_id);
ANALYZE m56_parcels;
ANALYZE m56_events;`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Delivery report</b><span>Count late events for a depot and zone</span></div><div class='arrow'>↓</div><div><b>Read the scans</b><span>Where do estimated and actual rows first disagree?</span></div><div class='arrow'>↓</div><div class='hi'><b>Account for the work</b><span>Rows returned, rows rejected and executions</span></div><div class='arrow'>↓</div><div><b>Test the explanation</b><span>Compare separate and joint frequencies</span></div><div class='arrow'>↓</div><div><b>Repeat the report</b><span>Check the answer, estimates and work</span></div></div>" },
        text: "<p>A delivery team reports that its late-parcel report is slow. You have never seen the query before. It returns a single number, yet it may inspect many records to produce it. Modules 21 to 25 introduced the individual tools. Here we use them in a single investigation with made-up delivery data.</p><dl class='topics'><div><dt>First bad estimate</dt><dd>A plan node is one operation in the plan. Start with the scans that supply rows and work upwards until the predicted and actual row counts differ substantially.</dd></div><div><dt>Repeated work</dt><dd>Loops count how many times a node ran. Actual rows are an average per execution, so multiply them by loops to recover the approximate total output.</dd></div><div><dt>Rejected rows</dt><dd>Rows Removed by Filter counts rows that reached a filter and failed its test. A repeated scan can discard many rows across all executions.</dd></div><div><dt>Correlation</dt><dd>Two columns are correlated when knowing one value changes how likely the other value is. A depot usually serves particular delivery zones.</dd></div><div><dt>Extended statistics</dt><dd>These describe relationships between columns in the same table. A most common values list records how often particular combinations occur.</dd></div><div><dt>Verification</dt><dd>Run the original query again. Check the answer and the first bad estimate before deciding whether the new plan does less work.</dd></div></dl><p class='small'>Sources: <a href='https://www.postgresql.org/docs/18/using-explain.html' target='_blank' rel='noopener'>postgresql.org / using-explain</a>, <a href='https://www.postgresql.org/docs/18/planner-stats.html' target='_blank' rel='noopener'>postgresql.org / planner-stats</a>, <a href='https://www.postgresql.org/docs/18/multivariate-statistics-examples.html' target='_blank' rel='noopener'>postgresql.org / multivariate-statistics-examples</a>, <a href='https://www.postgresql.org/docs/18/sql-createstatistics.html' target='_blank' rel='noopener'>postgresql.org / sql-createstatistics</a>, <a href='https://www.postgresql.org/docs/18/sql-analyze.html' target='_blank' rel='noopener'>postgresql.org / sql-analyze</a>, <a href='https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/explain.c' target='_blank' rel='noopener'>github.com / explain.c</a></p>" },
      { kind: "try",
        title: "Start at the scans of an unfamiliar report",
        short: "First reading",
        scene: { type: "plan",
          caption: "Find the scan of m56_parcels. Compare its estimated and actual output, then follow those rows into the join and the final count." },
        text: "<p>The report counts late events for parcels from depot 7 going to zone 107. Run it with ordinary statistics and inspect the plan. The final count always produces a single result row. Move down to the operations that read each table. For each scan, compare estimated rows with actual rows per execution. Make a note of the parcel estimate before changing anything.</p>",
        sql: `DROP STATISTICS IF EXISTS m56_depot_zone;
ANALYZE m56_parcels;
SELECT count(*)::int AS late_events
FROM m56_parcels p
JOIN m56_events e ON e.parcel_id = p.parcel_id
WHERE p.depot = 7
  AND p.zone = 107
  AND e.event_type = 'late';`,
        insight: "The report counts 320 late events. The parcel scan supplies 320 matching parcels. Compare that count with the planner's prediction. An underestimate there can carry into the join and make repeated lookups look cheap. The particular join method can vary between installations." },
      { kind: "try",
        title: "Isolate the first suspect and count rejected rows",
        short: "Filter losses",
        scene: { type: "plan",
          caption: "Read the parcel scan below the aggregate. Its output counts passing rows. Rows Removed by Filter accounts for rejected candidates." },
        text: "<p>Remove the events table and keep exactly the parcel conditions. This separates a mistake in estimating the filters from a mistake in estimating the join. Read the scan below the count. If it is a sequential scan, it visits the whole table. Add the passing rows and the rows removed by its filter to account for the data it examined.</p>",
        sql: `SELECT count(*)::int AS matching_parcels
FROM m56_parcels
WHERE depot = 7 AND zone = 107;`,
        insight: "The conditions accept 320 of the 10,000 parcels. A complete sequential scan rejects the other 9,680. The estimate can already be wrong before any join takes place. A large rejection count alone does not establish that an index would improve the report." },
      { kind: "try",
        title: "Turn a small inner scan into total work",
        short: "Multiply loops",
        scene: { type: "plan",
          caption: "Find the event scan inside the subplan. Multiply its actual rows and its rows removed by filter separately by its loops." },
        text: "<p>Use a diagnostic version of the report that asks for a late-event count for each matching parcel. The inner query refers to the current parcel, so its work can repeat. Find the event scan beneath the inner count. Read its loops and average output. If the index finds events by parcel and a filter checks their type, also multiply the average rejected rows by loops.</p>",
        sql: `SELECT sum((
  SELECT count(*)
  FROM m56_events e
  WHERE e.parcel_id = p.parcel_id
    AND e.event_type = 'late'
))::int AS late_events
FROM m56_parcels p
WHERE p.depot = 7 AND p.zone = 107;`,
        insight: "Each matching parcel has 5 events. An index lookup by parcel returns 1 late event after rejecting 4 others. Across 320 lookups that means 320 passing events and 1,280 rejected events. Displayed averages can be rounded. Use the loops on the scan itself when checking your plan." },
      { kind: "try",
        title: "Test the assumption behind the bad estimate",
        short: "Test correlation",
        scene: { type: "data",
          items: [
            { sql: "SELECT depot, zone, count(*)::int AS parcels FROM m56_parcels WHERE depot BETWEEN 6 AND 8 GROUP BY depot, zone ORDER BY depot, zone LIMIT 12",
              title: "Which zones do nearby depots serve?" },
          ],
          caption: "Look for a common pairing within each depot. The query compares the observed count with a prediction based on separate frequencies." },
        text: "<p>Independence means that knowing the depot gives no extra information about the zone. Under that assumption, multiply the fraction matching the depot by the fraction matching the zone, then multiply by the table size. Calculate this prediction directly from the data. Compare it with the observed joint count and with the estimate you saw in the parcel scan.</p>",
        sql: `WITH counts AS (
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE depot = 7)::int AS depot_rows,
         count(*) FILTER (WHERE zone = 107)::int AS zone_rows,
         count(*) FILTER (
           WHERE depot = 7 AND zone = 107
         )::int AS actual_pair
  FROM m56_parcels
), prediction AS (
  SELECT *, depot_rows::numeric * zone_rows / total AS independent_rows
  FROM counts
)
SELECT total, depot_rows, zone_rows,
       round(independent_rows, 2) AS predicted_pair,
       actual_pair,
       round(actual_pair / NULLIF(independent_rows, 0), 2) AS underestimate_factor
FROM prediction;`,
        insight: "Each condition alone matches 400 parcels. Independence predicts 16 matches together, while the actual count is 320. The prediction is too small by a factor of 20. The separate counts are accurate here. Their relationship supplies the missing information." },
      { kind: "try",
        title: "Collect joint frequencies and rerun the original report",
        short: "Verify fix",
        scene: { type: "plan",
          caption: "Compare this plan with the first one. Check the parcel estimate, the join method, the event scan loops and the final answer." },
        text: "<p>Create extended statistics of kind <code>mcv</code>, short for most common values. This records frequent depot and zone pairs together. Run <code>ANALYZE</code> to populate the statistics, then run the original report unchanged. Compare the parcel estimate with the actual count. Check whether the join strategy or repeated work changed. A better estimate can still lead to the same plan.</p>",
        sql: `CREATE STATISTICS IF NOT EXISTS m56_depot_zone (mcv)
ON depot, zone FROM m56_parcels;
ANALYZE m56_parcels;
SELECT count(*)::int AS late_events
FROM m56_parcels p
JOIN m56_events e ON e.parcel_id = p.parcel_id
WHERE p.depot = 7
  AND p.zone = 107
  AND e.event_type = 'late';`,
        insight: "The answer remains 320. Look for a parcel estimate closer to that count and compare the work in both plans. Joint statistics address the related filters on the parcel table. Avoid adding them for unrelated columns or expecting them to fix a join estimate caused by relationships across tables." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "The parcel scan underestimates its output, and the join above it also underestimates its output. Where should you investigate first?",
            o: ["The final aggregate that returns the report", "The parcel scan and its combined conditions", "The join method selected for the two tables", "The index size on the events table"],
            a: 1,
            why: "The parcel estimate is already wrong before the join receives any rows. Investigating that first helps distinguish the original mistake from an error passed upwards." },
          { q: "An event scan shows 1 actual row, 4 rows removed by filter and 320 loops. How many rows passed and how many failed that filter across all executions in this example?",
            o: ["320 passed and 4 failed", "1,280 passed and 320 failed", "320 passed and 1,280 failed", "1,600 passed and 320 failed"],
            a: 2,
            why: "Multiply both per-execution figures by 320. The scan returns 320 events and rejects 1,280. These figures are exact here because each parcel has the same event pattern." },
          { q: "Joint statistics improve the parcel estimate, but the original report still uses the same join method. What should you do?",
            o: ["Check the result and work before judging the benefit", "Remove the statistics because the join stayed the same", "Force a different join to confirm the estimate improved", "Assume the report is faster because the estimate improved"],
            a: 0,
            why: "An improved estimate can leave the chosen plan unchanged. Verify the result, inspect actual work and compare performance under representative conditions before claiming an improvement." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A colleague sees a report that returns one row and wants to replace its join immediately. Explain how you would find the first bad estimate, count repeated work and rejected rows, test whether the depot and zone are correlated, and verify a statistics change. What evidence would you need before saying the report is faster?" },
    ] },
  { id: "m57",
    n: "57",
    phase: 12,
    title: "Write amplification",
    mins: 30,
    sub: "Measure how much write-ahead log a small change generates and find out which design choices increase the work.",
    learn: ["Logical changes and physical writes", "WAL bytes per updated row", "The cost of extra indexes", "HOT updates and fillfactor", "Wide rows and TOAST", "Full-page images", "Write amplification in LSM trees"],
    setup: `CREATE TABLE IF NOT EXISTS m57_stock (
  id int PRIMARY KEY,
  depot int NOT NULL,
  qty int NOT NULL,
  note text NOT NULL
) WITH (fillfactor = 100);
ALTER TABLE m57_stock ALTER COLUMN note SET STORAGE EXTERNAL;
CREATE TEMP TABLE IF NOT EXISTS m57_results (
  test text PRIMARY KEY,
  changed int NOT NULL,
  hot int NOT NULL,
  wal_bytes numeric NOT NULL
);
TRUNCATE m57_stock, m57_results;
DROP INDEX IF EXISTS m57_qty_idx;
DROP INDEX IF EXISTS m57_depot_idx;
DROP INDEX IF EXISTS m57_depot_id_idx;
ALTER TABLE m57_stock SET (fillfactor = 100);`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Application</b><span>Change the quantity of an item</span></div><div class='arrow'>↓</div><div><b>PostgreSQL</b><span>New row version and possible index entries</span></div><div class='arrow'>↓</div><div class='hi'><b>Storage work</b><span>WAL records, changed pages and later cleanup</span></div></div>" },
        text: "<p>A shop changes the stock count whenever someone buys an item. The count fits in a small integer. Why can these tiny changes generate so much work for the database?</p><dl class='topics'><div><dt>Write amplification</dt><dd>A logical change is the change the application asks for. Write amplification compares the bytes written at a particular layer with the bytes the application changes.</dd></div><div><dt>WAL per update</dt><dd>Module 43 introduced the write-ahead log, or WAL. We measure how far its insertion position advances during a batch of updates and divide by the rows changed.</dd></div><div><dt>Extra indexes</dt><dd>An ordinary update can require fresh entries in several indexes, even when some indexed values stay the same. Each index has a write cost to weigh against its read benefit.</dd></div><div><dt>HOT and fillfactor</dt><dd>Module 14 introduced heap-only tuple updates, or HOT. We measure how often PostgreSQL can reuse existing index entries when it has room on the original table page.</dd></div><div><dt>Wide rows and TOAST</dt><dd>TOAST is PostgreSQL's way of handling large values. Changing a small field beside a large value can cost much less than changing part of the large value itself.</dd></div><div><dt>Full-page images</dt><dd>A checkpoint establishes a recovery starting point. PostgreSQL can record a copy of a page in WAL when the page first changes after a checkpoint.</dd></div><div><dt>LSM trees</dt><dd>A log-structured merge tree collects writes in memory and writes sorted files. Later merges can write the same data again.</dd></div></dl><p class='small'>Sources: <a href='https://www.postgresql.org/docs/18/functions-admin.html' target='_blank' rel='noopener'>postgresql.org / functions-admin</a>, <a href='https://www.postgresql.org/docs/18/wal-internals.html' target='_blank' rel='noopener'>postgresql.org / wal-internals</a>, <a href='https://www.postgresql.org/docs/18/storage-hot.html' target='_blank' rel='noopener'>postgresql.org / storage-hot</a>, <a href='https://www.postgresql.org/docs/18/sql-createtable.html' target='_blank' rel='noopener'>postgresql.org / sql-createtable</a>, <a href='https://www.postgresql.org/docs/18/monitoring-stats.html' target='_blank' rel='noopener'>postgresql.org / monitoring-stats</a>, <a href='https://www.postgresql.org/docs/18/storage-toast.html' target='_blank' rel='noopener'>postgresql.org / storage-toast</a>, <a href='https://www.postgresql.org/docs/18/sql-altertable.html' target='_blank' rel='noopener'>postgresql.org / sql-altertable</a>, <a href='https://www.postgresql.org/docs/18/runtime-config-wal.html' target='_blank' rel='noopener'>postgresql.org / runtime-config-wal</a>, <a href='https://www.postgresql.org/docs/18/sql-explain.html' target='_blank' rel='noopener'>postgresql.org / sql-explain</a>, <a href='https://github.com/meta/rocksdb/wiki/RocksDB-Overview' target='_blank' rel='noopener'>github.com / RocksDB-Overview</a>, <a href='https://github.com/meta/rocksdb/wiki/Compaction' target='_blank' rel='noopener'>github.com / Compaction</a></p>" },
      { kind: "try",
        title: "Measure WAL for a small stock change",
        short: "WAL per row",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Before</b><span>Read the WAL insertion position</span></div><div class='arrow'>↓</div><div class='hi'><b>Update</b><span>Increase each stock count</span></div><div class='arrow'>↓</div><div><b>After</b><span>Divide the distance travelled by the rows changed</span></div></div>" },
        text: "<p>Module 50 measured WAL for a workload. Here we build a small measuring function so we can repeat the same experiment. A log sequence number, or LSN, identifies a position in WAL. The function saves the position before and after the update. It also reads the current transaction's HOT counters. We count the full stored size of the integer as the logical change.</p>",
        sql: `CREATE OR REPLACE FUNCTION m57_measure(p_test text, p_note boolean DEFAULT false)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  start_lsn pg_lsn;
  end_lsn pg_lsn;
  hot_before bigint;
  hot_after bigint;
  affected int;
BEGIN
  SELECT n_tup_hot_upd INTO hot_before
  FROM pg_stat_xact_user_tables
  WHERE relid = 'm57_stock'::regclass;

  start_lsn := pg_current_wal_insert_lsn();
  IF p_note THEN
    UPDATE m57_stock SET note = overlay(note PLACING 'sent' FROM 1 FOR 4);
  ELSE
    UPDATE m57_stock SET qty = qty + 1;
  END IF;
  GET DIAGNOSTICS affected = ROW_COUNT;
  end_lsn := pg_current_wal_insert_lsn();

  SELECT n_tup_hot_upd INTO hot_after
  FROM pg_stat_xact_user_tables
  WHERE relid = 'm57_stock'::regclass;

  INSERT INTO m57_results(test, changed, hot, wal_bytes)
  VALUES (p_test, affected, (hot_after - hot_before)::int,
          pg_wal_lsn_diff(end_lsn, start_lsn))
  ON CONFLICT (test) DO UPDATE
  SET changed = excluded.changed,
      hot = excluded.hot,
      wal_bytes = excluded.wal_bytes;
  RETURN affected;
END;
$$;
TRUNCATE m57_stock, m57_results;
INSERT INTO m57_stock
SELECT g, g % 20, 100, 'ready'
FROM generate_series(1, 2000) AS g;
SELECT m57_measure('baseline');
SELECT changed AS rows_changed,
       pg_column_size(100::int) AS logical_bytes_per_row,
       wal_bytes AS batch_wal_bytes,
       round(wal_bytes / changed, 2) AS wal_bytes_per_row,
       round(wal_bytes / (changed * pg_column_size(100::int)), 2) AS wal_to_logical_ratio
FROM m57_results WHERE test = 'baseline';`,
        insight: "The ratio compares WAL generated with the size of the fields replaced. It excludes later table and index page writes, cleanup and the transaction's eventual commit record. The insertion position covers the whole cluster, so unrelated activity can inflate the result on a busy server." },
      { kind: "try",
        title: "Charge each extra index for its writes",
        short: "Index cost",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>First layout</b>Primary key and quantity index</div><div><b>Second layout</b>Same indexes plus depot and depot with item ID</div><div><b>Same edit</b>Only quantity changes</div></div>" },
        text: "<p>We index the quantity in both layouts. Changing it prevents HOT, which lets us examine the cost of the other indexes separately. The second layout adds indexes on fields that stay unchanged. We reload the same stock before each measurement. Index creation and loading happen outside the measured update, so their WAL is excluded from the comparison.</p>",
        sql: `TRUNCATE m57_results;
DROP INDEX IF EXISTS m57_depot_idx;
DROP INDEX IF EXISTS m57_depot_id_idx;
CREATE INDEX IF NOT EXISTS m57_qty_idx ON m57_stock(qty);
TRUNCATE m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, 'ready'
FROM generate_series(1, 2000) AS g;
SELECT m57_measure('2 indexes');
CREATE INDEX m57_depot_idx ON m57_stock(depot);
CREATE INDEX m57_depot_id_idx ON m57_stock(depot, id);
TRUNCATE m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, 'ready'
FROM generate_series(1, 2000) AS g;
SELECT m57_measure('4 indexes');
SELECT test, changed AS rows_changed, hot AS hot_updates,
       round(wal_bytes / changed, 2) AS wal_bytes_per_row
FROM m57_results ORDER BY test;`,
        insight: "Compare the WAL per row with the same number of updated rows and no HOT updates. An ordinary update gives the new row version a new physical address. The extra B-tree indexes need entries pointing to it. Check the read benefit before keeping overlapping indexes on a busy table." },
      { kind: "try",
        title: "Buy space for HOT updates",
        short: "Page space",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>Fillfactor 100</b>Inserts use as much page space as possible</div><div><b>Fillfactor 50</b>Inserts leave roughly half the page available</div><div><b>HOT opportunity</b>The new version fits beside the old one</div></div>" },
        text: "<p>Remove the secondary indexes so that quantity can change without affecting an indexed column. Fillfactor is the percentage of a table page that inserts aim to fill. We load the same rows at different fillfactors and measure both the HOT count and WAL. Reloading matters because changing the setting alone leaves existing rows where they are.</p>",
        sql: `TRUNCATE m57_results;
DROP INDEX IF EXISTS m57_qty_idx;
DROP INDEX IF EXISTS m57_depot_idx;
DROP INDEX IF EXISTS m57_depot_id_idx;
ALTER TABLE m57_stock SET (fillfactor = 100);
TRUNCATE m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, 'ready'
FROM generate_series(1, 2000) AS g;
SELECT m57_measure('packed');
ALTER TABLE m57_stock SET (fillfactor = 50);
TRUNCATE m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, 'ready'
FROM generate_series(1, 2000) AS g;
SELECT m57_measure('room reserved');
SELECT test, changed AS rows_changed, hot AS hot_updates,
       round(100.0 * hot / changed, 1) AS hot_percent,
       round(wal_bytes / changed, 2) AS wal_bytes_per_row
FROM m57_results ORDER BY test;`,
        insight: "Compare the HOT percentage alongside the WAL per row. Reserved space gives the new version a better chance of fitting on the original page. A lower fillfactor also spreads the rows over more pages. Avoid reserving large amounts of space for a table that mainly receives inserts." },
      { kind: "try",
        title: "Change a small field beside a large value",
        short: "TOAST cost",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Stock row</b><span>Item ID, depot, quantity and a pointer</span></div><div class='arrow'>↓</div><div class='hi'><b>TOAST storage</b><span>The large note is stored in chunks</span></div><div class='arrow'>↓</div><div><b>Choice</b><span>Keep the note or construct a replacement</span></div></div>" },
        text: "<p>Module 15 showed how PostgreSQL stores large values outside the main row. Our note uses the <code>EXTERNAL</code> storage setting, which allows this without compression. We first change the integer beside the note. Then we reload the rows and replace the first four letters of each note. Both edits replace four bytes of application data. Compare the WAL they generate.</p>",
        sql: `TRUNCATE m57_results;
TRUNCATE m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, repeat('open', 3000)
FROM generate_series(1, 120) AS g;
SELECT m57_measure('quantity only');
TRUNCATE m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, repeat('open', 3000)
FROM generate_series(1, 120) AS g;
SELECT m57_measure('note prefix', true);
SELECT test, changed AS rows_changed,
       octet_length(repeat('open', 3000)) AS note_bytes,
       hot AS hot_updates,
       round(wal_bytes / changed, 2) AS wal_bytes_per_row
FROM m57_results ORDER BY test;`,
        insight: "An unchanged external note can keep its existing TOAST pointer. Editing its prefix constructs a replacement value and can generate WAL for many chunks. Even a HOT update of the main row can involve substantial TOAST work. Consider keeping small fields that change frequently in separate columns rather than inside a large value." },
      { kind: "try",
        title: "Find full-page images in the WAL figures",
        short: "Page images",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Checkpoint</b><span>A recovery starting point</span></div><div class='arrow'>↓</div><div class='hi'><b>First change to an existing page</b><span>A full-page image may enter WAL</span></div><div class='arrow'>↓</div><div><b>Later changes</b><span>Ordinary change records usually suffice until the next checkpoint</span></div></div>" },
        text: "<p>A crash can leave a page partly written. With <code>full_page_writes</code> enabled, PostgreSQL normally protects an existing page by logging its image on the first change after a checkpoint. We use <code>EXPLAIN (ANALYZE, WAL)</code> to execute successive updates and collect their WAL figures. The code extracts the image count from the plan. We leave checkpoint scheduling to PostgreSQL, so either run may show no images.</p>",
        sql: `CREATE TEMP TABLE IF NOT EXISTS m57_images (
  pass int PRIMARY KEY,
  records int,
  images int,
  wal_bytes numeric
);
TRUNCATE m57_images, m57_stock;
INSERT INTO m57_stock
SELECT g, g % 20, 100, 'ready'
FROM generate_series(1, 2000) AS g;
DO $$
DECLARE
  report json;
  i int;
BEGIN
  FOR i IN 1..2 LOOP
    EXECUTE 'EXPLAIN (ANALYZE, WAL, TIMING OFF, FORMAT JSON) UPDATE m57_stock SET qty = qty + 1 WHERE id <= 200'
    INTO report;
    INSERT INTO m57_images
    SELECT i,
           (report -> 0 -> 'Plan' ->> 'WAL Records')::int,
           (report -> 0 -> 'Plan' ->> 'WAL FPI')::int,
           (report -> 0 -> 'Plan' ->> 'WAL Bytes')::numeric;
  END LOOP;
END;
$$;
SELECT pass, records AS wal_records, images AS full_page_images,
       wal_bytes, current_setting('full_page_writes') AS page_protection
FROM m57_images ORDER BY pass;`,
        insight: "Read the image count alongside WAL bytes. Pages created or already changed since the last checkpoint do not normally need a full-page image until the next checkpoint. Keep page protection enabled for crash safety. A log-structured merge tree takes another approach. It collects changes in memory and writes sorted files. Compaction, the process of merging those files, can rewrite older data. Compare total writes over a sustained workload before choosing a storage engine." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "What does the difference between two WAL insertion positions measure?",
            o: ["The table space occupied by new row versions", "The distance advanced in the cluster's WAL", "The data pages physically written to storage", "The WAL generated by the current session alone"],
            a: 1,
            why: "The insertion position advances as records enter the cluster's WAL. Other sessions can contribute to the distance. Measuring actual storage writes requires additional observations." },
          { q: "A quantity column has a B-tree index. Why might a lower table fillfactor fail to produce HOT updates when quantity changes?",
            o: ["The index makes the table ignore its fillfactor", "The new row must always use a different page", "The changed index key still needs a new entry", "The old index entry is removed at every commit"],
            a: 2,
            why: "HOT needs space on the original page and an update that leaves the columns referenced by ordinary indexes unchanged. Reserving space addresses only the first condition." },
          { q: "A small edit generates unusually high WAL and the plan reports many full-page images. What should you investigate first?",
            o: ["Whether many pages first changed after a checkpoint", "Whether every changed row acquired a new constraint", "Whether the application increased its fetch size", "Whether the query returned extra columns to the client"],
            a: 0,
            why: "Page images protect recovery from partial page writes. A workload touching many pages for the first time after a checkpoint can generate more WAL even when each logical edit is small." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A shop generates a lot of WAL from small stock changes. Explain how you would measure the cost per change, separate index work from HOT and TOAST effects, and account for checkpoints. Why would you also measure longer-term storage writes before recommending an LSM-based database?" },
    ] },
  { id: "m58",
    n: "58",
    phase: 12,
    title: "Consistent hashing",
    mins: 30,
    sub: "Build a hash ring in SQL and measure how adding a server changes key ownership, balance and request load.",
    learn: ["Modulo hashing and key movement", "PostgreSQL hash partitioning", "Hash rings and clockwise lookup", "Virtual nodes and balance", "Adding a server without moving unrelated keys", "Hot keys and request load"],
    setup: `CREATE TABLE IF NOT EXISTS m58_keys (
  key_id int PRIMARY KEY,
  h bigint NOT NULL,
  requests int NOT NULL
) PARTITION BY HASH (key_id);
CREATE TABLE IF NOT EXISTS m58_p0 PARTITION OF m58_keys FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS m58_p1 PARTITION OF m58_keys FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS m58_p2 PARTITION OF m58_keys FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS m58_p3 PARTITION OF m58_keys FOR VALUES WITH (MODULUS 4, REMAINDER 3);
CREATE TABLE IF NOT EXISTS m58_ring (
  layout text NOT NULL,
  pos bigint NOT NULL,
  server_no int NOT NULL,
  slot int NOT NULL,
  PRIMARY KEY (layout, pos, server_no, slot),
  UNIQUE (layout, server_no, slot)
);
TRUNCATE m58_keys, m58_ring;
INSERT INTO m58_keys(key_id, h, requests)
SELECT g, ('x' || left(md5('key-' || g::text), 8))::bit(32)::bigint, 1
FROM generate_series(1, 4000) AS g;`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Customer key</b><span>Turn a customer ID into a position</span></div><div class='arrow'>↓</div><div class='hi'><b>Routing rule</b><span>Choose a server by remainder or by ring position</span></div><div class='arrow'>↓</div><div><b>New server joins</b><span>Count changed owners and compare their loads</span></div></div>" },
        text: "<p>A shop keeps customer baskets on several servers. It adds another server before a busy weekend. How many baskets need to move, and will the new server receive a fair share of the work? We model the servers and their routing rules with tables in one PostgreSQL connection.</p><dl class='topics'><div><dt>Hashing</dt><dd>A hash function turns a key into a repeatable value. We use part of the output of <code>md5</code> to give each key a numerical position.</dd></div><div><dt>Modulo hashing</dt><dd>Modulo means the remainder after division. Dividing a hash by the server count gives a simple routing rule, but adding a server changes the divisor.</dd></div><div><dt>PostgreSQL hash partitions</dt><dd>Module 40 introduced hash partitioning. PostgreSQL matches a hash against partition boundaries expressed as a modulus and remainder.</dd></div><div><dt>Consistent hashing</dt><dd>Arrange hash positions in a circle called a ring. Each key belongs to the next server position in increasing order, wrapping back to the start when necessary.</dd></div><div><dt>Virtual nodes</dt><dd>A virtual node is one position on the ring owned by a physical server. Giving each server several positions can spread its share of the ring more evenly.</dd></div><div><dt>Movement</dt><dd>A key moves when its owner changes. Keeping existing ring positions fixed limits movement when a new server joins.</dd></div><div><dt>Hot keys</dt><dd>A hot key receives much more traffic than other keys. Even a well-balanced key count can hide an overloaded server.</dd></div></dl><p class='small'>Sources: <a href='https://www.postgresql.org/docs/18/ddl-partitioning.html' target='_blank' rel='noopener'>postgresql.org / ddl-partitioning</a>, <a href='https://www.postgresql.org/docs/18/sql-createtable.html' target='_blank' rel='noopener'>postgresql.org / sql-createtable</a>, <a href='https://www.postgresql.org/docs/18/functions-string.html' target='_blank' rel='noopener'>postgresql.org / functions-string</a>, <a href='https://www.postgresql.org/docs/18/functions-bitstring.html' target='_blank' rel='noopener'>postgresql.org / functions-bitstring</a>, <a href='https://www.postgresql.org/docs/18/ddl-system-columns.html' target='_blank' rel='noopener'>postgresql.org / ddl-system-columns</a>, <a href='https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf' target='_blank' rel='noopener'>allthingsdistributed.com / amazon-dynamo-sosp2007</a>, <a href='https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-uniform-load.html' target='_blank' rel='noopener'>docs.aws.amazon.com / bp-partition-key-uniform-load</a>, <a href='https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-sharding.html' target='_blank' rel='noopener'>docs.aws.amazon.com / bp-partition-key-sharding</a></p>" },
      { kind: "try",
        title: "Change the divisor from four to five",
        short: "Modulo movement",
        scene: { type: "html",
          html: "<div class='tw' style='border:0'><table><thead><tr><th>Hash</th><th>Hash % 4</th><th>Hash % 5</th></tr></thead><tbody><tr><td>7</td><td>3</td><td>2</td></tr><tr><td>12</td><td>0</td><td>2</td></tr><tr><td>20</td><td>0</td><td>0</td></tr></tbody></table></div>" },
        text: "<p>The model gives each customer a hash using the first eight hexadecimal digits of <code>md5</code>. We number servers from zero and use <code>%</code> to find the remainder. Compare each customer's owner with four and five servers. The keys also live in real PostgreSQL hash partitions. We group by <code>tableoid</code>, which identifies the table holding each row, to see the native partitions.</p>",
        sql: `WITH routes AS (
  SELECT tableoid::regclass::text AS native_partition,
         h % 4 AS old_owner,
         h % 5 AS new_owner
  FROM m58_keys
)
SELECT coalesce(native_partition, 'all partitions') AS partition_name,
       count(*)::int AS keys,
       count(*) FILTER (WHERE old_owner = new_owner)::int AS stayed,
       count(*) FILTER (WHERE old_owner <> new_owner)::int AS moved,
       round(100.0 * count(*) FILTER (WHERE old_owner <> new_owner) / count(*), 1) AS moved_percent
FROM routes
GROUP BY GROUPING SETS ((native_partition), ())
ORDER BY grouping(native_partition), native_partition;`,
        insight: "Read the total moved count. Changing the divisor can move keys between existing servers as well as onto the new one. PostgreSQL also uses modulus and remainder, with its own hash function. It supports compatible mixed moduli for gradual splits. A modulus of four cannot coexist with five in the same partition set." },
      { kind: "try",
        title: "Find the next server on a hash ring",
        short: "Ring lookup",
        scene: { type: "data",
          items: [
            { sql: "SELECT server_no, pos AS ring_position FROM m58_ring WHERE layout = 'single' ORDER BY pos, server_no LIMIT 12",
              title: "Server positions in increasing order" },
          ],
          caption: "Read down the positions. After the last position, continue at the first." },
        text: "<p>Give each model server a position using the same hash calculation as the keys. We call a server position a token. Our lookup takes the first token at or above the key's position. If there is none, it takes the smallest token. The function uses the ring table's ordered index. We include a probe beyond the largest token to demonstrate the wrap back to the beginning.</p>",
        sql: `DELETE FROM m58_ring WHERE layout = 'single';
INSERT INTO m58_ring(layout, pos, server_no, slot)
SELECT 'single',
       ('x' || left(md5('server-' || s::text || '-1'), 8))::bit(32)::bigint,
       s, 1
FROM generate_series(0, 3) AS s;
CREATE OR REPLACE FUNCTION m58_owner(p_layout text, p_hash bigint)
RETURNS int LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT server_no FROM m58_ring
     WHERE layout = p_layout AND pos >= p_hash
     ORDER BY pos, server_no, slot LIMIT 1),
    (SELECT server_no FROM m58_ring
     WHERE layout = p_layout
     ORDER BY pos, server_no, slot LIMIT 1)
  );
$$;
WITH probes AS (
  SELECT 'key ' || key_id::text AS sample, h
  FROM m58_keys WHERE key_id <= 6
  UNION ALL
  SELECT 'wrap probe', max(pos) + 1
  FROM m58_ring WHERE layout = 'single'
)
SELECT sample, h AS key_position,
       m58_owner('single', h) AS owner,
       h > (SELECT max(pos) FROM m58_ring WHERE layout = 'single') AS wraps
FROM probes ORDER BY h, sample;`,
        insight: "Match each key position to the next token in the displayed table. The wrap probe belongs to the server with the smallest token. Each server owns the interval after the preceding token up to and including its own. Unequal gaps give servers unequal shares of the ring." },
      { kind: "try",
        title: "Give each server several positions",
        short: "Virtual nodes",
        scene: { type: "html",
          html: "<div class='boxes'><div><b>Single token</b>One interval per server</div><div><b>Virtual nodes</b>Several scattered intervals per server</div><div><b>Balance test</b>Count keys owned by each physical server</div></div>" },
        text: "<p>A server with a large gap before its token can own a large share of the keys. We give each server 64 virtual nodes by hashing its number together with a slot number. The first slot keeps the original token. We then route the same customers through both layouts. Compare the spread of the counts and each server's distance from an equal share.</p>",
        sql: `DELETE FROM m58_ring WHERE layout = 'four';
INSERT INTO m58_ring(layout, pos, server_no, slot)
SELECT 'four',
       ('x' || left(md5('server-' || s::text || '-' || v::text), 8))::bit(32)::bigint,
       s, v
FROM generate_series(0, 3) AS s
CROSS JOIN generate_series(1, 64) AS v;
ANALYZE m58_ring;
CREATE TEMP TABLE IF NOT EXISTS m58_routes (
  layout text NOT NULL,
  key_id int NOT NULL,
  owner int NOT NULL,
  PRIMARY KEY (layout, key_id)
);
DELETE FROM m58_routes WHERE layout IN ('single', 'four');
INSERT INTO m58_routes(layout, key_id, owner)
SELECT l.layout, k.key_id, m58_owner(l.layout, k.h)
FROM m58_keys AS k
CROSS JOIN (VALUES ('single'), ('four')) AS l(layout);
WITH counts AS (
  SELECT l.layout, s.server_no, count(r.key_id)::int AS keys
  FROM (VALUES ('single'), ('four')) AS l(layout)
  CROSS JOIN generate_series(0, 3) AS s(server_no)
  LEFT JOIN m58_routes AS r
    ON r.layout = l.layout AND r.owner = s.server_no
  GROUP BY l.layout, s.server_no
)
SELECT server_no,
       max(keys) FILTER (WHERE layout = 'single') AS one_token,
       max(keys) FILTER (WHERE layout = 'four') AS many_tokens,
       (SELECT count(*)::int / 4 FROM m58_keys) AS equal_share
FROM counts GROUP BY server_no ORDER BY server_no;`,
        insight: "Compare the largest and smallest counts in each column. Multiple tokens let a server collect several smaller intervals. This can improve balance, although it cannot guarantee equal shares. Extra tokens also mean more routing information to store and more intervals to manage when ownership changes." },
      { kind: "try",
        title: "Add a server and count which keys move",
        short: "Ring movement",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Before</b><span>Existing tokens own their intervals</span></div><div class='arrow'>↓</div><div class='hi'><b>Insert new tokens</b><span>Keep every existing token in place</span></div><div class='arrow'>↓</div><div><b>After</b><span>Compare old and new owners for each key</span></div></div>" },
        text: "<p>Copy the existing ring and add tokens for server 4, our fifth server. We keep every old token in place. For each routing rule, count keys that move to the newcomer and keys that move between existing servers. This is a model of ownership changes. A real system must also transfer the data and coordinate when clients start using the new routing information.</p>",
        sql: `DELETE FROM m58_ring WHERE layout = 'five';
INSERT INTO m58_ring(layout, pos, server_no, slot)
SELECT 'five', pos, server_no, slot
FROM m58_ring WHERE layout = 'four';
INSERT INTO m58_ring(layout, pos, server_no, slot)
SELECT 'five',
       ('x' || left(md5('server-4-' || v::text), 8))::bit(32)::bigint,
       4, v
FROM generate_series(1, 64) AS v;
ANALYZE m58_ring;
DELETE FROM m58_routes WHERE layout = 'five';
INSERT INTO m58_routes(layout, key_id, owner)
SELECT 'five', key_id, m58_owner('five', h) FROM m58_keys;
WITH changes AS (
  SELECT 'modulo' AS routing, (h % 4)::int AS old_owner,
         (h % 5)::int AS new_owner
  FROM m58_keys
  UNION ALL
  SELECT 'ring', a.owner, b.owner
  FROM m58_routes AS a
  JOIN m58_routes AS b USING (key_id)
  WHERE a.layout = 'four' AND b.layout = 'five'
)
SELECT routing, count(*)::int AS keys,
       count(*) FILTER (WHERE old_owner <> new_owner)::int AS moved,
       count(*) FILTER (WHERE new_owner = 4)::int AS to_new_server,
       count(*) FILTER (WHERE old_owner <> new_owner AND new_owner <> 4)::int AS between_old_servers,
       round(100.0 * count(*) FILTER (WHERE old_owner <> new_owner) / count(*), 1) AS moved_percent
FROM changes GROUP BY routing ORDER BY routing;`,
        insight: "On the ring, every changed owner is the newcomer. Existing tokens keep their relative order, so another old server cannot take over a key. Modulo routing has no such guarantee when the divisor changes. A fixed server set with cheap redistribution may be simpler to manage with modulo routing." },
      { kind: "try",
        title: "Give one customer most of the requests",
        short: "Hot keys",
        scene: { type: "data",
          items: [
            { sql: "SELECT key_id, requests FROM m58_keys ORDER BY requests DESC, key_id LIMIT 6",
              title: "Customers with the most model requests" },
          ],
          caption: "The key positions stay fixed while the number of requests changes." },
        text: "<p>Until now every customer generated the same amount of work. Give one customer a much larger request count and leave the others alone. We use made-up request counts to model traffic. Join them to the five-server ring and compare each server's share of keys with its share of requests. Assume every request costs the same amount of work.</p>",
        sql: `UPDATE m58_keys
SET requests = CASE WHEN key_id = 17 THEN 20000 ELSE 1 END;
WITH load_by_server AS (
  SELECT s.server_no,
         count(k.key_id)::int AS keys,
         coalesce(sum(k.requests), 0)::int AS requests,
         coalesce(max(k.requests), 0) AS busiest_key_requests
  FROM generate_series(0, 4) AS s(server_no)
  LEFT JOIN m58_routes AS r
    ON r.layout = 'five' AND r.owner = s.server_no
  LEFT JOIN m58_keys AS k ON k.key_id = r.key_id
  GROUP BY s.server_no
)
SELECT server_no, keys,
       round(100.0 * keys / sum(keys) OVER (), 1) AS key_percent,
       requests,
       round(100.0 * requests / sum(requests) OVER (), 1) AS request_percent,
       busiest_key_requests
FROM load_by_server ORDER BY requests DESC, server_no;`,
        insight: "The owner of the busiest key receives a disproportionate share of requests. More virtual nodes still send that key to one owner. For repeated reads, consider caching or additional read copies. For writes, split the key only when the application can safely combine the results. Measure traffic as well as stored keys." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "Why can changing hash % 4 to hash % 5 move a key between two existing servers?",
            o: ["The key receives a new hash whenever a server joins", "The server numbers must be assigned again at startup", "The same hash can have a different remainder", "The old servers must receive equal numbers of keys"],
            a: 2,
            why: "The hash stays the same. Changing the divisor changes the remainder for many values, including values whose new remainder still names an existing server. PostgreSQL hash partition boundaries also use remainders." },
          { q: "A new server adds tokens to a ring while all existing tokens stay fixed. Which keys change owner under our lookup rule?",
            o: ["Keys whose next token now belongs to the newcomer", "Keys whose previous owner has the largest key count", "Keys whose positions exceed the first existing token", "Keys whose hashes have a remainder of zero"],
            a: 0,
            why: "A new token takes the interval immediately before it, up to and including its own position. Where no new token takes precedence, the old lookup result remains the same." },
          { q: "The servers own similar numbers of keys, yet one server receives most requests. What should you check first?",
            o: ["Whether every server has the same smallest token", "Whether the ring contains enough unused positions", "Whether every key uses the same number of characters", "Whether a few keys account for most of that traffic"],
            a: 3,
            why: "Virtual nodes help distribute ownership. A frequently requested key can still concentrate work on one server. Measure requests and their cost per key before changing the number of tokens." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A shop wants to add a fifth basket server. Explain why modulo routing moves so many keys, how a hash ring limits movement, and what virtual nodes improve. Describe how PostgreSQL hash partitions differ from the ring and how you would recognise a hot key after the change." },
    ] },
  { id: "m59",
    n: "59",
    phase: 12,
    title: "Change data capture",
    mins: 35,
    sub: "Build a change log, replay it into a second table and learn how a consumer recovers after an interruption.",
    learn: ["Change data capture and logical decoding", "Before and after images", "What timestamp polling misses", "Replay in commit order", "Saving the last applied position", "Handling duplicate changes", "Replication slots and WAL retention"],
    setup: `CREATE TABLE IF NOT EXISTS m59_products (id int PRIMARY KEY, name text NOT NULL, price int NOT NULL, updated_at timestamp NOT NULL);
CREATE TABLE IF NOT EXISTS m59_log (pos int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, operation text NOT NULL, before_row jsonb, after_row jsonb);
CREATE TABLE IF NOT EXISTS m59_polled (id int PRIMARY KEY, name text NOT NULL, price int NOT NULL);
CREATE TABLE IF NOT EXISTS m59_copy (id int PRIMARY KEY, name text NOT NULL, price int NOT NULL);
CREATE TABLE IF NOT EXISTS m59_progress (consumer text PRIMARY KEY, last_pos int NOT NULL);
CREATE TABLE IF NOT EXISTS m59_attempts (attempt int PRIMARY KEY, applied int NOT NULL);
TRUNCATE m59_products, m59_log, m59_polled, m59_copy, m59_progress, m59_attempts RESTART IDENTITY;
INSERT INTO m59_progress VALUES ('catalogue', 0);`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Shop database</b><span>Insert, change or remove a product</span></div><div class='arrow'>↓</div><div><b>Change log</b><span>Position, operation, old row, new row</span></div><div class='arrow'>↓</div><div class='hi'><b>Catalogue database</b><span>Apply changes and save progress together</span></div></div>" },
        text: "<p>A shop removes a discontinued product. Its search catalogue still offers it for sale because the catalogue only checks for recently updated rows. How can it learn that a row disappeared, even after being offline? Module 39 introduced change data capture. Here we build and test the part that keeps a copy correct.</p><dl class='topics'><div><dt>Change data capture</dt><dd>Change data capture, or CDC, records changes so another system can apply them. The program reading those changes is the consumer.</dd></div><div><dt>Logical decoding</dt><dd>PostgreSQL can turn its write-ahead log, or WAL, into a stream of row changes. We use a trigger and a table to model that stream in one session.</dd></div><div><dt>Before and after images</dt><dd>An image is a row as it existed at a particular point. An update can have both images, while a delete has only the old one.</dd></div><div><dt>Timestamp polling</dt><dd>Polling means asking repeatedly for rows changed since the previous check. A deleted row has disappeared from the table being checked.</dd></div><div><dt>Ordered replay</dt><dd>Replay means applying recorded changes to a copy. Preserve the order of committed transactions and the changes within each transaction.</dd></div><div><dt>Saved position</dt><dd>The consumer records how far it has successfully applied the stream. Saving this position alongside the copy makes recovery possible.</dd></div><div><dt>Duplicate delivery</dt><dd>A change can arrive again after a crash. An idempotent consumer produces the same result when it handles a repeated delivery.</dd></div><div><dt>Replication slots</dt><dd>A slot remembers a consumer's place in the stream and can keep old WAL available. An abandoned slot can consume the server's remaining disk space.</dd></div></dl><p class='small'>Sources: <a href='https://www.postgresql.org/docs/18/plpgsql-trigger.html' target='_blank' rel='noopener'>postgresql.org / plpgsql-trigger</a>, <a href='https://www.postgresql.org/docs/18/logicaldecoding.html' target='_blank' rel='noopener'>postgresql.org / logicaldecoding</a>, <a href='https://www.postgresql.org/docs/18/logicaldecoding-explanation.html' target='_blank' rel='noopener'>postgresql.org / logicaldecoding-explanation</a>, <a href='https://www.postgresql.org/docs/18/logicaldecoding-output-plugin.html' target='_blank' rel='noopener'>postgresql.org / logicaldecoding-output-plugin</a>, <a href='https://www.postgresql.org/docs/18/sql-altertable.html' target='_blank' rel='noopener'>postgresql.org / sql-altertable</a>, <a href='https://www.postgresql.org/docs/18/functions-sequence.html' target='_blank' rel='noopener'>postgresql.org / functions-sequence</a>, <a href='https://www.postgresql.org/docs/18/datatype-pg-lsn.html' target='_blank' rel='noopener'>postgresql.org / datatype-pg-lsn</a>, <a href='https://www.postgresql.org/docs/18/view-pg-replication-slots.html' target='_blank' rel='noopener'>postgresql.org / view-pg-replication-slots</a>, <a href='https://www.postgresql.org/docs/18/runtime-config-replication.html' target='_blank' rel='noopener'>postgresql.org / runtime-config-replication</a></p>" },
      { kind: "try",
        title: "Capture what changed, including the old row",
        short: "Row images",
        scene: { type: "data",
          items: [
            { sql: "SELECT id, name, price FROM m59_products ORDER BY id LIMIT 12",
              title: "Products currently for sale" },
            { sql: "SELECT pos, operation, before_row ->> 'price' AS old_price, after_row ->> 'price' AS new_price FROM m59_log ORDER BY pos LIMIT 12",
              title: "Changes recorded so far" },
          ],
          caption: "The product table shows the present. The log also remembers earlier versions and removed products." },
        text: "<p>Module 38 showed how triggers work. Here an AFTER trigger records each change in the same transaction as the product. PostgreSQL supplies the previous row as <code>OLD</code> and its replacement as <code>NEW</code>. We store each available image as JSONB. This is a model of a change stream. Real logical decoding reads WAL and needs no trigger on each source table.</p>",
        sql: `TRUNCATE m59_products, m59_log, m59_polled, m59_copy, m59_attempts RESTART IDENTITY;
UPDATE m59_progress SET last_pos = 0 WHERE consumer = 'catalogue';
CREATE OR REPLACE FUNCTION m59_capture() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO m59_log (operation, before_row, after_row)
  VALUES (TG_OP,
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS m59_capture_row ON m59_products;
CREATE TRIGGER m59_capture_row AFTER INSERT OR UPDATE OR DELETE ON m59_products
FOR EACH ROW EXECUTE FUNCTION m59_capture();
BEGIN;
INSERT INTO m59_products VALUES (1, 'Lamp', 30, '2026-12-01 09:00');
INSERT INTO m59_products VALUES (2, 'Clock', 20, '2026-12-01 09:00');
COMMIT;
INSERT INTO m59_polled SELECT id, name, price FROM m59_products;
BEGIN;
UPDATE m59_products SET price = 28, updated_at = '2026-12-01 10:00' WHERE id = 1;
COMMIT;
BEGIN;
UPDATE m59_products SET price = 25, updated_at = '2026-12-01 11:00' WHERE id = 1;
DELETE FROM m59_products WHERE id = 2;
COMMIT;
SELECT pos, operation,
       COALESCE(after_row ->> 'name', before_row ->> 'name') AS product,
       (before_row ->> 'price')::int AS old_price,
       (after_row ->> 'price')::int AS new_price
FROM m59_log ORDER BY pos;`,
        insight: "The lamp has two recorded price changes. The clock's delete retains its old row. Real logical decoding depends on replica identity, the choice of old values PostgreSQL records. The usual primary key setting identifies a deleted row. REPLICA IDENTITY FULL records all old columns when the consumer needs them." },
      { kind: "try",
        title: "Find the product that timestamp polling leaves behind",
        short: "Missed deletes",
        scene: { type: "data",
          items: [
            { sql: "SELECT id, name, price FROM m59_polled ORDER BY id LIMIT 12",
              title: "Catalogue maintained by polling" },
            { sql: "SELECT id, name, price FROM m59_products ORDER BY id LIMIT 12",
              title: "Current shop inventory" },
          ],
          caption: "Compare the catalogue maintained by polling with the current shop inventory." },
        text: "<p>The polling catalogue started with both products. Its last successful check was at 09:00. Ask the source for rows with a newer <code>updated_at</code> value and insert or replace those rows in the catalogue. Then join the catalogue back to the source to expose any mistakes. This extra comparison is a way to check the poll rather than part of the poll itself.</p>",
        sql: `TRUNCATE m59_polled;
INSERT INTO m59_polled (id, name, price)
SELECT (after_row ->> 'id')::int, after_row ->> 'name',
       (after_row ->> 'price')::int
FROM m59_log WHERE operation = 'INSERT';
INSERT INTO m59_polled (id, name, price)
SELECT id, name, price FROM m59_products
WHERE updated_at > TIMESTAMP '2026-12-01 09:00'
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, price = EXCLUDED.price;
SELECT p.name, p.price AS catalogue_price, s.price AS shop_price,
       CASE WHEN s.id IS NULL THEN 'deleted at source'
            WHEN p.price IS DISTINCT FROM s.price THEN 'wrong price'
            ELSE 'matches' END AS comparison
FROM m59_polled p LEFT JOIN m59_products s ON s.id = p.id
ORDER BY p.id;`,
        insight: "The lamp reaches 25, skipping its intermediate price of 28. The clock remains in the catalogue because there is no source row left to return. Polling can suit a small catalogue if deletions are recorded explicitly and only the latest state matters. Avoid it when every transition matters." },
      { kind: "try",
        title: "Replay a complete transaction and remember its position",
        short: "Ordered replay",
        scene: { type: "data",
          items: [
            { sql: "SELECT id, name, price FROM m59_copy ORDER BY id LIMIT 12",
              title: "Catalogue built by replay" },
            { sql: "SELECT consumer, last_pos FROM m59_progress ORDER BY consumer LIMIT 12",
              title: "Last change applied successfully" },
          ],
          caption: "The first source transaction ends at position 2. Both products belong in the copy at that point." },
        text: "<p>Build a consumer that reads changes in position order. It locks its progress row, applies each change and saves the last position in the same transaction. The product identifier stays fixed in this example. Our first run stops at the end of the first source transaction. A real consumer should use the transaction boundaries supplied by its decoding stream.</p>",
        sql: `CREATE OR REPLACE FUNCTION m59_apply(through_pos int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  saved_pos int;
  change_row record;
  applied_count int := 0;
BEGIN
  SELECT last_pos INTO STRICT saved_pos FROM m59_progress
  WHERE consumer = 'catalogue' FOR UPDATE;
  FOR change_row IN
    SELECT pos, operation, before_row, after_row FROM m59_log
    WHERE pos > saved_pos AND pos <= through_pos
    ORDER BY pos
  LOOP
    IF change_row.operation = 'DELETE' THEN
      DELETE FROM m59_copy
      WHERE id = (change_row.before_row ->> 'id')::int;
    ELSE
      INSERT INTO m59_copy (id, name, price)
      VALUES ((change_row.after_row ->> 'id')::int,
              change_row.after_row ->> 'name',
              (change_row.after_row ->> 'price')::int)
      ON CONFLICT (id) DO UPDATE
      SET name = EXCLUDED.name, price = EXCLUDED.price;
    END IF;
    saved_pos := change_row.pos;
    applied_count := applied_count + 1;
  END LOOP;
  UPDATE m59_progress SET last_pos = saved_pos
  WHERE consumer = 'catalogue';
  RETURN applied_count;
END;
$$;
TRUNCATE m59_copy, m59_attempts;
UPDATE m59_progress SET last_pos = 0 WHERE consumer = 'catalogue';
BEGIN;
INSERT INTO m59_attempts VALUES (1, m59_apply(2));
COMMIT;
SELECT c.id, c.name, c.price, p.last_pos AS applied_through
FROM m59_copy c CROSS JOIN m59_progress p
WHERE p.consumer = 'catalogue' ORDER BY c.id;`,
        insight: "Both products appear with their original prices and progress reaches 2. This model has one writer. With concurrent writers, an identity value can be allocated before another transaction commits first. Using the largest visible identity as a production cursor could skip a late commit. Logical decoding provides commit order." },
      { kind: "try",
        title: "Resume after a stop and replay the same delivery twice",
        short: "Safe retries",
        scene: { type: "data",
          items: [
            { sql: "SELECT id, name, price FROM m59_copy ORDER BY id LIMIT 12",
              title: "Copy after the last successful transaction" },
            { sql: "SELECT attempt, applied FROM m59_attempts ORDER BY attempt LIMIT 12",
              title: "Changes applied on each attempt" },
          ],
          caption: "A repeated delivery includes the old insert for the clock. Check whether it can bring the clock back." },
        text: "<p>Imagine the consumer stopped after saving position 2. Resume through position 5, then offer the same range again. Finally offer the original batch to model a late duplicate. The function ignores positions already applied. We record the number of changes each call actually processes and compare the finished copy against the source in both directions.</p>",
        sql: `DELETE FROM m59_attempts WHERE attempt > 1;
BEGIN;
INSERT INTO m59_attempts VALUES (2, m59_apply(5));
COMMIT;
BEGIN;
INSERT INTO m59_attempts VALUES (3, m59_apply(5));
COMMIT;
BEGIN;
INSERT INTO m59_attempts VALUES (4, m59_apply(2));
COMMIT;
WITH differences AS (
  (SELECT id, name, price FROM m59_products
   EXCEPT SELECT id, name, price FROM m59_copy)
  UNION ALL
  (SELECT id, name, price FROM m59_copy
   EXCEPT SELECT id, name, price FROM m59_products)
)
SELECT a.attempt,
       CASE a.attempt WHEN 2 THEN 'resume' WHEN 3 THEN 'repeat' ELSE 'old batch' END AS delivery,
       a.applied, p.last_pos AS final_position,
       (SELECT count(*)::int FROM differences) AS final_differences
FROM m59_attempts a CROSS JOIN m59_progress p
WHERE a.attempt > 1 AND p.consumer = 'catalogue'
ORDER BY a.attempt;`,
        insight: "On the first resume, three changes remain. Both duplicate deliveries apply zero changes, and the clock stays deleted. Running the whole step again also applies zero changes. An upsert alone could restore an old price or recreate a deleted row. The saved position protects against those older deliveries." },
      { kind: "try",
        title: "Find which consumer is holding back WAL removal",
        short: "Slot retention",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Oldest WAL still needed</b><span>restart_lsn</span></div><div class='arrow'>↓</div><div><b>Receipt confirmed by consumer</b><span>confirmed_flush_lsn</span></div><div class='arrow'>↓</div><div class='hi'><b>Current WAL position</b><span>New changes continue to arrive</span></div></div>" },
        text: "<p>Module 44 introduced replication slots. A log sequence number, or LSN, identifies a position in WAL. A logical slot tracks confirmed receipt in <code>confirmed_flush_lsn</code>. Its <code>restart_lsn</code> identifies the oldest WAL it may still need. These positions can differ. Model some slots with PostgreSQL's <code>pg_lsn</code> type and find which one needs the earliest WAL, even while disconnected.</p>",
        sql: `WITH slots(slot_name, active, restart_lsn, confirmed_flush_lsn) AS (
  VALUES ('catalogue', true, '0/7000'::pg_lsn, '0/9000'::pg_lsn),
         ('reports', false, '0/2000'::pg_lsn, '0/6000'::pg_lsn),
         ('archive', true, '0/5000'::pg_lsn, '0/8000'::pg_lsn)
), head AS (
  SELECT '0/A000'::pg_lsn AS current_lsn
)
SELECT slot_name, active, restart_lsn::text AS oldest_needed,
       confirmed_flush_lsn::text AS confirmed,
       current_lsn::text AS current_position,
       CASE WHEN restart_lsn = (SELECT restart_lsn FROM slots ORDER BY restart_lsn LIMIT 1)
            THEN 'earliest requirement' ELSE 'later requirement' END AS retention
FROM slots CROSS JOIN head ORDER BY restart_lsn;`,
        insight: "The inactive reports slot needs the earliest WAL. Monitor pg_replication_slots, available disk space and consumer progress. By default, slot retention has no size limit. A finite max_slot_wal_keep_size can allow required WAL to disappear at a checkpoint. A lost slot may require a fresh consistent copy and a new stream." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "A product is physically deleted between two timestamp polls. How can the catalogue learn which product disappeared without comparing every row?",
            o: ["Include the primary key in the timestamp index", "Read a change stream containing delete records", "Sort each poll by timestamp and primary key", "Repeat the poll from an earlier timestamp"],
            a: 1,
            why: "A delete record carries the old row's identity. An index, a different sort order or an overlapping poll still searches a table from which the product has disappeared." },
          { q: "A consumer applies a batch and crashes before telling the source it succeeded. Which design lets it safely receive the same batch again?",
            o: ["Save the position before changing any target rows", "Save the position whenever a message arrives", "Save the position with the target changes and skip repeats", "Save the position separately after acknowledging receipt"],
            a: 2,
            why: "Committing the target changes and progress together prevents a gap between them. Earlier progress could cause lost work. A separate later update can leave completed work looking unfinished. Acknowledge the source after the target commit." },
          { q: "An inactive logical slot has the earliest restart_lsn on a busy server. What should the operator investigate first?",
            o: ["Whether the consumer is abandoned and WAL is accumulating", "Whether the consumer needs a larger application connection pool", "Whether the source should remove its primary key index", "Whether the consumer should retrieve rows in larger sort groups"],
            a: 0,
            why: "A slot can retain WAL after its consumer disconnects. Check storage, slot status and the consumer's recovery plan. Confirm that the stream is no longer needed before removing its slot, since doing so can remove the ability to resume." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A catalogue still lists deleted products and sometimes restores old prices after a restart. Explain how you would replace timestamp polling with a change stream. Describe the row information you need, how you preserve commit order, when you save and acknowledge progress, and what you monitor if the consumer stops. Explain why the trigger's identity column is only a model of a production stream position." },
    ] },
  { id: "m60",
    n: "60",
    phase: 12,
    title: "The outbox pattern in production",
    mins: 40,
    sub: "Follow an order event from its database transaction through publication, duplicate delivery, ordered processing and safe clean-up.",
    learn: ["Failure between independent writes", "Atomic order and event creation", "Batch publication with SKIP LOCKED", "Recovery after publication", "An inbox for duplicate deliveries", "Ordering events per aggregate", "Bounded outbox clean-up"],
    setup: `CREATE TABLE IF NOT EXISTS m60_orders (id int PRIMARY KEY, status text NOT NULL, version int NOT NULL);
CREATE TABLE IF NOT EXISTS m60_outbox (event_id int PRIMARY KEY, order_id int NOT NULL, version int NOT NULL, event_type text NOT NULL, sent_at timestamp, UNIQUE (order_id, version));
CREATE TABLE IF NOT EXISTS m60_broker (attempt int NOT NULL, event_id int NOT NULL, order_id int NOT NULL, version int NOT NULL, event_type text NOT NULL, PRIMARY KEY (attempt, event_id));
CREATE TABLE IF NOT EXISTS m60_inbox (consumer text NOT NULL, event_id int NOT NULL, order_id int NOT NULL, PRIMARY KEY (consumer, event_id));
CREATE TABLE IF NOT EXISTS m60_packing (order_id int PRIMARY KEY, slips int NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS m60_pending_order ON m60_outbox (order_id, version) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS m60_sent_time ON m60_outbox (sent_at, event_id) WHERE sent_at IS NOT NULL;
TRUNCATE m60_orders, m60_outbox, m60_broker, m60_inbox, m60_packing;`,
    steps: [
      { kind: "topics",
        title: "Everything in this module",
        short: "Topic map",
        scene: { type: "html",
          html: "<div class='stack'><div><b>Order transaction</b><span>Save the order and its event together</span></div><div class='arrow'>↓</div><div><b>Outbox and relay</b><span>Choose eligible events and publish a batch</span></div><div class='arrow'>↓</div><div><b>Message broker</b><span>Accept a message and deliver it to consumers</span></div><div class='arrow'>↓</div><div class='hi'><b>Consumer transaction</b><span>Record receipt and apply the effect together</span></div></div>" },
        text: "<p>A customer places an order. The shop confirms it, yet the warehouse never receives the packing request. On another attempt the warehouse receives the request twice. Module 30 showed the basic outbox. Here we follow the failure points on both sides of delivery.</p><dl class='topics'><div><dt>Dual write</dt><dd>A dual write saves related information in separate systems. A failure between the writes can leave them disagreeing.</dd></div><div><dt>Transactional outbox</dt><dd>An event describes something that happened. Save the event in an outbox table in the same transaction as the business change.</dd></div><div><dt>Relay and broker</dt><dd>A relay reads committed outbox rows and sends them to a message broker. The broker is the service that accepts messages and delivers them to consumers.</dd></div><div><dt>Batch publication</dt><dd>A batch is a limited group of events. Row locks let several relays divide the work while avoiding rows already being processed.</dd></div><div><dt>At least once delivery</dt><dd>Retrying an uncertain publication can send an event again. Give each event a stable identifier that survives every attempt.</dd></div><div><dt>Consumer inbox</dt><dd>An inbox records the event identifiers a consumer has processed. Commit this record and the local business effect together.</dd></div><div><dt>Order per aggregate</dt><dd>An aggregate is a business unit whose changes belong together, such as an order. Its version tells us which event must come next.</dd></div><div><dt>Clean-up</dt><dd>Remove old published events in small batches after the required retention period. Keep enough inbox history to recognise possible redeliveries.</dd></div></dl><p class='small'>Sources: <a href='https://microservices.io/patterns/data/transactional-outbox.html' target='_blank' rel='noopener'>microservices.io / transactional-outbox</a>, <a href='https://microservices.io/patterns/communication-style/idempotent-consumer.html' target='_blank' rel='noopener'>microservices.io / idempotent-consumer</a>, <a href='https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html' target='_blank' rel='noopener'>docs.aws.amazon.com / transactional-outbox</a>, <a href='https://www.postgresql.org/docs/18/sql-select.html' target='_blank' rel='noopener'>postgresql.org / sql-select</a>, <a href='https://www.postgresql.org/docs/18/sql-insert.html' target='_blank' rel='noopener'>postgresql.org / sql-insert</a>, <a href='https://www.postgresql.org/docs/18/queries-with.html' target='_blank' rel='noopener'>postgresql.org / queries-with</a>, <a href='https://www.postgresql.org/docs/18/sql-delete.html' target='_blank' rel='noopener'>postgresql.org / sql-delete</a></p>" },
      { kind: "try",
        title: "Leave a confirmed order without a packing request",
        short: "Dual write",
        scene: { type: "data",
          items: [
            { sql: "SELECT id, status, version FROM m60_orders ORDER BY id LIMIT 12",
              title: "Orders saved by the shop" },
            { sql: "SELECT event_id, order_id, event_type FROM m60_broker ORDER BY attempt, event_id LIMIT 12",
              title: "Messages accepted by the model broker" },
          ],
          caption: "One committed write survives the failure of the next independent write." },
        text: "<p>First save an order and commit it. Then try to send its event in a separate block. Roll back that block to model a failed publication. The broker here is another table because we have one connection. In production it would be a separate service, and the database could not undo an earlier commit when that service failed.</p>",
        sql: `TRUNCATE m60_orders, m60_outbox, m60_broker, m60_inbox, m60_packing;
BEGIN;
INSERT INTO m60_orders VALUES (41, 'placed', 1);
COMMIT;
BEGIN;
INSERT INTO m60_broker VALUES (1, 101, 41, 1, 'order.placed');
ROLLBACK;
SELECT o.id AS order_id, o.status,
       count(b.event_id)::int AS messages_accepted,
       CASE WHEN count(b.event_id) = 0 THEN 'warehouse unaware'
            ELSE 'message available' END AS outcome
FROM m60_orders o LEFT JOIN m60_broker b ON b.order_id = o.id
GROUP BY o.id, o.status ORDER BY o.id;`,
        insight: "Order 41 exists and the broker has no message. Reversing the writes creates another risk. The warehouse could receive an event for an order that later rolls back. If all the required effects fit in one database transaction, use that simpler option and avoid the extra delivery machinery." },
      { kind: "try",
        title: "Write the order and its event together",
        short: "Atomic outbox",
        scene: { type: "data",
          items: [
            { sql: "SELECT id, status, version FROM m60_orders ORDER BY id LIMIT 12",
              title: "Latest state of each order" },
            { sql: "SELECT event_id, order_id, version, event_type FROM m60_outbox ORDER BY order_id, version LIMIT 12",
              title: "Events waiting for publication" },
          ],
          caption: "An order holds its current state. Its outbox can contain several earlier transitions." },
        text: "<p>Restart the example with an outbox. Use <code>RETURNING</code> to create events from the orders actually inserted or changed. The payment update increments the order's version while holding its row lock. Each event gets a permanent identifier and the resulting order version. We use fixed identifiers for this exercise. In production, allocate a fresh identifier for each new event and preserve it during retries.</p>",
        sql: `TRUNCATE m60_orders, m60_outbox, m60_broker, m60_inbox, m60_packing;
BEGIN;
WITH placed AS (
  INSERT INTO m60_orders VALUES (41, 'placed', 1), (42, 'placed', 1)
  RETURNING id, version
)
INSERT INTO m60_outbox (event_id, order_id, version, event_type)
SELECT CASE id WHEN 41 THEN 101 ELSE 102 END, id, version, 'order.placed'
FROM placed;
COMMIT;
BEGIN;
WITH paid AS (
  UPDATE m60_orders SET status = 'paid', version = version + 1
  WHERE id = 41 AND status = 'placed'
  RETURNING id, version
)
INSERT INTO m60_outbox (event_id, order_id, version, event_type)
SELECT 103, id, version, 'order.paid' FROM paid;
COMMIT;
SELECT o.id AS order_id, o.status AS current_status,
       e.event_id, e.version AS event_version, e.event_type,
       e.sent_at IS NULL AS waiting
FROM m60_orders o JOIN m60_outbox e ON e.order_id = o.id
ORDER BY o.id, e.version;`,
        insight: "Order 41 is already paid, yet its placement and payment are both waiting for publication. Each transaction committed its business change and corresponding event together. The unique order and version pair prevents two events claiming the same position in this design, which emits one event per version." },
      { kind: "try",
        title: "Publish a batch, crash and send it again",
        short: "Relay crash",
        scene: { type: "data",
          items: [
            { sql: "SELECT event_id, order_id, version, sent_at IS NOT NULL AS marked_sent FROM m60_outbox ORDER BY order_id, version LIMIT 12",
              title: "Outbox publication state" },
            { sql: "SELECT attempt, event_id, order_id, event_type FROM m60_broker ORDER BY attempt, event_id LIMIT 12",
              title: "Messages accepted on each attempt" },
          ],
          caption: "Follow the event identifiers across attempts. A later version waits behind an earlier unpublished event for the same order." },
        text: "<p>The relay selects the earliest unsent version of each order. <code>FOR UPDATE SKIP LOCKED</code> lets another relay pass locked rows. We model a crash by committing the broker's first batch without marking the outbox. The retry repeats the selection and records successful publication. In a real relay, avoid holding database locks or an open transaction during a network call to the broker, because a slow or stalled broker ties up connections, keeps row locks and delays VACUUM. Instead, claim a small batch with a short expiry time in one quick transaction (so another relay can reclaim it if the worker stalls), publish outside the transaction and mark the rows sent in a second quick transaction, or stream the outbox with log-based change data capture.</p>",
        sql: `TRUNCATE m60_broker, m60_inbox, m60_packing;
UPDATE m60_outbox SET sent_at = NULL;
CREATE OR REPLACE VIEW m60_ready AS
SELECT e.event_id, e.order_id, e.version, e.event_type
FROM m60_outbox e
WHERE e.sent_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM m60_outbox earlier
    WHERE earlier.order_id = e.order_id
      AND earlier.version < e.version
      AND earlier.sent_at IS NULL
  );
BEGIN;
WITH batch AS (
  SELECT e.event_id, e.order_id, e.version, e.event_type
  FROM m60_outbox e
  WHERE e.sent_at IS NULL
    AND e.event_id IN (SELECT event_id FROM m60_ready)
  ORDER BY e.event_id LIMIT 2 FOR UPDATE OF e SKIP LOCKED
)
INSERT INTO m60_broker (attempt, event_id, order_id, version, event_type)
SELECT 1, event_id, order_id, version, event_type FROM batch;
COMMIT;
-- The model broker accepted the batch. The relay stopped before marking it sent.
BEGIN;
WITH batch AS (
  SELECT e.event_id, e.order_id, e.version, e.event_type
  FROM m60_outbox e
  WHERE e.sent_at IS NULL
    AND e.event_id IN (SELECT event_id FROM m60_ready)
  ORDER BY e.event_id LIMIT 2 FOR UPDATE OF e SKIP LOCKED
), accepted AS (
  INSERT INTO m60_broker (attempt, event_id, order_id, version, event_type)
  SELECT 2, event_id, order_id, version, event_type FROM batch
  RETURNING event_id
)
UPDATE m60_outbox e SET sent_at = TIMESTAMP '2026-12-02 12:00'
FROM accepted a WHERE e.event_id = a.event_id;
COMMIT;
SELECT e.event_id, e.order_id, e.version,
       count(b.event_id)::int AS broker_acceptances,
       CASE WHEN e.sent_at IS NOT NULL THEN 'marked sent'
            WHEN e.event_id IN (SELECT event_id FROM m60_ready) THEN 'ready next'
            ELSE 'waiting' END AS relay_state
FROM m60_outbox e LEFT JOIN m60_broker b ON b.event_id = e.event_id
GROUP BY e.event_id, e.order_id, e.version, e.sent_at
ORDER BY e.event_id;`,
        insight: "Events 101 and 102 each reached the broker twice. Event 103 is ready next. SKIP LOCKED alone could let a payment overtake a locked placement. The earlier-version check prevents that here. For delivery order beyond the relay, route each order's events through the same ordered broker channel and check versions at the consumer." },
      { kind: "try",
        title: "Make a duplicate delivery produce one packing slip",
        short: "Consumer inbox",
        scene: { type: "data",
          items: [
            { sql: "SELECT attempt, event_id, order_id FROM m60_broker ORDER BY attempt, event_id LIMIT 12",
              title: "Deliveries available to the warehouse" },
            { sql: "SELECT consumer, event_id, order_id FROM m60_inbox ORDER BY event_id LIMIT 12",
              title: "Events the warehouse has processed" },
            { sql: "SELECT order_id, slips FROM m60_packing ORDER BY order_id LIMIT 12",
              title: "Packing slips requested" },
          ],
          caption: "Each accepted inbox record authorises one local effect. A duplicate cannot authorise another." },
        text: "<p>The warehouse increments a packing slip count for each placement event. Doing that twice would produce duplicate work. Insert the event identifier into an inbox first. Its primary key includes the consumer name so different consumers can process the same event independently. Only newly inserted inbox rows reach the packing update through <code>RETURNING</code>. Both writes commit in the same transaction.</p>",
        sql: `INSERT INTO m60_packing (order_id, slips)
SELECT id, 0 FROM m60_orders ON CONFLICT (order_id) DO NOTHING;
BEGIN;
WITH first_receipts AS (
  INSERT INTO m60_inbox (consumer, event_id, order_id)
  SELECT 'warehouse', event_id, order_id FROM m60_broker
  WHERE event_type = 'order.placed'
  ORDER BY attempt, event_id
  ON CONFLICT (consumer, event_id) DO NOTHING
  RETURNING order_id
), requests AS (
  SELECT order_id, count(*)::int AS new_slips
  FROM first_receipts GROUP BY order_id
)
UPDATE m60_packing p SET slips = p.slips + r.new_slips
FROM requests r WHERE p.order_id = r.order_id;
COMMIT;
SELECT p.order_id,
       (SELECT count(*)::int FROM m60_broker b
        WHERE b.order_id = p.order_id AND b.event_type = 'order.placed') AS deliveries,
       (SELECT count(*)::int FROM m60_inbox i
        WHERE i.order_id = p.order_id AND i.consumer = 'warehouse') AS inbox_records,
       p.slips AS packing_slips
FROM m60_packing p ORDER BY p.order_id;`,
        insight: "Each order has two deliveries, one inbox record and one packing slip. Run the step again and the counts stay unchanged. Acknowledge delivery after the consumer transaction commits. If the effect is an external call, such as sending a parcel request, the local inbox alone cannot make that call atomic." },
      { kind: "try",
        title: "Remove old sent events without losing pending work",
        short: "Safe clean-up",
        scene: { type: "data",
          items: [
            { sql: "SELECT event_id, order_id, version, sent_at FROM m60_outbox ORDER BY event_id LIMIT 12",
              title: "Outbox rows still retained" },
            { sql: "SELECT event_id, order_id, event_type FROM m60_ready ORDER BY event_id LIMIT 12",
              title: "Events eligible for the next relay batch" },
          ],
          caption: "Run the clean-up again to remove another eligible row. The pending payment remains available." },
        text: "<p>Old published events accumulate even when the relay keeps up. Choose a retention cut-off and delete a limited batch of confirmed events, starting with the oldest. PostgreSQL lets us select candidate keys with a limit and then delete by those keys. We deliberately remove one row per run so you can watch the backlog shrink. The dates are fixed for this exercise.</p>",
        sql: `BEGIN;
WITH expired AS (
  SELECT event_id FROM m60_outbox
  WHERE sent_at IS NOT NULL
    AND sent_at < TIMESTAMP '2026-12-15 00:00'
  ORDER BY sent_at, event_id
  LIMIT 1 FOR UPDATE SKIP LOCKED
)
DELETE FROM m60_outbox e USING expired x
WHERE e.event_id = x.event_id;
COMMIT;
SELECT count(*) FILTER (WHERE sent_at < TIMESTAMP '2026-12-15 00:00')::int AS old_sent_remaining,
       count(*) FILTER (WHERE sent_at IS NULL)::int AS pending_events,
       (SELECT count(*)::int FROM m60_ready) AS ready_to_publish,
       (SELECT count(*)::int FROM m60_inbox) AS inbox_records_kept
FROM m60_outbox;`,
        insight: "Each run removes at most one old sent event. The pending payment survives, and its earlier placement no longer blocks publication. Keep inbox records for the full period in which duplicates can return. For a partitioned outbox, remove a whole partition only after every event in it is safely published and past retention." },
      { kind: "check",
        title: "Check yourself",
        short: "Check",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Answer each question in the panel. Each answer explains itself, right or wrong.</p></div>" },
        qs: [
          { q: "The broker accepts an event and the relay crashes before committing its sent mark. What should happen after restart?",
            o: ["Generate a new event identifier and send the event again", "Assume the first send succeeded and remove the pending row", "Retry the same identifier and let the consumer recognise it", "Skip the pending event and publish the next order version"],
            a: 2,
            why: "The relay cannot reliably infer the broker's outcome from an unmarked row. Retrying with the original identifier allows an inbox to recognise the duplicate. A new identifier defeats that protection, while skipping the event risks losing it." },
          { q: "A relay locks version 1 of an order. Another relay uses SKIP LOCKED and finds version 2. How should it preserve publication order?",
            o: ["Exclude every event with an earlier unsent version for its order", "Sort all pending events by their global event identifier alone", "Allow the later version through if the earlier row is locked", "Increase the batch size so both versions usually travel together"],
            a: 0,
            why: "A locked earlier event is still unsent. The eligibility check must exclude later versions of that order before the relay selects its batch. A global sort or a larger batch cannot prevent workers from progressing at different speeds." },
          { q: "A consumer has committed its inbox record and packing update. When is it safe to remove that inbox record?",
            o: ["As soon as the relay marks the source event as sent", "As soon as the warehouse commits its packing update", "As soon as the next version of the order is published", "Once the agreed redelivery and replay period has passed"],
            a: 3,
            why: "A broker or an operator may replay an old message after the source outbox is cleaned. Removing the inbox record too early makes that message look new. If replay has no defined limit, retain durable duplicate protection or design an effect that remains safe indefinitely." },
        ] },
      { kind: "teach",
        title: "Teach it back",
        short: "Teach",
        scene: { type: "html",
          html: "<div class='htmlsc'><p>Write your explanation in the panel. A good one would let a colleague who has never seen this module explain it to someone else.</p></div>" },
        prompt: "A shop needs to send order placements and payments to a warehouse. Explain why independent writes can lose an event, how you would commit the order and event together, and how several relays could publish batches without overtaking an earlier order version. Walk through a crash after broker acceptance, show how an inbox protects the packing update, and describe separate clean-up rules for the outbox and inbox." },
    ] },
];
