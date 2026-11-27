# Firestore Security Specification (Pseudonymous Auth + RBAC + Link Policy)

## 1. Authentication & Policy Invariants
- **Pseudonymous Signup & Login**: Users sign up with a chosen handle (`3–32` chars) + password (mapped internally to `<handle>@member.cinearchive.local` via Firebase Email/Password Auth, or a personal email if provided). No real name or Google account linkage is required.
- **Bootstrapped Admin Spoofing Guard**: Bootstrapped admin privileges for `seqvirtualtours@gmail.com` strictly require `request.auth.token.email_verified == true`.
- **RBAC Tiers**: `submitter` (create pending links & titles, upvote), `moderator` (verify/reject links), `admin` (full control, delete records, assign member tiers, configure allowed domains & link caps).
- **Allowed Domains & Atomic Caps**: Enforced via `/linkSettings/global`, `/mediaLinkCounters/{mediaKey}`, and `/userLinkCounters/{uid}` using `getAfter` / `existsAfter`.
