---------------------------- MODULE RequestGate ----------------------------
(***************************************************************************)
(* techwriter-bot request gate: TW-SEC-01 (Turnstile fail-closed),         *)
(* TW-SEC-02 (CSRF), TW-SEC-03 (/api/health deep check needs a secret),    *)
(* TW-SEC-04 (fixed-window quota).                                         *)
(*                                                                         *)
(* One `Arrive` step is one /api/chat request run through the gate in the  *)
(* order CSRF -> Turnstile -> quota -> provider. Cloudflare's verifier is  *)
(* non-deterministic (a good token may still fail: network error, timeout, *)
(* non-2xx), which is the fail-closed fault model. Configuration (secret   *)
(* set or not, token required or not, health secrets) is chosen            *)
(* non-deterministically in Init so every combination is explored.         *)
(*                                                                         *)
(* The invariants below are written as independent restatements of the     *)
(* intent, not as copies of the gate's own conditions.                     *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Limit,     \* requests allowed per window
          WindowMs,  \* window length in milliseconds
          MaxT,      \* model time horizon (ms)
          MaxReq,    \* bound on requests explored
          MaxTicks   \* bound on clock steps explored

Methods  == {"GET", "POST"}
Checks   == {"absent", "match", "mismatch"}   \* Origin / Referer comparison
Sites    == {"absent", "same-origin", "cross-site"}
Tokens   == {"none", "good", "bad"}
Outcomes == {"success", "failure", "not-attempted"}
Creds    == {"none", "wrong", "right"}
Status   == {"init", "csrf-denied", "turnstile-denied", "rate-limited",
             "served", "health-denied", "health-deep"}

VARIABLES secretOn,    \* TURNSTILE_SECRET configured
          required,    \* a token is mandatory when the secret is configured
          healthTok,   \* HEALTH_TOKEN configured
          statsPw,     \* STATS_PASSWORD configured
          now, count, resetAt,   \* clock and quota window
          reqs,        \* requests processed so far (bounds the state space)
          ticks,       \* clock steps taken so far (bounds the state space)
          last         \* record describing the most recent request

vars == <<secretOn, required, healthTok, statsPw, now, count, resetAt, reqs, ticks, last>>

\* Ceiling of ms/1000 with a floor of 1 (mirror of Retry-After).
RetryAfter(ms) == IF ms = 0 THEN 1 ELSE (ms + 999) \div 1000

CsrfOk(m, o, r, s) ==
    IF o = "absent" /\ r = "absent"
    THEN m = "GET" \/ s = "same-origin"
    ELSE o /= "mismatch" /\ r /= "mismatch"

TurnstileOk(t, out) ==
    IF ~secretOn THEN TRUE
    ELSE IF t = "none" THEN ~required
    ELSE out = "success"

TypeOK ==
    /\ secretOn \in BOOLEAN /\ required \in BOOLEAN
    /\ healthTok \in BOOLEAN /\ statsPw \in BOOLEAN
    /\ now \in 0..MaxT /\ count \in 0..Limit
    /\ resetAt \in 0..(MaxT + WindowMs)
    /\ reqs \in 0..MaxReq /\ ticks \in 0..MaxTicks
    /\ last.status \in Status

NoLast == [status |-> "init", method |-> "GET", origin |-> "absent",
           referer |-> "absent", site |-> "absent", token |-> "none",
           outcome |-> "not-attempted", cred |-> "none",
           retry |-> 0, windowBefore |-> 0]

Init ==
    /\ secretOn \in BOOLEAN /\ required \in BOOLEAN
    /\ healthTok \in BOOLEAN /\ statsPw \in BOOLEAN
    /\ now = 0 /\ count = 0 /\ resetAt = 0 /\ reqs = 0 /\ ticks = 0
    /\ last = NoLast

\* Fixed-window consume, mirror of `quota_step`.
Fresh == now >= resetAt
BaseCount == IF Fresh THEN 0 ELSE count
BaseReset == IF Fresh THEN now + WindowMs ELSE resetAt

Arrive(m, o, r, s, t, out) ==
    /\ reqs < MaxReq
    /\ reqs' = reqs + 1
    /\ UNCHANGED <<secretOn, required, healthTok, statsPw, now, ticks>>
    /\ LET rec == [last EXCEPT !.method = m, !.origin = o, !.referer = r,
                               !.site = s, !.token = t, !.outcome = out,
                               !.cred = "none", !.retry = 0,
                               !.windowBefore = IF Fresh THEN 0 ELSE count]
       IN
       IF ~CsrfOk(m, o, r, s) THEN
           /\ last' = [rec EXCEPT !.status = "csrf-denied"]
           /\ UNCHANGED <<count, resetAt>>
       ELSE IF ~TurnstileOk(t, out) THEN
           /\ last' = [rec EXCEPT !.status = "turnstile-denied"]
           /\ UNCHANGED <<count, resetAt>>
       ELSE IF BaseCount >= Limit THEN
           /\ count' = BaseCount /\ resetAt' = BaseReset
           /\ last' = [rec EXCEPT !.status = "rate-limited",
                                  !.retry = RetryAfter(BaseReset - now)]
       ELSE
           /\ count' = BaseCount + 1 /\ resetAt' = BaseReset
           /\ last' = [rec EXCEPT !.status = "served"]

\* The verifier outcome that is possible for a given token.
OutcomeFor(t) == IF t = "none" THEN {"not-attempted"}
                 ELSE IF t = "good" THEN {"success", "failure"}
                 ELSE {"failure"}

ArriveAny ==
    \E m \in Methods, o \in Checks, r \in Checks, s \in Sites, t \in Tokens :
        \E out \in OutcomeFor(t) : Arrive(m, o, r, s, t, out)

\* GET /api/health?deep=1 with a presented credential.
Health(c) ==
    /\ reqs < MaxReq
    /\ reqs' = reqs + 1
    /\ UNCHANGED <<secretOn, required, healthTok, statsPw, now, count, resetAt, ticks>>
    /\ last' = [NoLast EXCEPT
                  !.cred = c,
                  !.status = IF (healthTok \/ statsPw) /\ c = "right"
                             THEN "health-deep" ELSE "health-denied"]

