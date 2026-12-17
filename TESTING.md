# Fringo MVP Testing Checklist

Run with Docker Desktop + local Supabase (`npm run supabase:start`).

## Setup

1. Start Supabase and copy anon key to `.env`
2. Open app in 3+ browser profiles (or incognito windows)
3. Profile A: Create game → note invite code
4. Profiles B/C: Join with code + display names

## Visibility (Section 17.1)

- [ ] During setup, player cannot see submissions targeting themselves
- [ ] Player can see submissions for other targets
- [ ] Player cannot upvote actions about themselves
- [ ] During active play, player cannot see selected actions about themselves
- [ ] Player cannot see another player's board layout
- [ ] After reveal, all submissions/boards/submitters visible

## Setup & Upvotes (17.2)

- [ ] Non-target can submit for target
- [ ] Self-target submit blocked
- [ ] One upvote per voter per submission
- [ ] Self-upvote blocked
- [ ] Vote counts update via realtime

## Board Generation (17.3)

For N active players:

- [ ] N×(N-1) boards created
- [ ] No board where owner = target
- [ ] Same selected action IDs per target across all observer boards
- [ ] Different square layouts per observer
- [ ] Free space at center when enabled

## Marking & Fringo (17.4–17.5)

- [ ] Owner can mark unmarked square
- [ ] Locked/claimed squares cannot be marked
- [ ] Row Fringo claims target (+1)
- [ ] Column Fringo claims target
- [ ] Diagonal Fringo when enabled
- [ ] Single mark completing 2 lines = +3 (multi_fringo)
- [ ] Second claim on same target fails

## Guesses (17.6)

- [ ] Board owner long-presses action card to open guess report menu
- [ ] Menu offers "guessed it correctly" and "guessed incorrectly"; the server decides before/after from everyone's marks
- [ ] Correct guess when nobody has marked it: target +1, action locked globally
- [ ] Correct guess when someone else marked it, reported by a player who hasn't: reporting player -1 (giveaway), unmarked squares locked
- [ ] Incorrect guess consumes target's guess token, no score change, and the target's Guesses page shows "made a wrong guess" with no action text
- [ ] A correct guess can still be reported on an action that earlier had an incorrect report
- [ ] Blocked when target guesses_remaining = 0
- [ ] Blocked when action already locked

## End/Reveal (17.7)

- [ ] Game ends when all targets claimed (if configured)
- [ ] Reveal exposes hidden data
- [ ] Score ledger totals match player scores
