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

- [ ] Target types a guess on the Guess tab; it uses one guess and shows "Waiting for the others"
- [ ] Target can't open a second guess while one is waiting
- [ ] Observers see a count on the Guess tab and the guess under "Guesses to answer"
- [ ] On the board, "Pick the matching square" then tapping a square confirms the guess (marked squares can be picked too)
- [ ] Nobody had marked it: target +1, action locked on every board
- [ ] Someone had marked it: unmarked squares locked; target is asked who gave it away (or Nobody); that player -1
- [ ] One observer saying "It's not on my board" leaves the guess open; it's incorrect once every observer says so
- [ ] Host can mark a waiting guess incorrect (not one about themselves)
- [ ] A target who gets claimed has their waiting guess voided and refunded
- [ ] Blocked when target guesses_remaining = 0

## End/Reveal (17.7)

- [ ] Game ends when all targets claimed (if configured)
- [ ] Reveal exposes hidden data
- [ ] Score ledger totals match player scores