HealthAny == \E c \in Creds : Health(c)

Tick ==
    /\ ticks < MaxTicks /\ ticks' = ticks + 1
    /\ \E d \in {1, 1000} : now + d <= MaxT /\ now' = now + d
    /\ UNCHANGED <<secretOn, required, healthTok, statsPw, count, resetAt, reqs, last>>

Finished == reqs = MaxReq /\ ticks = MaxTicks /\ UNCHANGED vars

Next == ArriveAny \/ HealthAny \/ Tick \/ Finished

Spec == Init /\ [][Next]_vars

(**************************** invariants ***********************************)

\* TW-SEC-01: with Turnstile on, nothing is served on a failed or skipped
\* verification; a token-less request is served only when tokens are optional.
FailClosed ==
    last.status = "served" /\ secretOn =>
        IF last.token = "none" THEN ~required ELSE last.outcome = "success"

\* TW-SEC-02: a served request never carried a mismatching Origin/Referer, and
\* a header-less state-changing request was served only when same-origin.
CsrfSafe ==
    last.status = "served" =>
        /\ last.origin /= "mismatch" /\ last.referer /= "mismatch"
        /\ (last.method = "POST" /\ last.origin = "absent"
              /\ last.referer = "absent") => last.site = "same-origin"

\* A request refused for CSRF is refused no matter what Turnstile said.
CsrfDominates ==
    (last.status \in {"turnstile-denied", "rate-limited", "served"}) =>
        CsrfOk(last.method, last.origin, last.referer, last.site)

\* TW-SEC-03: the deep health check ran only with a configured secret AND a
\* matching credential; no secret configured means it never runs.
HealthGate ==
    last.status = "health-deep" => (healthTok \/ statsPw) /\ last.cred = "right"

\* TW-SEC-04: the counter never passes the limit, the window never reaches
\* beyond one window past the present, and a 429 reports Retry-After >= 1 that
\* covers the real remaining wait.
QuotaBounded ==
    /\ count <= Limit
    /\ resetAt <= now + WindowMs
    /\ (count > 0 => resetAt > 0)

RateLimitSound ==
    last.status = "rate-limited" =>
        /\ last.retry >= 1
        /\ last.retry * 1000 >= resetAt - now
        /\ count = Limit

\* Serving consumed exactly one unit of a window that had room.
ServedHadRoom ==
    last.status = "served" => last.windowBefore < Limit /\ count = last.windowBefore + 1

=============================================================================
