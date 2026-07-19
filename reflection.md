# REFLECTION.md
Answer these questions. Two to four sentences per answer, in your own words, grounded in your experience on this assignment. We're not looking for textbook definitions — we want to see that you understood what you just did and why it mattered.

On building the apparatus:
1. Why do we create a harness? Why is it worth the time, instead of just asking AI to fix the bug directly?
    - I created a test harness to allow anyone the ability to reproduce the bug/issue on-demand without depending on "luck" or some other factors that are out of our control.  This allows us to reliably produce the bug, which in turn, will allow us to capture it in the trace file.


2. Why is isolation important? Why does the harness drive the failing code path under controlled conditions instead of running the full app and hoping the bug fires?
    - Isolation is important because it eliminates extra variables that could hide the root of a problem (ie. the race condition), or make it harder to find if the code is written incorrectly. The harness drives the failing code under controlled conditions to prove the race condition occurred.  Running the full app introduces more variables that could make the bug harder to reproduce and more challenging to debug.


3. How does modular design help in debugging? This bug had a clear seam between "save" and "publish." How would the debugging have been different if the same logic were buried in a 500-line monolithic handler with no clear boundaries?
    - A modular design helps in debugging by narrowing the troubleshooting area to a smaller place to debug.  The clear seam between `save` and `publish` make the bug easier to isolate.  I didn't have to inspect every line of code, just had to find the seam.  A 500-line monotlithic handler with no clear boundaries would've been really challenging because it would mix setup, validation, save/publish logic, timing, and logging all together.  It would have me start off looking for a needle in a haystack as opposed to a needle next to a bunch of pieces of hay.



On the review:

4. What kinds of problems with a fix can a code review catch that an automated test cannot? Be specific — name a category of issue.
    - A code review can catch maintainability and/or design-type of issues that automated tests can't catch.  A code review can catch code quality issues and/or solutions based on wrong assumptions. 



5. Quote from your review. Paste 1–3 lines from your actual review session — the most useful or interesting point your reviewer raised — and explain why testing alone wouldn't have surfaced it. If your reviewer's response was thin and didn't surface anything substantive, paste what they did say and describe what you'd hope a stronger review would catch on a fix like this.

    - The point raised below really resonated with me simply because it immediately clicked and made sense to me, without needing the AI to futher clarify so I can understand. Possible scale-related issues was not top-of-mind for this assignment, since we were focusing on race conditions, but when it pointed out that multiple queues could be a viable solution, my thought was, "duh!"  See below:
    
**Issue 2: Performance Bottleneck (Design Concern)**
Your fix serializes ALL operations through a single queue. Every user's request waits in the same line.

Why It Matters: For this assignment with one user, it's fine. In a real app with thousands of concurrent users, this would make the server extremely slow. Every publish waits for every save from every user, even if they're editing different documents.

Better Real-World Approach: Have a separate queue per document/user, not one global queue. But for this assignment's scope, a global queue is acceptable.