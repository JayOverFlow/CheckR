# Local-only on-device storage with manual JSON backup

CheckR is a single-teacher, single-iPhone classroom pilot handling minor Students' attendance and Hall Pass records in classrooms with unreliable Wi-Fi. We decided to store all data locally on the teacher's iPhone (IndexedDB inside an installed Home Screen PWA) with zero cloud backend or accounts, pairing it with 1-tap unencrypted JSON backup/restore for disaster recovery and laptop↔iPhone transfer.

## Considered Options

- **Lightweight cloud backend (e.g., Supabase / Firebase)**: Dropped because it introduces accounts, sync conflict handling, and third-party storage of minor Students' personal data — unnecessary operational and privacy overhead for a single-teacher pilot.
- **Encrypted JSON backups**: Dropped to avoid forgotten-password lockout risk; backups are stored in the teacher's own private iCloud Drive, Files, or laptop.

## Consequences

- Student PII never leaves the teacher's device unless explicitly exported.
- Reliability depends on installing CheckR as a Home Screen PWA, requesting persistent storage, and periodic manual JSON backups (mitigated by an in-app Home Screen install warning and a 7-day backup reminder).
- Preparing rosters or printing QR cards on a laptop transfers to the iPhone via JSON backup/restore.
